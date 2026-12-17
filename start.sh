#!/usr/bin/env bash
# Starts Ollama (if needed), Whisper and the backend. The website is served by the backend.
# Run:  ./start.sh      then open  http://localhost:8080
cd "$(dirname "$0")"
PIDS=()
cleanup() { for p in "${PIDS[@]}"; do kill "$p" 2>/dev/null || true; done; }
trap cleanup EXIT INT TERM

if command -v ollama >/dev/null && ! pgrep -x ollama >/dev/null; then
  echo "Starting Ollama..."
  ollama serve >/tmp/ollama.log 2>&1 &
  PIDS+=($!)
fi

# File chat needs a few extra Python libraries; install them once, automatically.
if ! whisper-service/.venv/bin/python -c "import pypdf, docx, openpyxl, xlrd, pptx" 2>/dev/null; then
  echo "Installing file-reading libraries (one time)..."
  whisper-service/.venv/bin/pip install -q -r whisper-service/requirements.txt
fi

echo "Starting Whisper + file chat on port 9000 (first start loads the model, wait for 'Whisper ready.')..."
( cd whisper-service && source .venv/bin/activate && exec uvicorn app:app --host 127.0.0.1 --port 9000 ) &
PIDS+=($!)

echo "Starting backend + website on http://localhost:8080 ..."
cd backend && ./gradlew bootRun
