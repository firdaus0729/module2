import pg from 'pg';

const SCHEMA_SQL = `
CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS stories (
  id                    BIGSERIAL PRIMARY KEY,
  story_uuid            UUID NOT NULL DEFAULT gen_random_uuid(),
  reporter_external_id  INTEGER NOT NULL,
  reporter_uuid         UUID NOT NULL,
  source_type           VARCHAR(32) NOT NULL DEFAULT 'upload',
  source_upload_id      BIGINT,
  title                 TEXT NOT NULL,
  location              TEXT,
  language              VARCHAR(16) NOT NULL DEFAULT 'as',
  priority              SMALLINT NOT NULL DEFAULT 5,
  editor_notes          TEXT,
  status                VARCHAR(32) NOT NULL DEFAULT 'uploaded',
  file_url              TEXT NOT NULL,
  original_filename     TEXT,
  mime_type             VARCHAR(128),
  file_size             BIGINT,
  checksum              VARCHAR(128),
  created_at            TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at            TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_stories_source_upload
  ON stories (source_upload_id) WHERE source_upload_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_stories_status_created
  ON stories (status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_stories_priority_status
  ON stories (priority ASC, status, created_at DESC);

CREATE TABLE IF NOT EXISTS story_assets (
  id               BIGSERIAL PRIMARY KEY,
  story_id         BIGINT NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
  asset_type       VARCHAR(32) NOT NULL,
  file_path        TEXT NOT NULL,
  duration_seconds NUMERIC(10,2),
  resolution       VARCHAR(64),
  checksum         VARCHAR(128),
  version          INTEGER NOT NULL DEFAULT 1,
  mime_type        VARCHAR(128),
  metadata         JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_story_assets_story ON story_assets (story_id, asset_type, created_at DESC);

CREATE TABLE IF NOT EXISTS processing_jobs (
  id               BIGSERIAL PRIMARY KEY,
  story_id         BIGINT NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
  job_type         VARCHAR(64) NOT NULL,
  status           VARCHAR(16) NOT NULL DEFAULT 'queued',
  attempt_count    INTEGER NOT NULL DEFAULT 0,
  max_attempts     INTEGER NOT NULL DEFAULT 3,
  input_asset_id   BIGINT REFERENCES story_assets(id) ON DELETE SET NULL,
  output_asset_id  BIGINT REFERENCES story_assets(id) ON DELETE SET NULL,
  idempotency_key  VARCHAR(255),
  payload          JSONB NOT NULL DEFAULT '{}'::jsonb,
  error_log        TEXT,
  available_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  started_at       TIMESTAMPTZ,
  completed_at     TIMESTAMPTZ,
  heartbeat_at     TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_jobs_queue ON processing_jobs (status, available_at, created_at);
CREATE UNIQUE INDEX IF NOT EXISTS uq_jobs_idempotency
  ON processing_jobs (idempotency_key) WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS transcript_segments (
  id               BIGSERIAL PRIMARY KEY,
  story_id         BIGINT NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
  start_seconds    NUMERIC(10,2) NOT NULL,
  end_seconds      NUMERIC(10,2) NOT NULL,
  text             TEXT NOT NULL,
  confidence       NUMERIC(5,4),
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS generated_clips (
  id               BIGSERIAL PRIMARY KEY,
  story_id         BIGINT NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
  preset           VARCHAR(32) NOT NULL,
  title            TEXT NOT NULL,
  start_seconds    NUMERIC(10,2) NOT NULL DEFAULT 0,
  end_seconds      NUMERIC(10,2) NOT NULL DEFAULT 0,
  score            NUMERIC(6,3),
  asset_id         BIGINT REFERENCES story_assets(id) ON DELETE SET NULL,
  status           VARCHAR(16) NOT NULL DEFAULT 'generated',
  review_note      TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_generated_clips_story_preset
  ON generated_clips(story_id, preset);

CREATE TABLE IF NOT EXISTS clip_presets (
  id               BIGSERIAL PRIMARY KEY,
  preset_key       VARCHAR(64) NOT NULL UNIQUE,
  display_name     TEXT NOT NULL,
  aspect_ratio     VARCHAR(16) NOT NULL DEFAULT '16:9',
  duration_seconds INTEGER NOT NULL DEFAULT 60,
  enabled          BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order       INTEGER NOT NULL DEFAULT 100,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO clip_presets (preset_key, display_name, aspect_ratio, duration_seconds, enabled, sort_order)
VALUES
  ('breaking_16_9', 'Breaking Clip', '16:9', 90, TRUE, 10),
  ('summary_60', 'Summary 60s', '16:9', 60, TRUE, 20),
  ('vertical_reel_9_16', 'Vertical Reel', '9:16', 60, TRUE, 30)
ON CONFLICT (preset_key) DO NOTHING;

CREATE TABLE IF NOT EXISTS clip_reviews (
  id               BIGSERIAL PRIMARY KEY,
  story_id         BIGINT NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
  clip_id          BIGINT NOT NULL REFERENCES generated_clips(id) ON DELETE CASCADE,
  reviewer_role    VARCHAR(16) NOT NULL,
  reviewer_id      TEXT,
  action           VARCHAR(16) NOT NULL,
  note             TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS job_events (
  id               BIGSERIAL PRIMARY KEY,
  story_id         BIGINT NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
  job_id           BIGINT REFERENCES processing_jobs(id) ON DELETE CASCADE,
  event_type       VARCHAR(32) NOT NULL,
  message          TEXT,
  payload          JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS user_roles (
  id               BIGSERIAL PRIMARY KEY,
  user_external_id TEXT NOT NULL,
  role             VARCHAR(16) NOT NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_external_id, role)
);

CREATE TABLE IF NOT EXISTS automation_events (
  id               BIGSERIAL PRIMARY KEY,
  event_type       VARCHAR(64) NOT NULL,
  idempotency_key  VARCHAR(255),
  status           VARCHAR(16) NOT NULL DEFAULT 'pending',
  payload          JSONB NOT NULL DEFAULT '{}'::jsonb,
  error_log        TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  processed_at     TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_automation_events_idempotency
  ON automation_events (idempotency_key) WHERE idempotency_key IS NOT NULL;

CREATE TABLE IF NOT EXISTS dead_letter_jobs (
  id               BIGSERIAL PRIMARY KEY,
  job_id           BIGINT NOT NULL REFERENCES processing_jobs(id) ON DELETE CASCADE,
  story_id         BIGINT NOT NULL REFERENCES stories(id) ON DELETE CASCADE,
  reason           TEXT NOT NULL,
  payload          JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(job_id)
);

CREATE TABLE IF NOT EXISTS upload_sessions (
  id               BIGSERIAL PRIMARY KEY,
  upload_uuid      UUID NOT NULL DEFAULT gen_random_uuid(),
  reporter_external_id INTEGER NOT NULL,
  file_name        TEXT,
  mime_type        VARCHAR(128),
  file_size        BIGINT,
  source_type      VARCHAR(32) NOT NULL DEFAULT 'upload',
  status           VARCHAR(16) NOT NULL DEFAULT 'initialized',
  metadata         JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_upload_sessions_upload_uuid ON upload_sessions(upload_uuid);
`;

export async function ensureDatabaseAndSchema() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is required');
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await client.query(SCHEMA_SQL);
  } finally {
    await client.end();
  }
}
