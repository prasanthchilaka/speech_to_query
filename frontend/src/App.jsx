import { useCallback, useEffect, useRef, useState } from 'react';
import { askFiles, deleteFile, fetchColumns, fetchInfo, runQuery, uploadFile } from './api.js';
import { useAutoHideScrollbars, useTicker } from './hooks.js';
import { splitQuestions, timeAgo } from './utils.js';
import SavePill from './components/SavePill.jsx';
import QueryPanel from './components/QueryPanel.jsx';
import ResultsPanel from './components/ResultsPanel.jsx';
import SearchDock from './components/SearchDock.jsx';
import FileChatPanel from './components/FileChatPanel.jsx';

const POOL = 3; // questions answered at the same time
const EXAMPLES = [
  'List all products',
  'How many customers are there?',
  'Show sales orders with customer names',
];

export default function App() {
  const [question, setQuestion] = useState('');
  const [runs, setRuns] = useState([]); // [{ question, status, result, error }]
  const [active, setActive] = useState(0);
  const [batchId, setBatchId] = useState(0);
  const [updatedAt, setUpdatedAt] = useState(null);
  const [info, setInfo] = useState(null);
  const [online, setOnline] = useState(null);
  const [schema, setSchema] = useState([]);
  // Files attached to the search bar. While any are attached, questions go to the files instead of the database.
  const [files, setFiles] = useState([]); // [{ key, name, status: 'uploading'|'ready'|'error', id, pages, type, error }]
  const [chat, setChat] = useState([]);   // [{ role: 'user'|'assistant', content, sources, ms, mode, error }]
  const [chatBusy, setChatBusy] = useState(false);
  const chatAbortRef = useRef(null);
  const fileKeyRef = useRef(0);
  const batchRef = useRef(0);
  const abortRef = useRef(null);
  const lastInputRef = useRef('');
  const inputRef = useRef(null);
  const resultsRef = useRef(null);

  useTicker();
  useAutoHideScrollbars();

  useEffect(() => {
    const load = () => {
      if (document.hidden) return; // no background polling while you're on another tab
      fetchInfo().then((i) => { setInfo(i); setOnline(true); }).catch(() => setOnline(false));
    };
    load();
    fetchColumns().then((s) => setSchema(Array.isArray(s) ? s : [])).catch(() => {});
    const id = setInterval(load, 20000);
    document.addEventListener('visibilitychange', load);
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', load); };
  }, []);

  // Keyboard: "/" or Ctrl+K jumps to the search box from anywhere.
  useEffect(() => {
    const onKey = (e) => {
      const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) || e.target.isContentEditable;
      if ((e.key === '/' && !typing) || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k')) {
        e.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const patchRun = useCallback((batch, idx, patch) => {
    if (batch !== batchRef.current) return; // a newer search replaced this one
    setRuns((rs) => rs.map((r, i) => (i === idx ? { ...r, ...patch } : r)));
  }, []);

  const execute = useCallback(async (batch, idx, text) => {
    patchRun(batch, idx, { status: 'running', error: null });
    try {
      const data = await runQuery(text, abortRef.current?.signal);
      patchRun(batch, idx, { status: 'done', result: data, error: null });
      setUpdatedAt(Date.now());
      setOnline(true);
    } catch (e) {
      if (e.aborted) return; // replaced by a newer search
      patchRun(batch, idx, { status: 'error', result: null, error: { message: e.message, sql: e.sql, mode: e.mode } });
    }
  }, [patchRun]);

  const attachFiles = useCallback((list) => {
    const added = Array.from(list || []).map((file) => ({ key: ++fileKeyRef.current, name: file.name, status: 'uploading', file }));
    if (!added.length) return;
    setFiles((fs) => [...fs, ...added.map(({ file, ...f }) => f)]);
    added.forEach(async ({ key, file }) => {
      try {
        const info = await uploadFile(file);
        setFiles((fs) => fs.map((f) => (f.key === key ? { ...f, ...info, status: 'ready' } : f)));
      } catch (e) {
        setFiles((fs) => fs.map((f) => (f.key === key ? { ...f, status: 'error', error: e.message } : f)));
      }
    });
    inputRef.current?.focus();
  }, []);

  const removeFile = useCallback((key) => {
    setFiles((fs) => {
      const f = fs.find((x) => x.key === key);
      if (f?.id) deleteFile(f.id).catch(() => {}); // also forget it on disk
      const rest = fs.filter((x) => x.key !== key);
      if (!rest.length) { chatAbortRef.current?.abort(); setChat([]); setChatBusy(false); }
      return rest;
    });
  }, []);

  const askAboutFiles = useCallback(async (q) => {
    const ready = files.filter((f) => f.status === 'ready');
    setQuestion('');
    inputRef.current?.focus(); // ready for the follow-up question
    if (!ready.length) {
      const why = files.some((f) => f.status === 'uploading') ? 'Your file is still uploading. Ask again in a moment.' : 'None of the attached files could be read. Remove them, or attach another file.';
      setChat((c) => [...c, { role: 'user', content: q }, { role: 'assistant', content: why, error: true }]);
      return;
    }
    const history = chat.filter((m) => !m.error).map(({ role, content }) => ({ role, content }));
    setChat((c) => [...c, { role: 'user', content: q }]);
    setChatBusy(true);
    chatAbortRef.current = new AbortController();
    try {
      const res = await askFiles(q, ready.map((f) => f.id), history, chatAbortRef.current.signal);
      setChat((c) => [...c, { role: 'assistant', content: res.answer, sources: res.sources, ms: res.ms, mode: res.mode }]);
    } catch (e) {
      if (!e.aborted) setChat((c) => [...c, { role: 'assistant', content: e.message, error: true }]);
    } finally {
      setChatBusy(false);
    }
  }, [files, chat]);

  const submit = useCallback(async (input) => {
    const text = (input ?? question).trim();
    if (files.length) { if (text && !chatBusy) askAboutFiles(text); return; }
    const qs = splitQuestions(text);
    if (!qs.length) return;
    setQuestion(text);
    lastInputRef.current = text;

    abortRef.current?.abort(); // stop answering the previous search
    abortRef.current = new AbortController();
    const firstSearch = batchRef.current === 0;
    const batch = ++batchRef.current;
    setBatchId(batch);
    setActive(0);
    setRuns(qs.map((q) => ({ question: q, status: 'queued', result: null, error: null })));
    // On small screens the results appear below the fold: bring them into view.
    if (firstSearch || window.innerWidth < 1024) {
      requestAnimationFrame(() => resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }));
    }

    let next = 0;
    const worker = async () => {
      while (batch === batchRef.current) {
        const i = next++;
        if (i >= qs.length) return;
        await execute(batch, i, qs[i]);
      }
    };
    await Promise.all(Array.from({ length: Math.min(POOL, qs.length) }, worker));
  }, [question, execute, files.length, chatBusy, askAboutFiles]);

  const activeRun = runs[active];
  const result = activeRun?.status === 'done' ? activeRun.result : null;
  const error = activeRun?.status === 'error' ? activeRun.error : null;
  const loadingActive = Boolean(activeRun) && (activeRun.status === 'running' || activeRun.status === 'queued');
  const anyLoading = runs.some((r) => r.status === 'running' || r.status === 'queued');
  const seed = `${batchId}:${active}:${activeRun?.status ?? 'none'}`;

  const sql = result?.sql ?? error?.sql ?? '';
  const status = error ? 'error' : result ? 'ok' : 'idle';
  const ago = timeAgo(updatedAt);

  const done = runs.filter((r) => r.status === 'done');
  const failed = runs.filter((r) => r.status === 'error').length;
  const instant = done.filter((r) => ['template', 'cache'].includes(r.result.source)).length;
  const summary = runs.length > 1
    ? (anyLoading ? `Answering ${done.length + failed + 1} of ${runs.length}…` : `${done.length} of ${runs.length} answered · ${instant} instant${failed ? ` · ${failed} failed` : ''}`)
    : '';

  // "Run query" re-runs the SQL shown in the panel directly (no AI, instant).
  const runShownSql = () => { if (activeRun && sql) execute(batchRef.current, active, sql); };

  return (
    <div className="page">
      <header className="header animate-enter">
        <div className="brand-wrap"><h1 className="brand">Speech _To_Query</h1></div>
        <div className="conn-pill" title={online ? 'Backend connected' : 'Backend offline'}>
          <span className={`dot ${online ? 'ok pulse' : online === false ? 'bad' : ''}`} aria-hidden="true" />
        </div>
      </header>

      <main className="main">
        <aside className="aside animate-enter-1">
          <SavePill question={question} onPick={(q) => submit(q)} />
          <QueryPanel sql={sql} status={status} source={result?.source} running={loadingActive} onRun={runShownSql} animKey={seed} />
          <div className="tagline">
            <span className="eyebrow">EXPLORE YOUR DATA</span>
            <p>Ask naturally. Get precise answers.</p>
          </div>
        </aside>

        <section className="section-right animate-enter-2" ref={resultsRef}>
          {files.length > 0 ? (
            <FileChatPanel files={files} messages={chat} busy={chatBusy} onAsk={askAboutFiles}
              onClear={() => setChat([])} />
          ) : runs.length === 0 ? (
            <div className="welcome">
              <p className="t">What do you want to know?</p>
              <p className="s">Ask about your database below, by typing or with the mic. Or attach a file (PDF, Word, Excel, PowerPoint, CSV, text) with the <b>Upload</b> button to chat with it.</p>
              <div className="chips">
                {EXAMPLES.map((ex, i) => (
                  <button key={ex} type="button" className="chip" style={{ '--d': `${200 + i * 70}ms` }} onClick={() => submit(ex)}>{ex}</button>
                ))}
              </div>
            </div>
          ) : (
          <ResultsPanel
            runs={runs} tab={active} onTab={setActive}
            result={result} error={error} loading={loadingActive} seed={seed}
            refreshing={anyLoading} onRefresh={() => submit(lastInputRef.current)}
            updatedText={ago ? `Data last updated ${ago}` : 'No data yet'}
            onExample={(q) => submit(q)} onQueryRow={(q) => submit(q)}
            schema={schema} summary={summary}
          />
          )}
        </section>
      </main>

      <div className="dock-row animate-enter-3">
        <SearchDock
          question={question} setQuestion={setQuestion} onSubmit={submit} inputRef={inputRef}
          busy={anyLoading || chatBusy} info={info} online={online}
          files={files} onAttach={attachFiles} onRemoveFile={removeFile}
          latency={result?.totalDurationMs ?? null}
        />
      </div>
    </div>
  );
}
