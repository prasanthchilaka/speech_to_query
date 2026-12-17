const TIMEOUT_MS = 120000; // the AI can be slow on CPU, but never hang forever

// Turns raw browser/server failures into messages a person can act on.
function friendly(err, status) {
  if (err?.name === 'AbortError') return err.reason === 'timeout'
    ? 'This took too long. Try a simpler question, or check that Ollama is running.'
    : 'Cancelled.';
  if (err instanceof TypeError) return 'Cannot reach the server. Check that the backend is running (bash start.sh).';
  if (status === 502 || status === 503 || status === 504) return 'A service the app needs is not responding. Make sure Ollama and Whisper are running.';
  return null;
}

async function request(url, { signal, timeout = TIMEOUT_MS, ...options } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort('timeout'), timeout);
  const onAbort = () => ctrl.abort(signal.reason);
  if (signal) {
    if (signal.aborted) ctrl.abort(signal.reason);
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  try {
    const res = await fetch(url, { ...options, signal: ctrl.signal });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) {
      const msg = body.error || (typeof body.detail === 'string' ? body.detail : null) || friendly(null, res.status) || `Request failed (${res.status})`;
      throw Object.assign(new Error(msg), { sql: body.sql, mode: body.mode, status: res.status });
    }
    return body;
  } catch (e) {
    if (e.status) throw e;
    const err = new Error(friendly(Object.assign(e, { reason: ctrl.signal.reason }), 0) || e.message);
    err.aborted = ctrl.signal.aborted && ctrl.signal.reason !== 'timeout';
    throw err;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}

export const fetchColumns = () => request('/api/db/columns', { timeout: 15000 });
export const fetchInfo = () => request('/api/info', { timeout: 8000 });

export const runQuery = (question, signal) =>
  request('/api/query/run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question }),
    signal,
  });

export function transcribeAudio(blob, { language, translate } = {}) {
  const form = new FormData();
  form.append('audio', blob, 'speech.wav');
  if (language && language !== 'auto') form.append('language', language);
  if (translate) form.append('translate', 'true');
  return request('/api/speech/transcribe', { method: 'POST', body: form, timeout: 60000 });
}

// ---------- Files (upload + chat). Served by the local Python service on port 9000.
// In `npm run dev` Vite proxies /files-api to it; on :8080 the page calls port 9000 directly (CORS allowed there).
const FILES = location.port === '5173' ? '/files-api' : `${location.protocol}//${location.hostname}:9000`;

export const FILE_ACCEPT = '.pdf,.docx,.xlsx,.xlsm,.xls,.csv,.tsv,.pptx,.txt,.md,.json,.xml,.html,.htm,.sql,.log,.yaml,.yml,.ini,.properties,.py,.java,.js,.ts,.css,.sh,.rtf,.srt';

async function filesRequest(path, opts) {
  try {
    return await request(`${FILES}${path}`, opts);
  } catch (e) {
    if (/Cannot reach the server/.test(e.message)) {
      e.message = 'The file service is not running. Start it with: bash start.sh (it runs with Whisper on port 9000).';
    }
    throw e;
  }
}

const filesFetch = filesRequest;

export function uploadFile(file) {
  const form = new FormData();
  form.append('file', file, file.name);
  return filesFetch('/files', { method: 'POST', body: form, timeout: 120000 });
}
export const listFiles = () => filesFetch('/files', { timeout: 8000 });
export const deleteFile = (id) => filesFetch(`/files/${encodeURIComponent(id)}`, { method: 'DELETE', timeout: 8000 });
export const askFiles = (question, ids, history, signal) =>
  filesFetch('/files/ask', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question, ids, history }),
    timeout: 300000, // local AI on CPU can take a while for long files
    signal,
  });
