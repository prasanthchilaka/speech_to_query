# Speech _To_Query  (React 19 + Mantine · Spring Boot · Whisper · Ollama)

Ask your MySQL database in plain words, by typing or by voice.
Dark interface from your Stitch design (version 2). The old Figma interface was removed.

    whisper-service/   Python + faster-whisper  (port 9000)  speech -> text
    backend/           Spring Boot              (port 8080)  AI -> SQL -> MySQL, AND serves the website
    frontend/          React 19 + Mantine source (only needed if you want to change the UI)

## Run it (website version)
MySQL login:     export DB_USERNAME=root  DB_PASSWORD='your-mysql-password'
One-time:        bash setup.sh
Every time:      bash start.sh
Then open:       http://localhost:8080

(MySQL must be running with database `report_chooser`; Ollama is started by start.sh.)
The website is already built into backend/src/main/resources/static, so you do NOT need Node.js to run it.

## Run it in VS Code (3 terminals)
T1  cd whisper-service && source .venv/bin/activate && uvicorn app:app --host 127.0.0.1 --port 9000
T2  cd backend && bash ./gradlew bootRun            -> website on http://localhost:8080
T3  (only if you edit the UI)  cd frontend && npm install && npm run dev   -> http://localhost:5173
    After editing:  npm run build   (writes the new website into the backend, then restart T2)

## Voice (Whisper)
Click the mic pill next to Ask, speak, then either click it again or just stop talking (it stops by itself
after about 1.4 s of silence). The text appears in the box and the question runs automatically.
- Accurate: your table and column names are sent to Whisper as a hint, so "sales order" or
  "supplier product" are spelled correctly. The browser converts the audio to 16 kHz mono WAV first.
- Fast: the model stays loaded and is warmed up at start; silence is trimmed; a fixed language skips detection.
- Pick the language under the search box ("Voice: English"). For Hindi / Telugu, "Translate to English" makes
  Whisper output English text, which the SQL model understands much better.
- Tuning (set before uvicorn):  WHISPER_MODEL=base (faster) | small (default) | medium (best, slower)
                                WHISPER_BEAM=1 (fastest) .. 5 (most accurate)

## Asking questions
- One question per line (Enter = ask, Shift+Enter = new line). Each line gets its own tab.
- Pasted SQL (starts with SELECT / WITH) runs directly, read-only.
- Simple questions ("list all products", "how many customers", "first 5 departments") are answered
  instantly with no AI. Questions that worked before are remembered (backend/query-memory.tsv).
- Select a row, then "Query row" shows everything about that row; "Run query" re-runs the SQL shown.

## Test questions (paste all together)
  List all products
  How many customers are there?
  Show all employees
  Show the first 5 departments
  How many sales orders are there?
  Show sales orders with customer names
  Total sales orders per customer
  Show employees with their department names
  Show products with their category names

## Troubleshooting
- "Backend offline": backend not running or MySQL login wrong (application.properties).
- "Whisper offline" in the footer: start whisper-service (first start downloads ~500 MB once).
- Mic disabled: use Chrome/Edge on http://localhost and allow microphone permission.
- Slow or wrong SQL on hard joins: in OllamaService.java set MODEL to "qwen2.5-coder:7b".
