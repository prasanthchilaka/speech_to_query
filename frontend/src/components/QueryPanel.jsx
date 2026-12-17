import { useState } from 'react';
import { Collapse, SegmentedControl } from '@mantine/core';
import { IconCheck, IconCode, IconCopy, IconPlayerPlayFilled } from '@tabler/icons-react';
import { formatSql, parseClauses } from '../utils.js';

const SOURCE_NOTE = { template: ' · instant', cache: ' · from memory', sql: ' · your SQL' };

export default function QueryPanel({ sql, status, source, running, onRun, animKey }) {
  const [open, setOpen] = useState(true);
  const [view, setView] = useState('sql');
  const [copied, setCopied] = useState(false);

  const lines = formatSql(sql);
  const clauses = parseClauses(sql);

  async function copy() {
    if (!sql) return;
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
    } catch { /* clipboard blocked: still show feedback */ }
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  }

  return (
    <article className="card query-card">
      <header className="card-head">
        <div className="card-title">
          <IconCode size={16} className="mi" />
          <h2>Query</h2>
        </div>
        <button type="button" className="mini-btn" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
          {open ? '- Minimize' : '+ Expand'}
        </button>
      </header>

      <Collapse expanded={open} transitionDuration={280} transitionTimingFunction="cubic-bezier(0.16, 1, 0.3, 1)">
        <div className="query-body">
          <SegmentedControl
            className="seg"
            fullWidth
            radius="xl"
            value={view}
            onChange={setView}
            data={[{ value: 'builder', label: 'Builder' }, { value: 'sql', label: 'SQL' }]}
            aria-label="Query mode"
          />

          {view === 'sql' ? (
            <div>
              <div className="sql-head">
                <span className="eyebrow">GENERATED SQL</span>
                <button type="button" className="copy-btn" onClick={copy} disabled={!sql} aria-label="Copy generated SQL">
                  <IconCopy size={14} />
                  {copied && <span className="fb">Copied</span>}
                </button>
              </div>
              <div className="code-box" key={`${animKey}-sql`}>
                {lines.length ? lines.map((l, i) => (
                  <div className="sql-line" key={i} style={{ animationDelay: `${i * 40}ms` }}>
                    <span className="ln tnum">{String(i + 1).padStart(2, ' ')}</span>
                    <span className="code">{l}</span>
                  </div>
                )) : <p className="sql-empty">The SQL I generate will appear here.</p>}
              </div>
            </div>
          ) : (
            <div>
              <span className="eyebrow" style={{ display: 'block', marginBottom: 8 }}>VISUAL CLAUSES</span>
              <div className="code-box kv" key={`${animKey}-builder`} style={{ fontFamily: 'inherit' }}>
                {sql ? clauses.map((c, i) => (
                  <div className="kv-row" key={c.label} style={{ animationDelay: `${i * 50}ms` }}>
                    <span className="k">{c.label}</span>
                    <span className="v">{c.value}</span>
                  </div>
                )) : <p className="sql-empty">Clauses appear after your first question.</p>}
              </div>
            </div>
          )}

          <div className={`status-line ${status === 'error' ? 'err' : ''}`}>
            {status === 'ok' && <IconCheck size={14} className="mi" />}
            {status === 'error' && <span className="dot bad" />}
            <span>
              {status === 'ok' ? `Read-only query · Valid SQL${SOURCE_NOTE[source] || ''}`
                : status === 'error' ? 'This query could not be run' : 'Waiting for a question'}
            </span>
          </div>

          <footer>
            <button type="button" className="run-btn" onClick={onRun} disabled={!sql || running}>
              <IconPlayerPlayFilled size={16} />
              <span>{running ? 'Running...' : 'Run query'}</span>
            </button>
          </footer>
        </div>
      </Collapse>
    </article>
  );
}
