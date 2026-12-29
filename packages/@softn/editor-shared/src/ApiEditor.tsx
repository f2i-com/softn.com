import { useEffect, useId, useRef, useState } from 'react';
import { API_FIELD_TYPES, planApi, readApiDesign, type ApiDesign, type ApiField, type ApiPlan, type ApiTable } from './apiDesign';
import { tryApi, type ApiTrial } from './apiTrial';
import { isRecord, parseManifest } from './formlogicBackend';
import { useModalFocus } from './useModalFocus';
import './backendEditor.css';
import './apiEditor.css';

export interface ApiEditorProps {
  readFiles(): Record<string, string>;
  readBinaryFiles?(): Record<string, Uint8Array>;
  /** All at once, or an error and nothing. */
  applyFiles(changes: Record<string, string>, removed: string[]): void;
  onClose(): void;
}

const FIRST: ApiTable[] = [
  { name: 'customers', fields: [{ name: 'name', type: 'TEXT', required: true }, { name: 'email', type: 'TEXT', required: true, unique: true }] },
  { name: 'invoices', fields: [{ name: 'number', type: 'TEXT', required: true, unique: true }, { name: 'total', type: 'REAL', required: true }], belongsTo: { table: 'customers', field: 'customer_id' } },
];

function open(files: Record<string, string>): { design: ApiDesign; made: ApiDesign | null } {
  const made = readApiDesign(files);
  if (made) return { design: made, made };
  const { databases } = parseManifest(files['manifest.json']);
  const first: unknown = Array.isArray(databases) ? databases[0] : undefined;
  return { design: { version: 1, database: isRecord(first) && typeof first.name === 'string' ? first.name : 'app', tables: FIRST }, made: null };
}
const said = (error: unknown): string => (error instanceof Error ? error.message : String(error));

