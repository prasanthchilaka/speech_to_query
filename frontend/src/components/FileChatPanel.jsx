import { Fragment, useEffect, useRef, useState } from 'react';
import { IconCopy, IconFileText, IconSparkles, IconTrash } from '@tabler/icons-react';

const QUICK = [
  'Summarize this file',
  'What are the key points?',
  'List the important numbers and dates',
];

// Renders the AI's plain text with light formatting: paragraphs, "- " bullets, "1." lists and **bold**.
function inline(text) {
  return text.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith('**') && part.endsWith('**') ? <strong key={i}>{part.slice(2, -2)}</strong> : <Fragment key={i}>{part}</Fragment>);
}

function Formatted({ text }) {
  const blocks = [];
  let list = null;
  for (const raw of text.split('\n')) {
    const line = raw.trimEnd();
    const bullet = line.match(/^\s*(?:[-*•]|\d+[.)])\s+(.*)$/);
    if (bullet) {
      if (!list) { list = { ordered: /^\s*\d/.test(line), items: [] }; blocks.push(list); }
      list.items.push(bullet[1]);
    } else {
      list = null;
      if (line.trim()) blocks.push(line.replace(/^#+\s*/, ''));
    }
  }
  return blocks.map((b, i) => (typeof b === 'string'
    ? <p key={i}>{inline(b)}</p>
    : b.ordered
      ? <ol key={i}>{b.items.map((t, j) => <li key={j}>{inline(t)}</li>)}</ol>
      : <ul key={i}>{b.items.map((t, j) => <li key={j}>{inline(t)}</li>)}</ul>));
}

export default function FileChatPanel({ files, messages, busy, onAsk, onClear }) {
  const endRef = useRef(null);
  const [copied, setCopied] = useState(-1);
  const ready = files.filter((f) => f.status === 'ready');

  useEffect(() => { endRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }); }, [messages.length, busy]);

  async function copy(i, text) {
    try { await navigator.clipboard.writeText(text); } catch { /* clipboard blocked */ }
    setCopied(i);
    setTimeout(() => setCopied(-1), 1400);
  }

  return (
    <article className="card results results-enter chat-card">
      <div className={`progress ${busy ? 'on' : ''}`} />
      <header className="res-head">
        <div className="res-left">
          <div className="res-title"><IconSparkles size={16} className="mi" /><h2 style={{ font: 'inherit', letterSpacing: 'inherit' }}>Ask your files</h2></div>
          <span className="badge tnum">{ready.length} file{ready.length === 1 ? '' : 's'}</span>
        </div>
        <div className="res-actions">
          <button type="button" className="pill-btn" onClick={onClear} disabled={!messages.length || busy}>
            <IconTrash size={16} className="mi" /><span>Clear chat</span>
          </button>
        </div>
      </header>

      <div className="chat-files">
        {files.map((f) => (
          <span key={f.key} className={`chat-file ${f.status}`} title={f.error || f.name}>
            <IconFileText size={13} />{f.name}{f.pages ? <em>{f.pages} {f.type === 'pdf' ? 'pages' : f.type === 'pptx' ? 'slides' : 'sheets'}</em> : null}
          </span>
        ))}
      </div>

      <div className="chat-body">
        {messages.length === 0 && (
          <div className="empty chat-empty">
            <p className="t">{ready.length ? 'What do you want to know about it?' : 'Reading your file…'}</p>
            <p className="s">Answers come only from your file, on this computer. Remove the file to go back to database questions.</p>
            {ready.length > 0 && (
              <div className="chips">
                {QUICK.map((q, i) => <button key={q} type="button" className="chip" style={{ '--d': `${i * 70}ms` }} onClick={() => onAsk(q)}>{q}</button>)}
              </div>
            )}
          </div>
        )}

        {messages.map((m, i) => (
          <div key={i} className={`msg ${m.role}${m.error ? ' err' : ''}`}>
            {m.role === 'user' ? <p>{m.content}</p> : (
              <>
                <div className="msg-text"><Formatted text={m.content} /></div>
                {!m.error && (
                  <div className="msg-meta">
                    {m.ms != null && <span className="tnum">{(m.ms / 1000).toFixed(1)} s</span>}
                    {m.mode === 'sampled' && <span>· long file: summary of sampled parts</span>}
                    {m.sources?.length > 0 && (
                      <details>
                        <summary>Sources ({m.sources.length})</summary>
                        {m.sources.map((s, j) => <p key={j}><b>{s.name}</b>: “{s.snippet}…”</p>)}
                      </details>
                    )}
                    <button type="button" className="copy-btn" onClick={() => copy(i, m.content)} aria-label="Copy answer">
                      <IconCopy size={13} /><span className="fb">{copied === i ? 'Copied' : 'Copy'}</span>
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        ))}

        {busy && (
          <div className="msg assistant typing" aria-label="Thinking">
            <i /><i /><i /><span>Reading the file and thinking…</span>
          </div>
        )}
        <div ref={endRef} />
      </div>
    </article>
  );
}
