import { v5 as uuidv5 } from 'uuid';
import { query } from './db.js';

const REPORTER_NS = '4fa39f9d-f7c6-4bf8-98dc-cf393f84e6f6';

export async function createStoryAndEnqueueFromPayload(payload, sourceType) {
  const reporterId = Number(payload.reporter_id);
  const fileUrl = String(payload.file_url || '').trim();
  const title = String(payload.title || '').trim();
  if (!reporterId || !fileUrl || !title) {
    throw new Error('reporter_id, file_url and title are required');
  }

  const reporterUuid = uuidv5(`reporter:${reporterId}`, REPORTER_NS);
  const insert = await query(
    `INSERT INTO stories
      (reporter_external_id, reporter_uuid, source_type, source_upload_id, title, location, language, priority, status, file_url, original_filename, mime_type, file_size, editor_notes)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'uploaded', $9, $10, $11, $12, $13)
     ON CONFLICT (source_upload_id) WHERE source_upload_id IS NOT NULL
     DO UPDATE SET updated_at = NOW()
     RETURNING id, story_uuid`,
    [
      reporterId,
      reporterUuid,
      sourceType,
      payload.upload_id || null,
      title,
      payload.location || null,
      payload.language || 'as',
      Number(payload.priority || 5),
      fileUrl,
      payload.original_name || payload.filename || null,
      payload.mime_type || 'application/octet-stream',
      payload.file_size || null,
      payload.editor_notes || null,
    ]
  );
  const story = insert.rows[0];

  await query(
    `INSERT INTO processing_jobs (story_id, job_type, status, payload, idempotency_key, available_at)
     VALUES ($1, 'metadata_extraction', 'queued', $2::jsonb, $3, NOW())
     ON CONFLICT (idempotency_key) WHERE idempotency_key IS NOT NULL DO NOTHING`,
    [story.id, JSON.stringify({ source_type: sourceType }), `story:${story.id}:metadata_extraction`]
  );

  return story;
}
