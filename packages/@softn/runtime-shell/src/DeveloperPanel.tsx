/**
 * What an app does while it runs, for somebody who builds it: each request with its program, its
 * SQL and its save, its databases, what it prints, and what runs it. Opened by the person, for one
 * app; nothing is recorded before that, and what was is forgotten when it is closed. It changes
 * nothing in the app.
 */
import React, { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { ContainerDiagnostics, RequestTrace, SaveTrace, SqlSchemaMetadata, SqlValue, VirtualDirEntry } from '@softn/container';
import type { AppLog, LogEntry } from './appLog';
import { sizeOf } from './DatabaseNotice';
import { developerReport, REPORT_PARTS, type ReportPart } from './developerReport';

const styles = `
  .softn-dev { flex: 0 0 auto; display: flex; flex-direction: column; height: min(46%, 460px); min-height: 220px; min-width: 0; background: var(--ink-2); color: var(--paper); border-top: 1px solid var(--line); font-family: var(--body); font-size: 0.8125rem; line-height: 1.45; }
  .softn-dev--inside { height: 100%; min-height: 0; border-top: 0; }
  .softn-dev button { font: inherit; color: inherit; cursor: pointer; }
  .softn-dev :focus-visible { outline: 2px solid var(--focus, var(--paper)); outline-offset: -2px; }
  .softn-dev-bar { display: flex; align-items: center; gap: 0.25rem; flex-wrap: wrap; padding: 0 0.5rem; border-bottom: 1px solid var(--line-soft); flex: 0 0 auto; }
  .softn-dev-bar [role="tablist"] { display: flex; }
  .softn-dev .softn-dev-bar [role="tab"] { height: auto; padding: 0.55rem 0.7rem; background: none; border: 0; border-radius: 0; color: var(--dim); white-space: nowrap; box-shadow: inset 0 -2px 0 transparent; }
  .softn-dev .softn-dev-bar [role="tab"][aria-selected="true"] { color: var(--paper); box-shadow: inset 0 -2px 0 var(--mint); }
  .softn-dev-actions { display: flex; gap: 0.25rem; margin-left: auto; padding: 0.25rem 0; }
  .softn-dev-button { padding: 0.25rem 0.6rem; background: transparent; border: 1px solid var(--line); border-radius: 6px; white-space: nowrap; }
  .softn-dev-button:hover:not(:disabled) { background: var(--ink-3); border-color: var(--dimmer); }
  .softn-dev-button:disabled { color: var(--dimmer); cursor: default; }
  .softn-dev-fix { float: right; margin: 0 0 0.25rem 0.75rem; }
  .softn-dev-body { flex: 1; min-height: 0; overflow: auto; overscroll-behavior: contain; }
  .softn-dev-body p { margin: 0; padding: 0.75rem; color: var(--dim); max-width: 70ch; }
  .softn-dev table { border-collapse: collapse; width: 100%; font-variant-numeric: tabular-nums; }
  .softn-dev th { position: sticky; top: 0; background: var(--ink-2); color: var(--dim); font-weight: 500; text-align: left; box-shadow: 0 1px 0 var(--line-soft); z-index: 1; }
  .softn-dev th, .softn-dev td { padding: 0.35rem 0.6rem; vertical-align: top; }
  .softn-dev td { border-bottom: 1px solid var(--line-soft); }
  .softn-dev-number { text-align: right !important; white-space: nowrap; }
  .softn-dev code, .softn-dev-mono { font-family: var(--mono); font-size: 0.75rem; overflow-wrap: anywhere; }
  .softn-dev-row { padding: 0; background: none; border: 0; text-align: left; display: flex; gap: 0.5rem; }
  .softn-dev-row::before { content: '▸'; color: var(--dimmer); }
  .softn-dev-row[aria-expanded="true"]::before { content: '▾'; }
  .softn-dev-bad { color: var(--danger); }
  .softn-dev-warn { color: var(--warn); }
  .softn-dev-dim { color: var(--dim); }
  .softn-dev-times { display: flex; height: 0.5rem; margin-top: 0.4rem; min-width: 6rem; border-radius: 2px; overflow: hidden; }
  .softn-dev-times i { display: block; height: 100%; }
  .softn-dev-program { background: var(--coral); }
  .softn-dev-sql { background: var(--mint); }
  .softn-dev-storage { background: var(--dimmer); }
  .softn-dev-key { display: inline-flex; align-items: center; gap: 0.35rem; }
  .softn-dev-key i { width: 0.6rem; height: 0.6rem; border-radius: 2px; }
  .softn-dev-list { margin: 0; padding: 0; list-style: none; }
  .softn-dev-list li { padding: 0.3rem 0.75rem; border-bottom: 1px solid var(--line-soft); white-space: pre-wrap; overflow-wrap: anywhere; }
  .softn-dev-form { display: flex; flex-direction: column; gap: 0.5rem; padding: 0.75rem; max-width: 60rem; }
  .softn-dev-form textarea { width: 100%; box-sizing: border-box; min-height: 4.5rem; resize: vertical; padding: 0.5rem; font-family: var(--mono); font-size: 0.8125rem; color: var(--paper); background: var(--ink); border: 1px solid var(--line); border-radius: 6px; }
  .softn-dev-form div { display: flex; flex-wrap: wrap; gap: 0.5rem; align-items: center; }
  .softn-dev-facts { display: grid; grid-template-columns: minmax(9rem, max-content) 1fr; gap: 0.4rem 1.25rem; margin: 0; padding: 0.75rem; }
  .softn-dev-facts dt { color: var(--dim); }
  .softn-dev-facts dd { margin: 0; overflow-wrap: anywhere; }
  .softn-dev h3 { margin: 0; padding: 0.75rem 0.75rem 0; font: inherit; font-weight: 600; }
  .softn-dev label { display: flex; gap: 0.5rem; align-items: baseline; }
  @media (max-width: 640px) {
    .softn-dev-wide { display: none; }
    .softn-dev-facts { grid-template-columns: 1fr; gap: 0.1rem; }
    .softn-dev-facts dd { margin-bottom: 0.5rem; }
  }
  @media (pointer: coarse) { .softn-dev-button, .softn-dev-bar [role="tab"], .softn-dev-row { min-height: 44px; } }
`;

export interface DeveloperPanelProps {
  /** The app's name, for the report. */
  name: string;
  /** Null until it has started, and for an app that has nothing here to be seen. */
  app: ContainerDiagnostics | null;
  /** What it printed. A host that shows that itself gives none, and there is no tab for it. */
  log?: AppLog;
  onClose?: () => void;
  /** Asks for a fix of a request that went wrong. A host that cannot change the app gives none. */
  onFix?: (request: RequestTrace) => void;
  /** Drawn in a pane of the host's own, and not as one over the lower part of the page. */
  inside?: boolean;
}

const NOTHING: readonly RequestTrace[] = [];
const NOT_THERE = 'There is nothing to look at yet. An app’s backend starts with the first request to it, and an app without one keeps no database here.';
const NO_ENTRIES: readonly LogEntry[] = [];
const EMPTY_LOG = { subscribe: () => () => {}, entries: () => NO_ENTRIES };
type TabName = 'requests' | 'databases' | 'console' | 'app';

export default function DeveloperPanel({ name, app, log, onClose, onFix, inside }: DeveloperPanelProps): React.ReactElement {
  const id = useId();
  const [tab, setTab] = useState<TabName>('requests');
  const [saving, setSaving] = useState(false);
  const [paused, setPaused] = useState(false);
  const requests = useRequests(app, paused);
  const entries = useSyncExternalStore((log ?? EMPTY_LOG).subscribe, (log ?? EMPTY_LOG).entries);
  const tabs: Array<[TabName, string]> = [['requests', 'Requests'], ['databases', 'Databases'], ...(log ? [['console', 'Console'] as [TabName, string]] : []), ['app', 'App']];
  const move = (event: React.KeyboardEvent) => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const [next] = tabs[(tabs.findIndex(([one]) => one === tab) + step + tabs.length) % tabs.length];
    setTab(next);
    document.getElementById(`${id}-${next}`)?.focus();
  };
  return (
    // The app is not told of what is pressed in here (`data-softn-host`).
    <section className={inside ? 'softn-dev softn-dev--inside' : 'softn-dev'} aria-label="Developer tools" data-softn-host="">
      <style>{styles}</style>
      <div className="softn-dev-bar">
        <div role="tablist" aria-label="Developer tools" onKeyDown={move}>
          {tabs.map(([one, label]) => (
            <button key={one} id={`${id}-${one}`} type="button" role="tab" aria-selected={tab === one} aria-controls={`${id}-pane`} tabIndex={tab === one ? 0 : -1} onClick={() => setTab(one)}>
              {label}
            </button>
          ))}
        </div>
        <div className="softn-dev-actions">
          {tab === 'requests' && app?.local && (
            <button type="button" className="softn-dev-button" aria-pressed={paused} onClick={() => setPaused(!paused)}>{paused ? 'Record' : 'Hold still'}</button>
          )}
          {tab === 'console' && entries.length > 0 && <button type="button" className="softn-dev-button" onClick={() => log?.clear()}>Clear</button>}
          <button type="button" className="softn-dev-button" aria-expanded={saving} onClick={() => setSaving(!saving)}>Save a report</button>
          {onClose && <button type="button" className="softn-dev-button" onClick={onClose}>Close</button>}
        </div>
      </div>
      {saving && <ReportForm name={name} app={app} log={log} done={() => setSaving(false)} />}
      <div className="softn-dev-body" id={`${id}-pane`} role="tabpanel" aria-labelledby={`${id}-${tab}`} tabIndex={0} hidden={saving}>
        {tab === 'requests' && <Requests app={app} requests={requests} onFix={onFix} />}
        {tab === 'databases' && <Databases app={app} requests={requests} />}
        {tab === 'console' && (entries.length === 0 ? <p>The app has printed nothing yet.</p> : (
          <ol className="softn-dev-list softn-dev-mono">
            {entries.map(({ id: key, level, text, count }) => (
              <li key={key} className={level === 'error' ? 'softn-dev-bad' : level === 'warn' ? 'softn-dev-warn' : undefined}>
                {level !== 'log' && <strong>{level === 'error' ? 'Error: ' : 'Warning: '}</strong>}{text}{count > 1 && <span className="softn-dev-dim"> ({count} times)</span>}
              </li>
            ))}
          </ol>
        ))}
        {tab === 'app' && <AppFacts app={app} />}
      </div>
    </section>
  );
}

