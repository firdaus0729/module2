# Whisper HTTP Adapter (Sample)

This is a small FastAPI sample service that matches Module 2's `whisper_http` contract.

## Run

```bash
cd "Module 2/docs/whisper-service"
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn main:app --host 0.0.0.0 --port 9000
```

## Endpoints

- `GET /health`
- `POST /transcribe`

Request:

```json
{
  "input_path": "/absolute/path/to/media.webm",
  "language": "as"
}
```

Response:

```json
{
  "text": "full transcript text",
  "segments": [
    { "start": 0.0, "end": 12.4, "text": "segment text", "confidence": 0.87 }
  ]
}
```

## Module 2 config

In Module 2 `.env`:

```env
TRANSCRIPTION_PROVIDER=whisper_http
WHISPER_API_URL=http://127.0.0.1:9000
```