/** Tables, the links between them, and the API over them: designed, looked at, and tried on a copy before they are in the app. */
export default function ApiEditor({ readFiles, readBinaryFiles, applyFiles, onClose }: ApiEditorProps) {
  const id = useId();
  const ref = useModalFocus(true, onClose, 'h2');
  const [opened] = useState(() => {
    try {
      const files = readFiles();
      return { files, ...open(files), error: '' };
    } catch (error) { return { error: said(error) }; }
  });
  const { files, made } = opened as Partial<{ files: Record<string, string>; made: ApiDesign | null }>;
  const [design, setDesign] = useState<ApiDesign | undefined>('design' in opened ? opened.design : undefined);
  const [error, setError] = useState(opened.error);
  const [replaceEdited, setReplaceEdited] = useState(false);
  const [looked, setLooked] = useState<{ plan: ApiPlan; trial?: ApiTrial; failed?: string } | null>(null);
  const work = useRef<AbortController | null>(null);
  useEffect(() => () => work.current?.abort(), []);

  const change = (tables: ApiTable[]) => { setError(''); setDesign({ ...design!, tables }); };
  /** With the tables that belong to it. */
  const renameTable = (index: number, name: string) => change(design!.tables.map((table, i) => (i === index ? { ...table, name }
    : table.belongsTo?.table === design!.tables[index].name ? { ...table, belongsTo: { ...table.belongsTo, table: name } } : table)));
  const changeTable = (index: number, part: Partial<ApiTable>) => change(design!.tables.map((table, i) => (i === index ? { ...table, ...part } : table)));
  const changeField = (index: number, at: number, part: Partial<ApiField>) => changeTable(index, { fields: design!.tables[index].fields.map((field, i) => (i === at ? { ...field, ...part } : field)) });
  /** What is in the app by now stays as it is: people have it in their databases. */
  const oldTable = (name: string) => made?.tables.find((table) => table.name === name);

  async function look() {
    try {
      const plan = planApi(files!, design!, { replaceEdited });
      if (Object.keys(plan.changes).length + plan.drops.length === 0) throw new Error('Nothing is changed yet.');
      setError('');
      setLooked({ plan });
      const mine = new AbortController();
      work.current = mine;
      const trial = await tryApi({ textFiles: files!, binaryFiles: readBinaryFiles?.() }, plan, mine.signal).catch((problem: unknown) => said(problem));
      if (!mine.signal.aborted) setLooked(typeof trial === 'string' ? { plan, failed: trial } : { plan, trial });
    } catch (problem) { setError(said(problem)); }
  }
  function back() {
    work.current?.abort();
    setLooked(null);
    setError('');
  }
  function apply() {
    try {
      const now = readFiles();
      if (Object.keys({ ...now, ...files }).some((path) => now[path] !== files![path])) throw new Error('The project changed while this was open. Close it and open it again.');
      applyFiles(looked!.plan.changes, looked!.plan.drops);
      onClose();
    } catch (problem) { setError(said(problem)); }
  }
  const trial = looked?.trial;
  const bad = looked?.failed ?? (trial?.reversible === false ? 'The migration cannot be taken back as it is written.' : trial?.tests.find(({ ok }) => !ok));

  return <div className="sn-backdrop"><div className="sn-backend sn-api-editor sn-api-design" role="dialog" aria-modal="true" aria-labelledby={id} ref={ref}>
    <header><h2 id={id} tabIndex={-1}>{looked ? 'What would change' : 'App tables and API'}</h2><button type="button" onClick={onClose} aria-label="Close">×</button></header>
    <div className="sn-api-body">
      {!looked && design && <>
        <p>Each table is kept in the app’s own database, and the app’s pages read and change it at <code>/api/</code> and its name.</p>
        {design.tables.map((table, index) => {
          const old = oldTable(table.name);
          const earlier = design.tables.slice(0, index);
          const label = table.name || `table ${index + 1}`;
          return <fieldset key={index} className="sn-api-table">
            <legend>{label}</legend>
            <div className="sn-back-row">
              <label>Table name<input value={table.name} disabled={Boolean(old)} autoCapitalize="none" spellCheck={false} onChange={(e) => renameTable(index, e.target.value)} /></label>
              <button type="button" onClick={() => change(design.tables.filter((_, i) => i !== index))} aria-label={`Remove ${label}`}>Remove table</button>
            </div>
            {table.fields.map((field, at) => {
              const there = Boolean(old?.fields.some(({ name }) => name === field.name));
              return <div key={at} className="sn-api-field">
                <input aria-label={`Field ${at + 1} of ${label}`} value={field.name} disabled={there} autoCapitalize="none" spellCheck={false} placeholder="name" onChange={(e) => changeField(index, at, { name: e.target.value })} />
                <select aria-label={`Type of ${field.name || `field ${at + 1}`}`} value={field.type} disabled={there} onChange={(e) => changeField(index, at, { type: e.target.value as ApiField['type'] })}>
                  {Object.entries(API_FIELD_TYPES).map(([type, name]) => <option key={type} value={type}>{name}</option>)}
                </select>
                <label><input type="checkbox" checked={Boolean(field.required)} disabled={there} onChange={(e) => changeField(index, at, { required: e.target.checked || undefined })} />Required</label>
                <label><input type="checkbox" checked={Boolean(field.unique)} disabled={there} onChange={(e) => changeField(index, at, { unique: e.target.checked || undefined })} />No two the same</label>
                <button type="button" disabled={there} aria-label={`Remove ${field.name || `field ${at + 1}`}`} onClick={() => changeTable(index, { fields: table.fields.filter((_, i) => i !== at) })}>×</button>
              </div>;
            })}
            <div className="sn-back-row">
              <button type="button" onClick={() => changeTable(index, { fields: [...table.fields, { name: '', type: 'TEXT' }] })}>Add a field</button>
              {earlier.length > 0 && <label className="sn-api-link">Each belongs to one of
                <select value={table.belongsTo?.table ?? ''} disabled={Boolean(old?.belongsTo)} onChange={(e) => changeTable(index, { belongsTo: e.target.value ? { table: e.target.value, field: `${e.target.value.replace(/s$/, '')}_id` } : undefined })}>
                  <option value="">No table</option>
                  {earlier.map(({ name }) => <option key={name} value={name}>{name}</option>)}
                </select></label>}
            </div>
          </fieldset>;
        })}
        <button type="button" onClick={() => change([...design.tables, { name: '', fields: [{ name: 'name', type: 'TEXT', required: true }] }])}>Add a table</button>
        {/<softn-api>/.test(error) && <label className="sn-api-again"><input type="checkbox" checked={replaceEdited} onChange={(e) => setReplaceEdited(e.target.checked)} />Write that section anew, without what was written in it</label>}
      </>}
      {looked && <>
        {looked.plan.removes.length > 0 && <p role="alert">{looked.plan.removes.join(' and ')} {looked.plan.removes.length === 1 ? 'goes' : 'go'} with every row people have in {looked.plan.removes.length === 1 ? 'it' : 'them'}. Taking the migration back makes {looked.plan.removes.length === 1 ? 'it' : 'them'} again, empty.</p>}
        <h3>Tried on a copy</h3>
        <div role="status">
          {bad ? <p className="sn-api-bad">{typeof bad === 'string' ? bad : `${bad.name}: ${bad.why}`}</p>
            : !trial ? <p>Trying it…</p>
              : <ul className="sn-api-results">
                {trial.reversible && <li>The migration was run, taken back and run again, and one that breaks half-way leaves the database as it was.</li>}
                {trial.tests.map(({ name, statuses }) => <li key={name}>{name}: {statuses.length} requests answered as they should.</li>)}
              </ul>}
        </div>
        <h3>Files</h3>
        <ul className="sn-api-results">
          {Object.keys(looked.plan.changes).map((path) => <li key={path}><code>{path}</code> {files![path] === undefined ? 'is new' : path === looked.plan.entry ? (files![path].includes('// <softn-api>') ? 'changes between its <softn-api> lines only' : 'gets a <softn-api> section at its end, and your own lines stay') : 'changes'}</li>)}
          {looked.plan.drops.map((path) => <li key={path}><code>{path}</code> goes</li>)}
        </ul>
        {looked.plan.migration && <>
          <h3>The migration</h3>
          <pre tabIndex={0} aria-label="The migration">{looked.plan.migration.up}</pre>
          <h3>The way back</h3>
          <p>The app does not run this by itself. To go back, make it the next migration.</p>
          <pre tabIndex={0} aria-label="The way back">{looked.plan.migration.down}</pre>
        </>}
      </>}
    </div>
    {error && <p role="alert">{error}</p>}
    <footer>
      <button type="button" onClick={looked ? back : onClose}>{looked ? 'Back' : 'Cancel'}</button>
      {looked ? <button type="button" className="sn-primary" disabled={!trial || Boolean(bad)} onClick={apply}>Put it in the app</button>
        : design && <button type="button" className="sn-primary" onClick={() => { void look(); }}>See what would change</button>}
    </footer>
  </div></div>;
}