/** The app's requests while the panel is open, drawn at most once a frame. */
function useRequests(app: ContainerDiagnostics | null, paused: boolean): readonly RequestTrace[] {
  const [shown, setShown] = useState(NOTHING);
  const held = useRef(paused);
  held.current = paused;
  const show = useCallback(() => { if (app && !held.current) setShown(app.requests()); }, [app]);
  useEffect(() => {
    setShown(NOTHING);
    if (!app) return;
    let frame = 0;
    const stop = app.record(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(show);
    });
    return () => {
      cancelAnimationFrame(frame);
      stop();
    };
  }, [app, show]);
  useEffect(show, [paused, show]);
  return shown;
}

const ms = (value: number | undefined): string => (value === undefined ? '' : `${value < 10 ? value.toFixed(1) : Math.round(value)} ms`);
const SAVE_WORDS: Record<SaveTrace['state'], string> = {
  waiting: 'Not saved yet',
  'not-kept': 'Not kept in a preview',
  saving: 'Saving',
  saved: 'Saved',
  'unsaved-changes': 'Not saved',
  'storage-limit-reached': 'Not saved: no room',
};
const failedToSave = (state: SaveTrace['state']): boolean => state === 'unsaved-changes' || state === 'storage-limit-reached';

function Requests({ app, requests, onFix }: { app: ContainerDiagnostics | null; requests: readonly RequestTrace[]; onFix?: (request: RequestTrace) => void }): React.ReactElement {
  const [open, setOpen] = useState<number>();
  if (!app) return <p>{NOT_THERE}</p>;
  if (!app.local) return <p>This app has no backend in this browser, so it has no requests to show. Requests it makes to other sites are not recorded.</p>;
  if (requests.length === 0) return <p>Recording. Use the app, and each request to its backend is listed here. Requests to other sites are not recorded.</p>;
  const longest = Math.max(...requests.map((one) => (one.engineMs ?? one.ms ?? 0) + Math.max(0, ...one.saves.map((save) => save.ms ?? 0))), 1);
  return (
    <table>
      <thead>
        <tr>
          <th scope="col">Request</th><th scope="col">Answer</th>
          <th scope="col" className="softn-dev-number"><span className="softn-dev-key"><i className="softn-dev-program" />Program</span></th>
          <th scope="col" className="softn-dev-number"><span className="softn-dev-key"><i className="softn-dev-sql" />SQL</span></th>
          <th scope="col"><span className="softn-dev-key"><i className="softn-dev-storage" />Saved</span></th>
          <th scope="col" className="softn-dev-wide">Time</th>
        </tr>
      </thead>
      <tbody>
        {[...requests].reverse().map((one) => {
          const { id, method, path, query, status, failed, engineMs, sqlMs = 0, statements = [], more = 0, saves } = one;
          const program = engineMs === undefined ? undefined : Math.max(0, engineMs - sqlMs);
          const storage = Math.max(0, ...saves.map((save) => save.ms ?? 0));
          return (
            <React.Fragment key={id}>
              <tr>
                <td>
                  <button type="button" className="softn-dev-row" aria-expanded={open === id} onClick={() => setOpen(open === id ? undefined : id)}>
                    <code>{method} {path}{query.length > 0 && `?${query.join('&')}`}</code>
                  </button>
                </td>
                <td className={failed || (status ?? 0) >= 400 ? 'softn-dev-bad' : undefined}>{failed ? 'None' : status ?? 'Running'}</td>
                <td className="softn-dev-number">{ms(program)}</td>
                <td className="softn-dev-number">{statements.length > 0 && ms(sqlMs)}</td>
                <td>
                  {engineMs === undefined ? '' : saves.length === 0 ? <span className="softn-dev-dim">Nothing to save</span> : saves.map((save) => (
                    <div key={save.dbKey} className={failedToSave(save.state) ? 'softn-dev-bad' : undefined}>
                      {SAVE_WORDS[save.state]}{save.code && ` (${save.code})`}{save.state === 'saved' && ` after ${ms(save.ms)}`}{saves.length > 1 && ` (${save.dbKey})`}
                    </div>
                  ))}
                </td>
                <td className="softn-dev-wide" aria-hidden="true">
                  <div className="softn-dev-times">
                    <i className="softn-dev-program" style={{ width: `${((program ?? 0) / longest) * 100}%` }} />
                    <i className="softn-dev-sql" style={{ width: `${(sqlMs / longest) * 100}%` }} />
                    <i className="softn-dev-storage" style={{ width: `${(storage / longest) * 100}%` }} />
                  </div>
                </td>
              </tr>
              {open === id && (
                <tr>
                  <td colSpan={6}>
                    {onFix && (failed || (status ?? 0) >= 400) && <button type="button" className="softn-dev-button softn-dev-fix" onClick={() => onFix(one)}>Propose a fix</button>}
                    {statements.length === 0 ? <span className="softn-dev-dim">It ran no SQL.</span> : (
                      <ol className="softn-dev-list">
                        {statements.map((statement, index) => (
                          <li key={index} className={statement.error === undefined ? undefined : 'softn-dev-bad'}>
                            <code>{statement.text}</code>{' '}
                            <span className="softn-dev-dim">{ms(statement.ms)}{statement.rows !== undefined && `, ${statement.rows} ${statement.rows === 1 ? 'row' : 'rows'}`}</span>
                            {statement.error !== undefined && ` It failed (SQLite error ${statement.error}).`}
                          </li>
                        ))}
                        {more > 0 && <li className="softn-dev-dim">And {more} more.</li>}
                      </ol>
                    )}
                    {saves.map((save) => save.byteLength !== undefined && (
                      <div key={save.dbKey} className="softn-dev-dim">{save.dbKey}: an image of {sizeOf(save.byteLength)} was given to the browser’s storage.</div>
                    ))}
                  </td>
                </tr>
              )}
            </React.Fragment>
          );
        })}
      </tbody>
    </table>
  );
}

