export const prettyColumn = (c) => {
  const s = String(c).replace(/_/g, ' ').trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
};

const RAW_NUMBER = /(^|_)(id|no|number|code|sku|phone|zip|year)$/i;
export const isIdLike = (c = '') => /(^|_)(id|no|number|code|sku)$/i.test(c);

export function formatCell(v, column = '') {
  if (v === null || v === undefined) return '—';
  if (typeof v === 'number' && !RAW_NUMBER.test(column)) {
    return Number.isInteger(v) ? v.toLocaleString('en-IN') : v.toLocaleString('en-IN', { maximumFractionDigits: 2 });
  }
  return String(v);
}

export function extractTables(sql = '') {
  const found = new Set();
  for (const m of sql.matchAll(/\b(?:from|join)\s+`?([a-z_]\w*)`?/gi)) found.add(m[1]);
  return [...found];
}

function splitTopLevel(s) {
  const out = [];
  let depth = 0;
  let cur = '';
  for (const ch of s) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) { out.push(cur.trim()); cur = ''; } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

// One clause per line, like the design's SQL block.
export function formatSql(sql) {
  if (!sql) return [];
  const flat = sql.replace(/\s+/g, ' ').trim()
    .replace(/\s+((?:(?:LEFT|RIGHT|INNER|FULL|CROSS)\s+)?(?:OUTER\s+)?JOIN|FROM|WHERE|GROUP\s+BY|HAVING|ORDER\s+BY|LIMIT)\b/gi, '\n$1');
  const lines = flat.split('\n').flatMap((l) => (/JOIN/i.test(l) ? l.replace(/\s+ON\s+/i, '\n  ON ').split('\n') : [l]));
  const m = lines[0].match(/^(SELECT(?:\s+DISTINCT)?)\s+(.*)$/i);
  if (!m) return lines;
  const cols = splitTopLevel(m[2]);
  return [m[1], ...cols.map((c, i) => `  ${c}${i < cols.length - 1 ? ',' : ''}`), ...lines.slice(1)];
}

// "VISUAL CLAUSES" view of the Builder tab.
export function parseClauses(sql = '') {
  const flat = sql.replace(/\s+/g, ' ').trim();
  const grab = (re) => { const m = flat.match(re); return m ? m[1].trim() : null; };
  const tables = extractTables(flat);
  const rows = [{ label: 'Source', value: tables.length ? tables.join(' ⋈ ') : '—' }];
  const where = grab(/\bWHERE\s+(.+?)(?=\s+(?:GROUP BY|HAVING|ORDER BY|LIMIT)\b|$)/i);
  const group = grab(/\bGROUP BY\s+(.+?)(?=\s+(?:HAVING|ORDER BY|LIMIT)\b|$)/i);
  const having = grab(/\bHAVING\s+(.+?)(?=\s+(?:ORDER BY|LIMIT)\b|$)/i);
  const order = grab(/\bORDER BY\s+(.+?)(?=\s+LIMIT\b|$)/i);
  const limit = grab(/\bLIMIT\s+(\d+)/i);
  if (where) rows.push({ label: 'Filter', value: where });
  if (group) rows.push({ label: 'Group', value: group });
  if (having) rows.push({ label: 'Having', value: having });
  if (order) rows.push({ label: 'Order', value: order });
  if (limit) rows.push({ label: 'Limit', value: limit });
  return rows;
}

export function toCsv(columns, rows) {
  const esc = (v) => {
    const s = v == null ? '' : String(v);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [columns, ...rows].map((r) => r.map(esc).join(',')).join('\n');
}

export function downloadCsv(name, text) {
  // \uFEFF (BOM) lets Excel read Telugu/Hindi/₹ correctly.
  const url = URL.createObjectURL(new Blob(['\uFEFF', text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Revoking immediately can cancel the download in Chrome; give it a moment.
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function timeAgo(ts) {
  if (!ts) return null;
  const s = Math.floor((Date.now() - ts) / 1000);
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
}

// One question per line. Pasted SQL stays as one statement.
export function splitQuestions(text) {
  const t = (text || '').trim();
  if (!t) return [];
  if (/^\s*(select|with)\b/i.test(t)) return [t];
  return t.split(/\r?\n/).map((l) => l.replace(/^\s*(?:\d+[.)]|[-*•])\s*/, '').trim()).filter(Boolean);
}
