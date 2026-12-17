import { useEffect, useMemo, useState } from 'react';
import { Menu, Popover, Skeleton, Table, TextInput } from '@mantine/core';
import { IconChevronDown, IconChevronLeft, IconChevronRight, IconDownload, IconFilter, IconRefresh, IconSearch, IconCopy, IconTable } from '@tabler/icons-react';
import { downloadCsv, extractTables, formatCell, isIdLike, prettyColumn, toCsv } from '../utils.js';

const PAGE_SIZES = [5, 7, 10, 25, 50];
const EXAMPLES = [
  'List all products',
  'How many customers are there?',
  'Show sales orders with customer names',
];

export default function ResultsPanel({
  runs, tab, onTab, result, error, loading, seed, refreshing, onRefresh, updatedText, onExample, onQueryRow, schema, summary,
}) {
  const [filter, setFilter] = useState('');
  const [filterOpen, setFilterOpen] = useState(false);
  const [pageSize, setPageSize] = useState(7);
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState(0);
  const [copied, setCopied] = useState('');

  useEffect(() => { setPage(1); setSelected(0); setFilter(''); }, [seed]);

  const columns = result?.columns ?? [];
  const indexed = useMemo(() => (result?.rows ?? []).map((r, i) => ({ r, i })), [result]);
  const filtered = useMemo(() => {
    const f = filter.trim().toLowerCase();
    return f ? indexed.filter(({ r }) => r.some((c) => String(c ?? '').toLowerCase().includes(f))) : indexed;
  }, [indexed, filter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const start = (safePage - 1) * pageSize;
  const pageRows = filtered.slice(start, start + pageSize);
  const hasData = Boolean(result) && !error;
  const from = filtered.length ? start + 1 : 0;
  const to = Math.min(start + pageSize, filtered.length);

  const row = hasData ? result.rows[selected] : null;
  const firstVal = row ? row[0] : null;
  const summaryText = row
    ? `Selected: ${formatCell(firstVal, columns[0])}${columns.slice(1, 4).map((c, i) => ` · ${prettyColumn(c)}: ${formatCell(row[i + 1], c)}`).join('')}`
    : '';

  function queryRow() {
    if (!row) return;
    const tables = extractTables(result.sql);
    const known = schema.filter((c) => c.table_name === tables[0]).map((c) => c.column_name);
    if (tables.length === 1 && known.includes(columns[0]) && firstVal != null) {
      const lit = typeof firstVal === 'number' ? String(firstVal) : `'${String(firstVal).replace(/'/g, "''")}'`;
      onQueryRow(`SELECT * FROM \`${tables[0]}\` WHERE \`${columns[0]}\` = ${lit} LIMIT 50`);
    } else {
      onQueryRow(`Show all details for ${firstVal}`);
    }
  }

  async function copyValue() {
    if (firstVal == null) return;
    try { await navigator.clipboard.writeText(String(firstVal)); } catch { /* blocked */ }
    setCopied(`Copied ${firstVal}`);
    setTimeout(() => setCopied(''), 1600);
  }

  function exportCsv() {
    downloadCsv('results.csv', toCsv(columns.map(prettyColumn), filtered.map(({ r }) => r)));
  }

  return (
    <article className="card results results-enter">
      <div className={`progress ${loading ? 'on' : ''}`} />

      <header className="res-head">
        <div className="res-left">
          <div className="res-title"><IconTable size={16} className="mi" /><h2 style={{ font: 'inherit', letterSpacing: 'inherit' }}>Results</h2></div>
          <span className="badge tnum" key={seed}>{hasData ? result.rowCount : 0}</span>
          <button type="button" className="refresh-btn" onClick={onRefresh} disabled={refreshing || !runs.length}>
            <span>{updatedText}</span>
            <IconRefresh size={16} className={`mi ${refreshing ? 'spinning' : ''}`} />
          </button>
        </div>
        <div className="res-actions">
          <Popover opened={filterOpen} onChange={setFilterOpen} position="bottom-end" withArrow shadow="md" transitionProps={{ transition: 'pop-top-right', duration: 150 }}>
            <Popover.Target>
              <button type="button" className={`pill-btn ${filter ? 'is-on' : ''}`} onClick={() => setFilterOpen((o) => !o)} disabled={!hasData}>
                <IconFilter size={16} className="mi" /><span>Filter</span>
              </button>
            </Popover.Target>
            <Popover.Dropdown>
              <TextInput className="pop-input" data-autofocus size="xs" w={220} placeholder="Filter rows…" leftSection={<IconSearch size={12} />}
                value={filter} onChange={(e) => { setFilter(e.currentTarget.value); setPage(1); }} />
            </Popover.Dropdown>
          </Popover>
          <button type="button" className="pill-btn" onClick={exportCsv} disabled={!hasData}>
            <IconDownload size={16} className="mi" /><span>Export</span>
          </button>
        </div>
      </header>

      {runs.length > 1 && (
        <div className="run-tabs" role="tablist">
          {runs.map((r, i) => (
            <button key={i} type="button" role="tab" aria-selected={i === tab} data-status={r.status}
              className={`run-tab${i === tab ? ' is-active' : ''}`} style={{ '--d': `${i * 40}ms` }} title={r.question} onClick={() => onTab(i)}>
              <i className="dot" />
              <span className="lbl">{i + 1}. {r.question}</span>
              {r.status === 'done' && <span className="cnt tnum">{r.result.rowCount}</span>}
            </button>
          ))}
          <span className="run-summary tnum">{summary}</span>
        </div>
      )}

      <div className={`res-body${loading && hasData ? ' dimmed' : ''}`}>
        {error ? (
          <div className="empty shake" key={`${seed}-err`}>
            <p className="t">That query didn’t work</p>
            <p className="s">{error.message}</p>
            <button type="button" className="pill-btn" style={{ marginTop: 6 }} onClick={onRefresh} disabled={refreshing}>
              <IconRefresh size={16} className="mi" /><span>Try again</span>
            </button>
          </div>
        ) : !hasData && loading ? (
          <div className="skeleton-rows">{Array.from({ length: 7 }).map((_, i) => <Skeleton key={i} height={30} radius="xl" />)}</div>
        ) : !hasData ? (
          <div className="empty">
            <p className="t">No results yet</p>
            <p className="s">Ask a question below — put one question on each line to ask several at once. Or try one of these:</p>
            <div className="chips">
              {EXAMPLES.map((ex, i) => <button key={ex} type="button" className="chip" style={{ '--d': `${i * 70}ms` }} onClick={() => onExample(ex)}>{ex}</button>)}
            </div>
          </div>
        ) : (
          <Table.ScrollContainer minWidth={560} type="native">
            <Table className="rtable" withRowBorders={false}>
              <Table.Thead>
                <Table.Tr>
                  <Table.Th className="c-first"><span className="radio" aria-hidden="true" /></Table.Th>
                  {columns.map((c, j) => <Table.Th key={c} className={j === columns.length - 1 ? 'c-last' : undefined}>{prettyColumn(c)}</Table.Th>)}
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {pageRows.map(({ r, i }, idx) => (
                  <Table.Tr key={`${seed}-${safePage}-${i}`} className="row-stagger" aria-selected={i === selected}
                    style={{ animationDelay: `${idx * 40}ms` }} onClick={() => setSelected(i)}>
                    <Table.Td className="c-first"><span className={`radio ${i === selected ? 'on' : ''}`} aria-hidden="true"><span className="rd" /></span></Table.Td>
                    {r.map((cell, j) => (
                      <Table.Td key={j} className={`${j === 0 ? 'cell-first' : ''} ${typeof cell === 'number' ? 'tnum' : ''} ${j === r.length - 1 ? 'c-last' : ''}`}>
                        {formatCell(cell, columns[j])}
                      </Table.Td>
                    ))}
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
            {pageRows.length === 0 && <p className="empty s" style={{ minHeight: 0 }}>No rows match “{filter}”.</p>}
          </Table.ScrollContainer>
        )}
      </div>

      {hasData && row && (
        <div className="sel-bar" key={`${seed}-${selected}`}>
          <div className="sel-left tnum"><span className="dot" style={{ background: 'var(--accent)' }} /><span className="txt">{summaryText}</span></div>
          <div className="sel-actions">
            <button type="button" className="mini-btn" onClick={queryRow}><IconSearch size={12} className="mi" /><span>Query row</span></button>
            <button type="button" className="mini-btn" onClick={copyValue}><IconCopy size={12} className="mi" /><span>{copied || (isIdLike(columns[0]) ? 'Copy ID' : 'Copy value')}</span></button>
          </div>
        </div>
      )}

      <footer className="res-foot">
        <span className="tnum">{hasData ? `Showing ${from}–${to} of ${filtered.length} rows` : 'Showing 0 rows'}</span>
        <div className="foot-right">
          <div className="rpp">
            <span>Rows per page</span>
            <Menu position="top-end" shadow="md" transitionProps={{ transition: 'pop-bottom-right', duration: 140 }}>
              <Menu.Target>
                <button type="button" className="rpp-btn"><span className="tnum">{pageSize}</span><IconChevronDown size={14} /></button>
              </Menu.Target>
              <Menu.Dropdown>
                {PAGE_SIZES.map((n) => <Menu.Item key={n} onClick={() => { setPageSize(n); setPage(1); }}>{n}</Menu.Item>)}
              </Menu.Dropdown>
            </Menu>
          </div>
          <div className="pager">
            <div className="rpp">
              <span className="page-badge tnum" key={safePage}>{safePage}</span>
              <span className="tnum">of {totalPages}</span>
            </div>
            <div className="rpp">
              <button type="button" className="round-btn accent" aria-label="Previous page" disabled={safePage <= 1} onClick={() => setPage(safePage - 1)}><IconChevronLeft size={16} /></button>
              <button type="button" className="round-btn accent" aria-label="Next page" disabled={safePage >= totalPages} onClick={() => setPage(safePage + 1)}><IconChevronRight size={16} /></button>
            </div>
          </div>
        </div>
      </footer>
    </article>
  );
}
