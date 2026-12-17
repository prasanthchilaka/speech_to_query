#!/usr/bin/env bash
# Starts Ollama (if needed), Whisper and the backend. The website is served by the backend.
# Run:  bash start.sh      then open  http://localhost:8080
cd "$(dirname "$0")"
PIDS=()
cleanup() { for p in "${PIDS[@]}"; do kill "$p" 2>/dev/null || true; done; }
trap cleanup EXIT INT TERM

if [[ ! -x whisper-service/.venv/bin/python ]]; then
  echo "Whisper is not set up. Run:  bash setup.sh"
  exit 1
fi
chmod +x backend/gradlew 2>/dev/null || true

# Rebuild the website if you changed it (takes ~1 second).
if [[ -d frontend/node_modules ]]; then
  echo "Building website..."
  ( cd frontend && npm run build >/dev/null ) || echo "Website build failed; serving the last good build."
fi

if command -v ollama >/dev/null && ! pgrep -x ollama >/dev/null; then
  echo "Starting Ollama..."
  ollama serve >/tmp/ollama.log 2>&1 &
  PIDS+=($!)
fi

echo "Starting Whisper on port 9000 (first start loads the model, wait for 'Whisper ready.')..."
( cd whisper-service && exec .venv/bin/python -m uvicorn app:app --host 127.0.0.1 --port 9000 ) &
PIDS+=($!)

echo "Starting backend + website on http://localhost:8080 ..."
cd backend && bash ./gradlew bootRun