const textOf = (value: SqlValue): string => (value === null ? 'NULL' : typeof value === 'object' ? (value.type === 'blob' ? `${value.hex.length / 2} bytes` : value.value) : String(value));

function Databases({ app, requests }: { app: ContainerDiagnostics | null; requests: readonly RequestTrace[] }): React.ReactElement {
  // Drawn again as the requests go on: their saves are what changes here.
  const all = useMemo(() => app?.databases() ?? {}, [app, requests]); // eslint-disable-line react-hooks/exhaustive-deps
  const names = Object.keys(all);
  const [chosen, setChosen] = useState<string>();
  const dbKey = chosen !== undefined && chosen in all ? chosen : names[0];
  const [schema, setSchema] = useState<SqlSchemaMetadata>();
  const [sql, setSql] = useState('');
  const [answer, setAnswer] = useState<{ plan?: string[]; columns?: string[]; rows?: SqlValue[][]; cut?: boolean; error?: string }>();
  const asked = useRef(0);
  useEffect(() => {
    setSchema(undefined);
    setAnswer(undefined);
    let gone = false;
    if (app && dbKey !== undefined) app.schema(dbKey).then((is) => { if (!gone) setSchema(is); }, (error: unknown) => { if (!gone) setAnswer({ error: String((error as Error).message ?? error) }); });
    return () => { gone = true; };
  }, [app, dbKey]);
  if (!app?.local || dbKey === undefined) return <p>{app?.local ? 'The app has used no database yet.' : 'This app has no database in this browser.'}</p>;
  const ask = async (work: () => Promise<NonNullable<typeof answer>>) => {
    const mine = ++asked.current;
    const said = await work().catch((error: unknown) => ({ error: error instanceof Error ? error.message : String(error) }));
    if (mine === asked.current) setAnswer(said);
  };
  return (
    <>
      <table>
        <thead><tr><th scope="col">Database</th><th scope="col">State</th><th scope="col" className="softn-dev-number">Size</th><th scope="col" className="softn-dev-number">Saved</th></tr></thead>
        <tbody>
          {names.map((one) => (
            <tr key={one}>
              <td><button type="button" className="softn-dev-row" aria-expanded={one === dbKey} onClick={() => setChosen(one)}><code>{one}</code></button></td>
              <td className={failedToSave(all[one].state) ? 'softn-dev-bad' : undefined}>{SAVE_WORDS[all[one].state]}</td>
              <td className="softn-dev-number">{all[one].byteLength === undefined ? '' : sizeOf(all[one].byteLength!)}</td>
              <td className="softn-dev-number">{all[one].revision === undefined ? '' : all[one].revision === 1 ? 'once' : `${all[one].revision} times`}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {schema && (
        <table>
          <thead><tr><th scope="col">Table</th><th scope="col">Columns</th><th scope="col">Indexes</th></tr></thead>
          <tbody>
            {schema.tables.map((table) => (
              <tr key={table.name}>
                <td><code>{table.name}</code></td>
                <td><code>{table.columns.map(({ name: column, type }) => `${column} ${type}`.trim()).join(', ')}</code></td>
                <td><code>{schema.indexes.filter((index) => index.table === table.name).map((index) => `${index.name} (${index.columns.join(', ')})`).join(', ')}</code></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <form className="softn-dev-form" onSubmit={(event) => { event.preventDefault(); void ask(() => app.read(dbKey, sql)); }}>
        <label htmlFor="softn-dev-sql">Read from {dbKey}. A statement that would change it is refused.</label>
        <textarea id="softn-dev-sql" value={sql} spellCheck={false} placeholder="SELECT * FROM …" onChange={(event) => setSql(event.target.value)} />
        <div>
          <button type="submit" className="softn-dev-button" disabled={!sql.trim()}>Read</button>
          <button type="button" className="softn-dev-button" disabled={!sql.trim()} onClick={() => { void ask(async () => ({ plan: await app.plan(dbKey, sql) })); }}>Show its plan</button>
        </div>
      </form>
      <div role="status">
        {answer?.error && <p className="softn-dev-bad">{answer.error}</p>}
        {answer?.plan && <ol className="softn-dev-list">{answer.plan.map((step, index) => <li key={index}><code>{step}</code></li>)}</ol>}
        {answer?.rows && (answer.rows.length === 0 ? <p>No rows.</p> : (
          <>
            <table>
              <thead><tr>{answer.columns!.map((column, index) => <th scope="col" key={index}>{column}</th>)}</tr></thead>
              <tbody>{answer.rows.map((row, index) => <tr key={index}>{row.map((value, at) => <td key={at}>{textOf(value)}</td>)}</tr>)}</tbody>
            </table>
            {answer.cut && <p>These are the first {answer.rows.length} rows.</p>}
          </>
        ))}
      </div>
    </>
  );
}

const UNKNOWN = 'Not known here';

function AppFacts({ app }: { app: ContainerDiagnostics | null }): React.ReactElement {
  const [memory, setMemory] = useState<string>();
  const [storage, setStorage] = useState<string>();
  const [folder, setFolder] = useState('');
  useEffect(() => {
    let gone = false;
    const estimate = navigator.storage?.estimate?.();
    if (!estimate) setStorage('Not measured: this browser does not say');
    else estimate.then(({ usage = 0, quota = 0 }) => { if (!gone) setStorage(`${sizeOf(usage)} of ${sizeOf(quota)}, for this whole site`); }, () => { if (!gone) setStorage('Not measured: this browser does not say'); });
    return () => { gone = true; };
  }, []);
  if (!app) return <p>{NOT_THERE}</p>;
  const { versions } = app;
  const permissions = app.permissions();
  const files = app.files(folder);
  const measure = (performance as { measureUserAgentSpecificMemory?: () => Promise<{ bytes: number }> }).measureUserAgentSpecificMemory;
  return (
    <>
      <dl className="softn-dev-facts">
        <dt>SoftN</dt><dd>{versions.softn ?? UNKNOWN}</dd>
        <dt>ZIPP, which runs its code</dt><dd>{versions.zipp ?? UNKNOWN}</dd>
        <dt>XDB, which runs its SQL</dt><dd>{versions.xdb ?? UNKNOWN}</dd>
        <dt>Backend</dt><dd>{versions.backend ?? 'None'}{versions.backend && !app.local && ', on a server'}</dd>
        <dt>Allowed</dt><dd>{!permissions ? UNKNOWN : permissions.asked.length === 0 ? 'It asks for nothing' : permissions.asked.map((one) => `${one}${permissions.allowed.includes(one) ? '' : ' (not allowed)'}`).join(', ')}</dd>
        <dt>Storage in use</dt><dd>{storage ?? 'Asking…'}</dd>
        <dt>Memory</dt>
        <dd>
          {memory ?? (typeof measure !== 'function' || !window.crossOriginIsolated ? 'Not measured: this browser does not let this page ask' : (
            <button type="button" className="softn-dev-button" onClick={() => {
              setMemory('Measuring. It can take a minute.');
              measure.call(performance).then(({ bytes }) => setMemory(`${sizeOf(bytes)}, for this page and every app open in it`), () => setMemory('Not measured: the browser would not'));
            }}>Measure</button>
          ))}
        </dd>
      </dl>
      {files && (
        <>
          <h3>Files {folder && <code>/{folder}</code>}</h3>
          <Files entries={files} up={folder ? () => setFolder(folder.split('/').slice(0, -1).join('/')) : undefined} open={setFolder} />
        </>
      )}
    </>
  );
}

const MAX_FILES = 300;

function Files({ entries, up, open }: { entries: VirtualDirEntry[]; up?: () => void; open: (folder: string) => void }): React.ReactElement {
  return (
    <ul className="softn-dev-list">
      {up && <li><button type="button" className="softn-dev-button" onClick={up}>Up</button></li>}
      {entries.slice(0, MAX_FILES).map(({ name, path, kind }) => (
        <li key={path}>{kind === 'dir' ? <button type="button" className="softn-dev-row" aria-expanded={false} onClick={() => open(path)}><code>{name}/</code></button> : <code>{name}</code>}</li>
      ))}
      {entries.length > MAX_FILES && <li className="softn-dev-dim">And {entries.length - MAX_FILES} more.</li>}
    </ul>
  );
}

/** Chosen part by part: what is not ticked is not in the file. */
function ReportForm({ name, app, log, done }: { name: string; app: ContainerDiagnostics | null; log?: AppLog; done: () => void }): React.ReactElement {
  const [parts, setParts] = useState<readonly ReportPart[]>(['versions']);
  const [problem, setProblem] = useState('');
  const save = async () => {
    try {
      const report = await developerReport(name, parts, { app, log: log?.entries() ?? [] });
      const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }));
      const link = document.createElement('a');
      link.href = url;
      link.download = 'softn-report.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      done();
    } catch (error) {
      setProblem(`The report could not be made: ${error instanceof Error ? error.message : String(error)}`);
    }
  };
  return (
    <form className="softn-dev-form softn-dev-body" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <span>What goes into the report. Mail addresses, keys and long numbers are taken out of it, and it is saved on this device only.</span>
      {(Object.entries(REPORT_PARTS) as Array<[ReportPart, string]>).filter(([part]) => part !== 'console' || log).map(([part, label]) => (
        <label key={part}>
          <input type="checkbox" checked={parts.includes(part)} onChange={(event) => setParts(event.target.checked ? [...parts, part] : parts.filter((one) => one !== part))} />
          {label}
        </label>
      ))}
      {problem && <span role="alert" className="softn-dev-bad">{problem}</span>}
      <div>
        <button type="submit" className="softn-dev-button" disabled={parts.length === 0}>Save the report</button>
        <button type="button" className="softn-dev-button" onClick={done}>Cancel</button>
      </div>
    </form>
  );
}
