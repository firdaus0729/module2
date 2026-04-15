import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import jwt from 'jsonwebtoken';
import { ensureDatabaseAndSchema } from './ensureDb.js';
import { query } from './db.js';
import { verifyWebhookSignature } from './webhookAuth.js';
import { startWorker } from './worker.js';
import { createStoryAndEnqueueFromPayload } from './orchestration.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const frontendDistDir = path.resolve(__dirname, '..', 'frontend', 'dist');

const app = express();
const PORT = Number(process.env.PORT || 4100);
const JWT_SECRET = process.env.JWT_SECRET || '';

app.use(cors({ origin: true, credentials: true }));

app.get('/health', (_req, res) => res.json({ ok: true }));
if (fs.existsSync(frontendDistDir)) {
  app.use(express.static(frontendDistDir));
}

function auth(req, res, next) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
  if (!token) return res.status(401).json({ error: 'Unauthorized' });
  try {
    const decoded = jwt.verify(token, JWT_SECRET);
    req.user = decoded;
    req.role = decoded?.role === 'admin' ? 'admin' : (decoded?.role === 'editor' ? 'editor' : 'reporter');
    // best effort role audit table
    query(
      `INSERT INTO user_roles (user_external_id, role) VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [String(decoded?.id ?? decoded?.email ?? 'unknown'), req.role]
    ).catch(() => {});
    return next();
  } catch {
    return res.status(401).json({ error: 'Invalid token' });
  }
}

function adminOnly(req, res, next) {
  if (req.role !== 'admin') return res.status(403).json({ error: 'Admin only' });
  return next();
}

app.use('/api/webhooks', express.raw({ type: 'application/json', limit: '5mb' }));

async function handleWebhook(req, res, sourceType) {
  const signature = req.headers['x-webhook-signature'];
  const rawBody = req.body instanceof Buffer ? req.body : Buffer.from([]);
  if (!verifyWebhookSignature(rawBody, signature)) {
    return res.status(401).json({ error: 'Invalid signature' });
  }
  let payload;
  try {
    payload = JSON.parse(rawBody.toString('utf8'));
  } catch {
    return res.status(400).json({ error: 'Invalid JSON payload' });
  }

  const reporterId = Number(payload.reporter_id);
  const fileUrl = String(payload.file_url || '').trim();
  const title = String(payload.title || '').trim();
  if (!reporterId || !fileUrl || !title) {
    return res.status(400).json({ error: 'reporter_id, file_url and title are required' });
  }

  try {
    const eventIdempotency = `${sourceType}:${payload.upload_id || payload.file_url}`;
    await query(
      `INSERT INTO automation_events (event_type, idempotency_key, status, payload)
       VALUES ($1, $2, 'pending', $3::jsonb)
       ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING`,
      [`${sourceType}_completed`, eventIdempotency, JSON.stringify(payload)]
    );

    const story = await createStoryAndEnqueueFromPayload(payload, sourceType);
    await query(
      `UPDATE automation_events
       SET status = 'processed', processed_at = NOW()
       WHERE idempotency_key = $1`,
      [eventIdempotency]
    );

    return res.status(202).json({
      status: 'accepted',
      story_id: story.story_uuid,
      message: 'Story created and processing pipeline enqueued',
    });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
}

app.post('/api/webhooks/upload-complete', (req, res) => handleWebhook(req, res, 'upload'));
app.post('/api/webhooks/live-complete', (req, res) => handleWebhook(req, res, 'live_completion'));

app.use(express.json());

app.post('/api/uploads/init', auth, async (req, res) => {
  try {
    const reporterId = Number(req.user?.id);
    if (!reporterId) return res.status(400).json({ error: 'Reporter id missing in token' });
    const {
      file_name = null,
      mime_type = null,
      file_size = null,
      source_type = 'upload',
      metadata = {},
    } = req.body || {};
    const { rows } = await query(
      `INSERT INTO upload_sessions
        (reporter_external_id, file_name, mime_type, file_size, source_type, status, metadata)
       VALUES ($1, $2, $3, $4, $5, 'initialized', $6::jsonb)
       RETURNING upload_uuid, status, created_at`,
      [reporterId, file_name, mime_type, file_size, source_type, JSON.stringify(metadata || {})]
    );
    return res.status(201).json(rows[0]);
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
});

app.post('/api/uploads/complete', auth, async (req, res) => {
  try {
    const uploadUuid = String(req.body?.upload_uuid || '').trim();
    if (!uploadUuid) return res.status(400).json({ error: 'upload_uuid required' });
    const { rows } = await query(
      `UPDATE upload_sessions
       SET status = 'completed', metadata = metadata || $2::jsonb, updated_at = NOW()
       WHERE upload_uuid::text = $1
       RETURNING *`,
      [uploadUuid, JSON.stringify(req.body?.metadata || {})]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Upload session not found' });
    return res.json({ status: 'completed', upload_uuid: rows[0].upload_uuid });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
});

app.get('/api/stories', auth, async (req, res) => {
  try {
    const status = req.query.status ? String(req.query.status) : null;
    const reporterId = req.query.reporter_id ? Number(req.query.reporter_id) : null;
    const sql = `
      SELECT s.id, s.story_uuid, s.reporter_external_id, s.source_type, s.title, s.location, s.language,
             s.priority, s.status, s.file_url, s.created_at, s.updated_at,
             (SELECT COUNT(*)::int FROM processing_jobs j WHERE j.story_id = s.id AND j.status IN ('queued','retrying','running')) AS pending_jobs,
             (SELECT COUNT(*)::int FROM generated_clips c WHERE c.story_id = s.id) AS clip_count
      FROM stories s
      WHERE ($1::text IS NULL OR s.status = $1)
        AND ($2::int IS NULL OR s.reporter_external_id = $2)
      ORDER BY s.created_at DESC
      LIMIT 200`;
    const { rows } = await query(sql, [status, reporterId]);
    return res.json(rows);
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
});

app.get('/api/stories/:id', auth, async (req, res) => {
  try {
    const id = req.params.id;
    const storyQ = await query(
      `SELECT * FROM stories WHERE story_uuid::text = $1 OR id::text = $1 LIMIT 1`,
      [id]
    );
    const story = storyQ.rows[0];
    if (!story) return res.status(404).json({ error: 'Story not found' });

    const [assets, jobs, clips, transcript, events, reviews] = await Promise.all([
      query(`SELECT * FROM story_assets WHERE story_id = $1 ORDER BY created_at DESC`, [story.id]),
      query(`SELECT * FROM processing_jobs WHERE story_id = $1 ORDER BY created_at DESC`, [story.id]),
      query(`SELECT * FROM generated_clips WHERE story_id = $1 ORDER BY created_at DESC`, [story.id]),
      query(`SELECT * FROM transcript_segments WHERE story_id = $1 ORDER BY start_seconds ASC`, [story.id]),
      query(`SELECT * FROM job_events WHERE story_id = $1 ORDER BY created_at DESC LIMIT 200`, [story.id]),
      query(`SELECT * FROM clip_reviews WHERE story_id = $1 ORDER BY created_at DESC`, [story.id]),
    ]);
    return res.json({
      story,
      assets: assets.rows,
      jobs: jobs.rows,
      clips: clips.rows,
      transcript_segments: transcript.rows,
      job_events: events.rows,
      clip_reviews: reviews.rows,
    });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
});

app.post('/api/stories/:id/retry-job', auth, adminOnly, async (req, res) => {
  try {
    const jobId = Number(req.body?.job_id);
    if (!jobId) return res.status(400).json({ error: 'job_id required' });
    const { rows } = await query(
      `UPDATE processing_jobs
       SET status = 'queued', error_log = NULL, available_at = NOW(), updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [jobId]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Job not found' });
    return res.json(rows[0]);
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
});

