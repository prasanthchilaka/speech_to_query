"""Local Whisper speech-to-text service (faster-whisper, CPU, int8).

Fast:      model stays loaded, warmed up at start, VAD trims silence, fixed language skips detection.
Accurate:  the backend sends your table/column names as a hint (initial_prompt) so words like
           "sales order" or "supplier product" are recognised correctly.
Env:       WHISPER_MODEL=small|base|medium|distil-small.en   WHISPER_BEAM=1..5   WHISPER_THREADS=N
"""
import os
import tempfile
import time

import numpy as np
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from faster_whisper import WhisperModel

from docs import router as docs_router

MODEL_SIZE = os.getenv("WHISPER_MODEL", "small")
BEAM = int(os.getenv("WHISPER_BEAM", "3"))
THREADS = int(os.getenv("WHISPER_THREADS", str(min(8, os.cpu_count() or 4))))

print(f"Loading Whisper '{MODEL_SIZE}' with {THREADS} threads (first run downloads the model)...")
model = WhisperModel(MODEL_SIZE, device="cpu", compute_type="int8", cpu_threads=THREADS)

# Warm-up: the first real request is as fast as the rest.
try:
    list(model.transcribe(np.zeros(16000, dtype=np.float32), language="en", beam_size=1)[0])
except Exception as exc:  # warm-up is optional
    print("Warm-up skipped:", exc)
print("Whisper ready.")

app = FastAPI(title="Whisper + documents service")
# The website (port 8080, or 5173 in dev) uploads files and asks questions here directly.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:8080", "http://127.0.0.1:8080", "http://localhost:5173", "http://127.0.0.1:5173"],
    allow_methods=["GET", "POST", "DELETE"],
    allow_headers=["*"],
)
app.include_router(docs_router)


@app.get("/health")
def health():
    return {"status": "UP", "model": MODEL_SIZE}


@app.post("/transcribe")
def transcribe(
    audio: UploadFile = File(...),
    language: str | None = Form(None),   # en | hi | te | ... (empty = auto-detect)
    prompt: str | None = Form(None),     # vocabulary hint (table / column names)
    translate: bool = Form(False),       # speak Hindi/Telugu -> get English text
):
    data = audio.file.read()
    if not data:
        raise HTTPException(status_code=400, detail="Empty audio")

    started = time.time()
    suffix = os.path.splitext(audio.filename or "")[1] or ".wav"
    with tempfile.NamedTemporaryFile(suffix=suffix) as tmp:
        tmp.write(data)
        tmp.flush()
        segments, info = model.transcribe(
            tmp.name,
            language=language or None,
            task="translate" if translate else "transcribe",
            initial_prompt=(prompt or None),
            beam_size=BEAM,
            temperature=0.0,                     # no slow fallback re-decoding
            condition_on_previous_text=False,
            vad_filter=True,
            vad_parameters={"min_silence_duration_ms": 400},
        )
        text = " ".join(s.text.strip() for s in segments).strip()

    return {
        "text": text,
        "language": info.language,
        "audioSeconds": round(info.duration, 2),
        "ms": int((time.time() - started) * 1000),
    }
