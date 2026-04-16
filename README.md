# NewzNow Module 2 (Standalone)

Standalone processing server for:
- receiving signed webhooks from Module 1,
- creating stories,
- downloading uploaded media from Module 1 `file_url`,
- running background processing pipeline (metadata -> transcription -> highlights -> clips -> subtitles/thumbnails),
- exposing review APIs and a lightweight dashboard UI.

## Quick start

1. Copy env:
   - `cp .env.example .env`
2. Install:
   - `npm install`
   - `npm --prefix frontend install`
3. Start:
   - `npm run build:web`
   - `npm run start`
4. If upgrading from old schema:
   - `npm run migrate:schema`

Default URL: `http://localhost:4100`

## Dashboard stack

Module 2 dashboard is now a dedicated `react + typescript + vite + tailwindcss` app in `frontend/`.
Build output is served by the backend from `frontend/dist`.
The legacy `web/` dashboard has been removed.

## Required integration values

- `JWT_SECRET` must match Module 1 JWT secret.
- `MODULE2_WEBHOOK_SECRET` must match Module 1 webhook signer secret.

## Endpoints

- `GET /health`
- `POST /api/webhooks/upload-complete`
- `POST /api/webhooks/live-complete`
- `POST /api/uploads/init`
- `POST /api/uploads/complete`
- `GET /api/stories`
- `GET /api/stories/:id`
- `POST /api/stories/:id/retry-job`
- `POST /api/stories/:id/approve-clip`
- `POST /api/stories/:id/reject-clip`
- `GET /api/clip-presets`
- `POST /api/clip-presets` (admin)
- `PATCH /api/clip-presets/:id` (admin)
- `DELETE /api/clip-presets/:id` (admin)
- `GET /api/jobs/queue-health`

All `/api/stories*` and `/api/jobs/queue-health` require Module 1 JWT in
`Authorization: Bearer <token>`.

## Current implementation note

This repository now includes:
- story-first schema with assets/jobs/reviews/events/user roles,
- idempotent webhook ingest and idempotent job enqueue keys,
- stale-running-job recovery via heartbeat checks,
- upload session init/complete APIs for future chunked/resumable upload orchestration,
- dead-letter tracking for exhausted jobs,
- FFmpeg/FFprobe execution hooks to generate clips/thumbnails when binaries are available,
- reconciliation worker for pending automation events,
- clip preset policy table (`clip_presets`) and deterministic transcript-driven highlight scoring,
- pluggable transcription provider (`placeholder` or `whisper_http`).

## Whisper HTTP integration

Module 2 supports a pluggable transcription adapter:

```env
TRANSCRIPTION_PROVIDER=whisper_http
WHISPER_API_URL=http://127.0.0.1:9000
```

A FastAPI sample service is included at `docs/whisper-service`.

Media transcription/highlight/clip stages are implemented with placeholders and are ready to be replaced by Whisper + FFmpeg/Celery workers for full production AI automation.

## Deploy (PM2)

```bash
npm install
cp .env.example .env
npm run start
```

With PM2:

```bash
pm2 start "npm run start" --name module2
pm2 save
```