async function reviewClip(req, res, action) {
  try {
    const clipId = Number(req.body?.clip_id);
    const note = req.body?.note || null;
    if (!clipId) return res.status(400).json({ error: 'clip_id required' });
    const upd = await query(
      `UPDATE generated_clips
       SET status = $2, review_note = $3, updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [clipId, action === 'approve' ? 'approved' : 'rejected', note]
    );
    const clip = upd.rows[0];
    if (!clip) return res.status(404).json({ error: 'Clip not found' });
    await query(
      `INSERT INTO clip_reviews (story_id, clip_id, reviewer_role, reviewer_id, action, note)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [clip.story_id, clip.id, req.role, String(req.user?.id || ''), action, note]
    );
    const pending = await query(
      `SELECT COUNT(*)::int AS cnt
       FROM generated_clips
       WHERE story_id = $1 AND status IN ('generated')`,
      [clip.story_id]
    );
    if ((pending.rows[0]?.cnt || 0) === 0) {
      await query(`UPDATE stories SET status = 'approved', updated_at = NOW() WHERE id = $1`, [clip.story_id]);
      await query(
        `INSERT INTO job_events (story_id, job_id, event_type, message, payload)
         VALUES ($1, NULL, 'review_approved', 'All generated clips reviewed', '{}'::jsonb)`,
        [clip.story_id]
      );
    }
    return res.json(clip);
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
}

app.post('/api/stories/:id/approve-clip', auth, (req, res) => reviewClip(req, res, 'approve'));
app.post('/api/stories/:id/reject-clip', auth, (req, res) => reviewClip(req, res, 'reject'));

app.get('/api/clip-presets', auth, async (_req, res) => {
  try {
    const { rows } = await query(
      `SELECT id, preset_key, display_name, aspect_ratio, duration_seconds, enabled, sort_order, created_at, updated_at
       FROM clip_presets
       ORDER BY sort_order ASC, preset_key ASC`
    );
    return res.json(rows);
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
});

app.post('/api/clip-presets', auth, adminOnly, async (req, res) => {
  try {
    const presetKey = String(req.body?.preset_key || '').trim();
    const displayName = String(req.body?.display_name || '').trim();
    const aspectRatio = String(req.body?.aspect_ratio || '16:9').trim();
    const durationSeconds = Number(req.body?.duration_seconds || 60);
    const enabled = req.body?.enabled !== false;
    const sortOrder = Number(req.body?.sort_order || 100);
    if (!presetKey || !displayName) return res.status(400).json({ error: 'preset_key and display_name are required' });
    if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
      return res.status(400).json({ error: 'duration_seconds must be a positive number' });
    }

    const { rows } = await query(
      `INSERT INTO clip_presets (preset_key, display_name, aspect_ratio, duration_seconds, enabled, sort_order)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (preset_key) DO UPDATE
       SET display_name = EXCLUDED.display_name,
           aspect_ratio = EXCLUDED.aspect_ratio,
           duration_seconds = EXCLUDED.duration_seconds,
           enabled = EXCLUDED.enabled,
           sort_order = EXCLUDED.sort_order,
           updated_at = NOW()
       RETURNING *`,
      [presetKey, displayName, aspectRatio, durationSeconds, enabled, sortOrder]
    );
    return res.status(201).json(rows[0]);
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
});

app.patch('/api/clip-presets/:id', auth, adminOnly, async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid preset id' });
    const preset = await query(`SELECT * FROM clip_presets WHERE id = $1`, [id]);
    if (!preset.rows[0]) return res.status(404).json({ error: 'Preset not found' });

    const body = req.body || {};
    const nextDisplayName = body.display_name == null ? preset.rows[0].display_name : String(body.display_name).trim();
    const nextAspect = body.aspect_ratio == null ? preset.rows[0].aspect_ratio : String(body.aspect_ratio).trim();
    const nextDuration = body.duration_seconds == null ? preset.rows[0].duration_seconds : Number(body.duration_seconds);
    const nextEnabled = body.enabled == null ? preset.rows[0].enabled : Boolean(body.enabled);
    const nextSortOrder = body.sort_order == null ? preset.rows[0].sort_order : Number(body.sort_order);
    if (!nextDisplayName) return res.status(400).json({ error: 'display_name cannot be empty' });
    if (!Number.isFinite(nextDuration) || nextDuration <= 0) {
      return res.status(400).json({ error: 'duration_seconds must be a positive number' });
    }

    const { rows } = await query(
      `UPDATE clip_presets
       SET display_name = $2,
           aspect_ratio = $3,
           duration_seconds = $4,
           enabled = $5,
           sort_order = $6,
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [id, nextDisplayName, nextAspect, nextDuration, nextEnabled, nextSortOrder]
    );
    return res.json(rows[0]);
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
});

app.delete('/api/clip-presets/:id', auth, adminOnly, async (req, res) => {
  try {
    const id = Number(req.params.id);
    if (!id) return res.status(400).json({ error: 'Invalid preset id' });
    const { rows } = await query(
      `DELETE FROM clip_presets
       WHERE id = $1
       RETURNING id, preset_key, display_name`,
      [id]
    );
    if (!rows[0]) return res.status(404).json({ error: 'Preset not found' });
    return res.json({ deleted: true, preset: rows[0] });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
});

app.get('/api/jobs/queue-health', auth, adminOnly, async (_req, res) => {
  try {
    const [jobs, stories, staleJobs, failedEvents, deadLetter] = await Promise.all([
      query(`SELECT status, COUNT(*)::int AS count FROM processing_jobs GROUP BY status ORDER BY status`),
      query(`SELECT status, COUNT(*)::int AS count FROM stories GROUP BY status ORDER BY status`),
      query(`SELECT COUNT(*)::int AS count FROM processing_jobs WHERE status = 'running' AND heartbeat_at < NOW() - INTERVAL '120 seconds'`),
      query(`SELECT COUNT(*)::int AS count FROM automation_events WHERE status = 'failed'`),
      query(`SELECT COUNT(*)::int AS count FROM dead_letter_jobs`),
    ]);
    return res.json({
      jobs: jobs.rows,
      stories: stories.rows,
      stale_running_jobs: staleJobs.rows[0]?.count || 0,
      failed_automation_events: failedEvents.rows[0]?.count || 0,
      dead_letter_jobs: deadLetter.rows[0]?.count || 0,
      timestamp: new Date().toISOString(),
    });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
});

app.get('*', (req, res, next) => {
  if (req.path.startsWith('/api')) return next();
  if (fs.existsSync(frontendDistDir)) {
    return res.sendFile(path.join(frontendDistDir, 'index.html'));
  }
  return res.status(503).json({
    error: 'Frontend build not found. Run "npm run build:web" in Module 2.',
  });
});

async function start() {
  await ensureDatabaseAndSchema();
  startWorker();
  app.listen(PORT, () => {
    console.log(`Module 2 listening on http://localhost:${PORT}`);
  });
}

start().catch((e) => {
  console.error('Startup failed:', e.message);
  process.exit(1);
});
