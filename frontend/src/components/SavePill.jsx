import { useEffect, useState } from 'react';
import { IconBookmarkPlus, IconX } from '@tabler/icons-react';

const KEY = 'speechquery.saved.v2';

function load() {
  try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch { return []; }
}

export default function SavePill({ question, onPick }) {
  const [name, setName] = useState('');
  const [saved, setSaved] = useState(load);
  const [flash, setFlash] = useState(false);

  useEffect(() => {
    try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch { /* storage unavailable */ }
  }, [saved]);

  function save() {
    const q = question.trim();
    if (!q) return;
    const label = name.trim() || q.split('\n')[0];
    setSaved((s) => [{ label, q }, ...s.filter((x) => x.q !== q)].slice(0, 8));
    setName('');
    setFlash(true);
    setTimeout(() => setFlash(false), 1600);
  }

  return (
    <>
      <div className="save-pill">
        <input
          type="text"
          aria-label="Save search name"
          placeholder="Save search"
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } }}
        />
        <button type="button" className="save-btn" aria-label="Save current query" onClick={save}>
          <IconBookmarkPlus size={16} className="mi" />
          <span>{flash ? 'Saved' : 'Save'}</span>
        </button>
      </div>
      {saved.length > 0 && (
        <div className="saved-list">
          {saved.map((s) => (
            <span className="saved-chip" key={s.q} role="button" tabIndex={0} title={s.q}
              onClick={() => onPick(s.q)} onKeyDown={(e) => { if (e.key === 'Enter') onPick(s.q); }}>
              <span className="txt">{s.label}</span>
              <span className="x" role="button" aria-label={`Remove ${s.label}`}
                onClick={(e) => { e.stopPropagation(); setSaved((all) => all.filter((x) => x.q !== s.q)); }}>
                <IconX size={12} />
              </span>
            </span>
          ))}
        </div>
      )}
    </>
  );
}
