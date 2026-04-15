from fastapi import FastAPI
from pydantic import BaseModel


class TranscribeRequest(BaseModel):
    input_path: str
    language: str = "as"


app = FastAPI(title="Module2 Whisper Adapter")


@app.get("/health")
def health():
    return {"ok": True}


@app.post("/transcribe")
def transcribe(payload: TranscribeRequest):
    # Replace this stub with faster-whisper / openai-whisper integration.
    text = f"Placeholder transcript for {payload.input_path}"
    return {
        "text": text,
        "segments": [
            {"start": 0.0, "end": 20.0, "text": text, "confidence": 0.81},
            {"start": 20.0, "end": 40.0, "text": "Second placeholder segment", "confidence": 0.78},
        ],
    }
