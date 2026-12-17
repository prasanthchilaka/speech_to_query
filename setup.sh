#!/usr/bin/env bash
# One-time setup (Ubuntu). Run:  bash setup.sh
set -e
cd "$(dirname "$0")"

# Files copied from a zip/cloud download lose their "executable" flag -> "Permission denied".
chmod +x setup.sh start.sh backend/gradlew 2>/dev/null || true

echo "== 1/3  Whisper (local speech-to-text) =="
cd whisper-service
rm -rf .venv   # a copied venv is broken (wrong paths, no exec permission); rebuild it
python3 -m venv .venv
source .venv/bin/activate
pip install --upgrade pip >/dev/null
pip install -r requirements.txt
deactivate
cd ..

echo "== 2/3  Ollama model =="
if command -v ollama >/dev/null; then
  ollama pull qwen2.5-coder:3b
else
  echo "Ollama is not installed. Install it from https://ollama.com then run:  ollama pull qwen2.5-coder:3b"
fi

echo "== 3/3  Website (React) =="
cd frontend
rm -rf node_modules   # copied node_modules lose exec permission (vite: Permission denied)
npm ci
npm run build         # writes the website into backend/src/main/resources/static
cd ..

echo
echo "Done. Still to do once:"
echo "  - MySQL: run your 6 SQL scripts so database report_chooser exists"
echo "  - Set your MySQL login:  export DB_USERNAME=root  DB_PASSWORD='your-password'"
echo "Then start everything with:  bash start.sh"
