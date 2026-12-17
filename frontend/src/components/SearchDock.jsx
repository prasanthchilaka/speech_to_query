import { useRef, useState } from 'react';
import { Loader, Menu, Textarea } from '@mantine/core';
import { IconAlertTriangle, IconArrowUp, IconChevronDown, IconFileText, IconMicrophone, IconPaperclip, IconSearch, IconX } from '@tabler/icons-react';
import { FILE_ACCEPT } from '../api.js';
import { useVoice } from '../useVoice.js';
import { splitQuestions } from '../utils.js';

const LANGS = [
  { value: 'en', label: 'English' },
  { value: 'hi', label: 'Hindi' },
  { value: 'te', label: 'Telugu' },
  { value: 'auto', label: 'Auto-detect' },
];

const HISTORY_KEY = 'speechquery.history.v1';
const loadHistory = () => { try { return JSON.parse(localStorage.getItem(HISTORY_KEY)) || []; } catch { return []; } };

export default function SearchDock({ question, setQuestion, onSubmit, busy, info, online, latency, inputRef, files = [], onAttach, onRemoveFile }) {
  const [lang, setLang] = useState('en');
  const [translate, setTranslate] = useState(true);
  const historyRef = useRef(loadHistory());
  const navRef = useRef({ index: -1, draft: '' }); // position while browsing history with ↑/↓
  const fileInputRef = useRef(null);
  const [dragging, setDragging] = useState(false);
  const fileMode = files.length > 0;

  // Every question asked (typed or spoken) is remembered for ↑/↓, newest first.
  function ask(text) {
    const q = (text ?? '').trim();
    if (!q || busy) return;
    historyRef.current = [q, ...historyRef.current.filter((h) => h !== q)].slice(0, 30);
    try { localStorage.setItem(HISTORY_KEY, JSON.stringify(historyRef.current)); } catch { /* storage off */ }
    navRef.current = { index: -1, draft: '' };
    onSubmit(q);
  }

  function browseHistory(e, dir) {
    const el = e.currentTarget;
    const before = el.value.slice(0, el.selectionStart);
    const after = el.value.slice(el.selectionEnd);
    // Only when the caret is on the first line (↑) or last line (↓), so normal multi-line editing still works.
    if ((dir < 0 && before.includes('\n')) || (dir > 0 && after.includes('\n'))) return;
    const h = historyRef.current;
    const nav = navRef.current;
    const next = nav.index + (dir < 0 ? 1 : -1);
    if (next < -1 || next >= h.length) return;
    e.preventDefault();
    if (nav.index === -1) nav.draft = question;
    nav.index = next;
    setQuestion(next === -1 ? nav.draft : h[next]);
  }

  const voice = useVoice({
    language: lang,
    translate: translate && lang !== 'en' && lang !== 'auto',
    onText: (text) => { setQuestion(text); ask(text); },
  });
  const listening = voice.state === 'listening';
  const transcribing = voice.state === 'transcribing';
  const count = splitQuestions(question).length;
  const whisperUp = info?.whisper?.up;
  const langLabel = LANGS.find((l) => l.value === lang)?.label;

  const toggleMic = () => { if (listening) voice.stop(); else if (!transcribing) voice.start(); };
  const placeholder = listening ? 'Listening… speak your question'
    : transcribing ? 'Transcribing with Whisper…'
      : fileMode ? 'Ask anything about your file… (e.g. summarize it)'
        : 'Ask anything about customers, orders, or revenue...';

  // Drag a file anywhere onto the search bar to attach it.
  const dragProps = {
    onDragOver: (e) => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDragging(true); } },
    onDragLeave: (e) => { if (!e.currentTarget.contains(e.relatedTarget)) setDragging(false); },
    onDrop: (e) => { if (e.dataTransfer.files.length) { e.preventDefault(); setDragging(false); onAttach?.(e.dataTransfer.files); } },
  };

  return (
    <div className="dock-wrap">
      <form className={`dock ${busy ? 'is-busy' : ''} ${dragging ? 'is-drop' : ''}`} role="search" onSubmit={(e) => { e.preventDefault(); ask(question); }} {...dragProps}>
        {dragging && <div className="drop-hint" aria-hidden="true">Drop to attach your file</div>}
        {fileMode && (
          <div className="file-chips">
            {files.map((f) => (
              <span key={f.key} className={`file-chip ${f.status}`} title={f.error || `${f.name}${f.chars ? ` · ${f.chars.toLocaleString()} characters` : ''}`}>
                {f.status === 'uploading' ? <Loader size={12} color="gray" /> : f.status === 'error' ? <IconAlertTriangle size={13} /> : <IconFileText size={13} />}
                <span className="nm">{f.name}</span>
                {f.status === 'error' && <span className="why">{f.error}</span>}
                <button type="button" className="x" aria-label={`Remove ${f.name}`} title="Remove file" onClick={() => onRemoveFile?.(f.key)}><IconX size={12} /></button>
              </span>
            ))}
          </div>
        )}
        <div className="dock-row-input">
          <span className="dock-search-icon" aria-hidden="true"><IconSearch size={18} /></span>

          <Textarea
            className={`dock-input ${listening ? 'is-live' : ''}`}
            variant="unstyled"
            autosize
            minRows={1}
            maxRows={8}
            ref={inputRef}
            autoFocus
            value={question}
            placeholder={placeholder}
            aria-label="Natural language database query"
            onChange={(e) => { navRef.current.index = -1; setQuestion(e.currentTarget.value); }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return; // typing Telugu/Hindi with an IME
              if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); ask(question); }
              else if (e.key === 'Escape' && question) { e.preventDefault(); setQuestion(''); }
              else if (e.key === 'ArrowUp') browseHistory(e, -1);
              else if (e.key === 'ArrowDown') browseHistory(e, 1);
            }}
          />

          <div className="actions">
            <div className="pair">
              <button type="button" className={`round-btn clear-btn ${question ? 'show' : ''}`} aria-label="Clear search query" title="Clear (Esc)"
                tabIndex={question ? 0 : -1} onClick={() => { setQuestion(''); inputRef?.current?.focus(); }}><IconX size={16} /></button>
              <button type="submit" className="ask-btn" aria-label="Run natural language query" title="Ask (Enter)" disabled={busy || !question.trim()}>
                <span>{busy ? 'Asking' : 'Ask'}</span>
                {count > 1 && <span className="lbl-count tnum">{count}</span>}
                {busy ? <Loader size={14} color="white" /> : <IconArrowUp size={16} />}
              </button>
            </div>

            <button type="button" className={`mic-btn ${listening ? 'on' : ''}`} aria-pressed={listening} aria-label={listening ? 'Stop and transcribe' : 'Activate microphone'} title={listening ? 'Stop listening' : 'Speak your question'}
              disabled={!voice.supported || transcribing} onClick={toggleMic}>
              <span className="mic-wrap">
                <span className="mic-ring" aria-hidden="true" />
                {transcribing ? <Loader size={12} color="green" /> : <IconMicrophone size={14} />}
              </span>
              <span className={`wave ${listening || transcribing ? '' : 'paused'}`} aria-hidden="true"><i /><i /><i /><i /><i /></span>
            </button>
          </div>
        </div>

        <div className="dock-foot">
          <div className="left">
            {fileMode && <><span className="mode-pill">Asking your files</span><span className="sep" aria-hidden="true">·</span></>}
            <span className={`dot ${online ? 'ok pulse' : online === false ? 'bad' : ''}`} aria-hidden="true" />
            <span>{online ? 'Backend connected' : online === false ? 'Backend offline' : 'Connecting…'}</span>
            {info?.database && <><span className="sep" aria-hidden="true">·</span><span className="muted">{info.product} · {info.database}</span></>}
            {listening && <span className="voice-status">● Listening… stops when you pause</span>}
            {transcribing && <span className="voice-status">Transcribing…</span>}
            {voice.error && !listening && !transcribing && <span className="voice-status err">{voice.error}</span>}
            {!voice.error && !listening && !transcribing && online && whisperUp === false && <span className="voice-status warn">Whisper offline — start it to use the mic</span>}
          </div>
          <div className="right">
            <Menu position="top-end" shadow="md" transitionProps={{ transition: 'pop-bottom-right', duration: 140 }}>
              <Menu.Target>
                <button type="button" className="lang-btn">Voice: {langLabel}<IconChevronDown size={12} /></button>
              </Menu.Target>
              <Menu.Dropdown>
                <Menu.Label>Speaking language</Menu.Label>
                {LANGS.map((l) => <Menu.Item key={l.value} onClick={() => setLang(l.value)} fw={l.value === lang ? 700 : 400}>{l.label}</Menu.Item>)}
                {lang !== 'en' && lang !== 'auto' && (
                  <>
                    <Menu.Divider />
                    <Menu.Item onClick={() => setTranslate((t) => !t)}>{translate ? '✓ ' : ''}Translate to English</Menu.Item>
                  </>
                )}
              </Menu.Dropdown>
            </Menu>
            <span className="sep hint-sep" aria-hidden="true">·</span>
            <span className="muted hint">Enter to ask · Shift+Enter new line · ↑ previous</span>
            <span className="sep" aria-hidden="true">·</span>
            <span className="muted tnum">
              {voice.lastMs != null && voice.state === 'idle' && !latency ? `Whisper: ${voice.lastMs}ms` : latency != null ? `Last query: ${latency}ms` : 'Ready'}
            </span>
          </div>
        </div>
      </form>

      {/* Upload sits outside the search bar, on its right */}
      <input ref={fileInputRef} type="file" multiple accept={FILE_ACCEPT} hidden
        onChange={(e) => { onAttach?.(e.currentTarget.files); e.currentTarget.value = ''; }} />
      <button type="button" className={`upload-btn ${fileMode ? 'on' : ''} ${dragging ? 'is-drop' : ''}`} {...dragProps}
        aria-label="Upload a file" title="Upload a file to chat with it (PDF, Word, Excel, PowerPoint, CSV, text)"
        onClick={() => fileInputRef.current?.click()}>
        <IconPaperclip size={26} stroke={1.8} />
        <span className="lbl">Upload</span>
        {fileMode && <span className="count tnum">{files.length}</span>}
      </button>
    </div>
  );
}
