/**
 * The words and the first steps of an app's data, one set for Agent's Data tab and Builder's
 * Data view: which kinds there are, how to change between them, and where to begin when the app
 * keeps nothing yet.
 *
 * The file formats behind them (.xdb, SQLite, FormLogic's migrations) are not named here. They
 * are what the guide each kind links to is about.
 */

import { useCallback, useState } from 'react';
import './sqliteAdmin.css';

/** Kept on the device it runs on; an SQL database the app's own API uses; tables on a FormLogic site. */
export type DataMode = 'lists' | 'database' | 'formlogic';

const MODE_NAMES: Record<DataMode, string> = { lists: 'Lists', database: 'Database', formlogic: 'FormLogic' };

/** Where the guide says how an app reads and writes each kind, under the docs' own address. */
const GUIDES: Record<DataMode, string> = {
  lists: 'xdb-data/',
  database: 'web-containers/#section-full-stack-sandbox',
  formlogic: 'formlogic/#section-server',
};

/** What the first list or table is filled in with: something to change, where an empty form is something to think up. */
export const FIRST_TABLE = {
  name: 'tasks',
  fields: [
    { name: 'title', type: 'string', required: true },
    { name: 'status', type: 'string', required: false },
    { name: 'done', type: 'boolean', required: false },
  ],
} as const;

const askedFor = new Map<string, DataMode>();

/**
 * The kind a person last chose to look at in this project, for as long as the page is open, or
 * null before they have. What is shown until then follows what the project holds, so data the AI
 * adds comes into view; after it, nothing but another choice changes the view.
 */
export function useAskedDataMode(projectId: string): [DataMode | null, (mode: DataMode) => void] {
  const [, redraw] = useState(0);
  const ask = useCallback((mode: DataMode) => {
    askedFor.set(projectId, mode);
    redraw((n) => n + 1);
  }, [projectId]);
  return [askedFor.get(projectId) ?? null, ask];
}

export function DataModeSwitch({ mode, counts, formLogic, onChange }: {
  mode: DataMode;
  /** How many there are of each kind; one with none has no number. */
  counts?: Partial<Record<DataMode, number>>;
  /** Whether FormLogic is a kind here: the project uses it, the editor is inside it, or it was asked for. */
  formLogic: boolean;
  onChange: (mode: DataMode) => void;
}) {
  const modes: DataMode[] = formLogic ? ['lists', 'database', 'formlogic'] : ['lists', 'database'];
  return (
    <div className="sn-sql-seg" role="group" aria-label="Kind of data">
      {modes.map((one) => (
        <button key={one} type="button" aria-pressed={mode === one} onClick={() => onChange(one)}>
          {MODE_NAMES[one]}{counts?.[one] ? ` (${counts[one]})` : ''}
        </button>
      ))}
    </div>
  );
}

export function DataGuideLink({ mode, docs = '/docs/' }: { mode: DataMode; docs?: string }) {
  return (
    <a className="sn-data-guide" href={`${docs.replace(/\/*$/, '/')}${GUIDES[mode]}`} target="_blank" rel="noopener noreferrer">
      How do I use this in code?
    </a>
  );
}

/** What an app that keeps nothing yet shows in place of an empty table. */
export function DataStart({ onList, onDatabase, onFormLogic, inFormLogic = false, busy = false, disabled = false, note, error, docs }: {
  onList: () => void;
  onDatabase: () => void;
  onFormLogic: () => void;
  /** The editor is open inside FormLogic, where its tables are as near as the other two. */
  inFormLogic?: boolean;
  /** The database is being made: its engine loads the first time. */
  busy?: boolean;
  disabled?: boolean;
  /** Why the buttons are off. */
  note?: string;
  error?: string | null;
  docs?: string;
}) {
  const off = disabled || busy;
  return (
    <section className="sn-data-start" aria-label="Add data">
      <div>
        <h2>This app keeps no data yet</h2>
        <p>Add a table to save things like tasks, orders or scores.</p>
        <div className="sn-data-choices">
          <div>
            <h3>A simple list</h3>
            <p>Saved on each person’s device. Best for most apps.</p>
            <button type="button" className="sn-sql-btn sn-sql-btn-primary sn-sql-btn-lg" disabled={off} onClick={onList}>Add a list</button>
          </div>
          <div>
            <h3>A database</h3>
            <p>SQL tables an API can use, with PHP, JavaScript or TypeScript.</p>
            <button type="button" className="sn-sql-btn sn-sql-btn-lg" disabled={off} onClick={onDatabase}>{busy ? 'Adding…' : 'Add a database'}</button>
          </div>
          {inFormLogic && (
            <div>
              <h3>FormLogic tables</h3>
              <p>Kept on the FormLogic site and shared by the people who use the app there.</p>
              <button type="button" className="sn-sql-btn sn-sql-btn-lg" disabled={off} onClick={onFormLogic}>Add a FormLogic table</button>
            </div>
          )}
        </div>
        {error && <p className="sn-data-error" role="alert">{error}</p>}
        {note && <p role="status">{note}</p>}
        <p className="sn-data-more">
          {!inFormLogic && (
            <span>Using FormLogic? <button type="button" className="sn-data-link" disabled={off} onClick={onFormLogic}>Add FormLogic tables</button></span>
          )}
          <DataGuideLink mode="lists" docs={docs} />
        </p>
      </div>
    </section>
  );
}
