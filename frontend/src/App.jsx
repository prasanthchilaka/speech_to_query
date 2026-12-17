import { useCallback, useEffect, useRef, useState } from 'react';
import { fetchColumns, fetchInfo, runQuery } from './api.js';
import { useAutoHideScrollbars, useTicker } from './hooks.js';
import { splitQuestions, timeAgo } from './utils.js';
import SavePill from './components/SavePill.jsx';
import QueryPanel from './components/QueryPanel.jsx';
import ResultsPanel from './components/ResultsPanel.jsx';
import SearchDock from './components/SearchDock.jsx';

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

  const submit = useCallback(async (input) => {
    const text = (input ?? question).trim();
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
  }, [question, execute]);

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
          {runs.length === 0 ? (
            <div className="welcome">
              <p className="t">What do you want to know?</p>
              <p className="s">Ask a question below, by typing or with the mic. Put one question on each line to ask several at once.</p>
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
          busy={anyLoading} info={info} online={online}
          latency={result?.totalDurationMs ?? null}
        />
      </div>
    </div>
  );
}
