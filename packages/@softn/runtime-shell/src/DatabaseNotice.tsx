/**
 * Says so when an app's own databases are not kept, over the app and outside of it.
 *
 * An app that saves in a SQLite database (`manifest.databases`) hears of a save that failed only
 * when it asks. The person did not: they went on, and closed the tab. Here a save that takes long
 * is said quietly, and one that failed stays on the screen until it is mended, with what can be
 * done about it and which data each of those is about: what is open, or what was saved last.
 * The app goes on working under it.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { ContainerDiagnostics, DatabaseVersion, DatabaseVersions, SqlitePersistenceStatus } from '@softn/container';

/** What the notice may do with the databases of the app that runs. */
export interface DatabaseAccess {
  flush(): Promise<unknown>;
  /** The databases, and the files the app's backend wrote. */
  saveAll?(): Promise<unknown>;
  export(dbKey: string): Promise<Uint8Array | null>;
  versions?: DatabaseVersions;
  /** For the developer panel. */
  diagnostics?: ContainerDiagnostics;
}

/** A save is only worth a word when it takes this long. */
const SLOW_SAVE_MS = 1200;

const isKept = ({ state }: SqlitePersistenceStatus): boolean => state === 'saved' || state === 'saving';
/** What the notice says of it. */
const saidOf = ({ dbKey, state, code, updatedAt, byteLength }: SqlitePersistenceStatus): string =>
  [dbKey, state, code, updatedAt, byteLength === undefined ? '' : sizeOf(byteLength)].join('\n');

export interface DatabaseSaves {
  /** For `onPersistenceChange`. */
  heard: (status: SqlitePersistenceStatus) => void;
  /** The app is another one, or was started again. */
  forget: () => void;
  unsaved: readonly SqlitePersistenceStatus[];
  slow: boolean;
}

/** Follows the saves of one run of an app. Draws again only when there is something else to say. */
export function useDatabaseSaves(): DatabaseSaves {
  const all = useRef(new Map<string, SqlitePersistenceStatus>());
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [unsaved, setUnsaved] = useState<readonly SqlitePersistenceStatus[]>([]);
  const [slow, setSlow] = useState(false);
  const say = useCallback((now: readonly SqlitePersistenceStatus[]) => {
    setUnsaved((before) => (before.map(saidOf).join('\n\n') === now.map(saidOf).join('\n\n') ? before : now));
  }, []);
  const quiet = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = undefined;
    setSlow(false);
  }, []);
  const heard = useCallback((status: SqlitePersistenceStatus) => {
    const before = all.current.get(status.dbKey);
    // What failed is not mended by another try that is only on its way.
    if (status.state === 'saving' && before && !isKept(before)) return;
    // The app removed it: nothing is left to save.
    if (status.code === 'removed') all.current.delete(status.dbKey);
    else all.current.set(status.dbKey, status);
    const now = [...all.current.values()];
    say(now.filter((one) => !isKept(one)));
    if (!now.some(({ state }) => state === 'saving')) quiet();
    else timer.current ??= setTimeout(() => setSlow(true), SLOW_SAVE_MS);
  }, [quiet, say]);
  const forget = useCallback(() => {
    all.current.clear();
    say([]);
    quiet();
  }, [quiet, say]);
  useEffect(() => () => clearTimeout(timer.current), []);
  return useMemo(() => ({ heard, forget, unsaved, slow }), [heard, forget, unsaved, slow]);
}

/** "340 KB", "1.2 MB", "1.5 GB". */
export function sizeOf(bytes: number): string {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  if (bytes < 1024 ** 3) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`;
}
/** The time alone for today, and the day with it for any other. */
export function whenOf(at: number, now = Date.now()): string {
  const date = new Date(at);
  const time = date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
  return date.toDateString() === new Date(now).toDateString() ? `today at ${time}` : `${date.toLocaleDateString(undefined, { dateStyle: 'medium' })}, ${time}`;
}
export const fileOf = (dbKey: string): string => dbKey.slice(dbKey.lastIndexOf('/') + 1);

function download(name: string, bytes: Uint8Array): void {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/vnd.sqlite3' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = /\.(?:db3?|sqlite3?)$/i.test(name) ? name : `${name}.db`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export interface DatabaseNoticeProps {
  saves: Pick<DatabaseSaves, 'unsaved' | 'slow'>;
  access: DatabaseAccess | null;
  /** Start the app again, on what is saved. */
  onReopen: () => void;
  /** The element the app is in: where the focus goes when the notice leaves with it. */
  appRootRef?: RefObject<HTMLElement | null>;
  /** For a host where a link does not download: give the person the file. */
  onDownload?: (name: string, bytes: Uint8Array) => void;
}

export const BOX: React.CSSProperties = {
  display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 10px', padding: '8px 12px',
  font: '13px/1.4 system-ui, sans-serif', background: '#fdecea', color: '#3a1a16', borderBottom: '1px solid rgba(0,0,0,0.1)',
};
export const BUTTON: React.CSSProperties = {
  minHeight: 32, padding: '4px 12px', font: 'inherit', fontWeight: 600, color: 'inherit', cursor: 'pointer',
  background: '#fff', border: '1px solid rgba(58,26,22,0.35)', borderRadius: 6,
};
export const WIDE: React.CSSProperties = { flex: '1 0 100%', margin: 0 };
/** Beside the app and not over it all: nothing moves for a save that is only slow. */
const SAVING: React.CSSProperties = {
  position: 'absolute', top: 8, right: 8, zIndex: 3, pointerEvents: 'none', padding: '3px 10px', borderRadius: 999,
  font: '12px/1.4 system-ui, sans-serif', background: 'rgba(20,20,20,0.82)', color: '#fff',
};

export function DatabaseNotice({ saves, access, onReopen, appRootRef, onDownload = download }: DatabaseNoticeProps): React.ReactElement | null {
  const { unsaved, slow } = saves;
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  const [versions, setVersions] = useState<{ List: typeof import('./DatabaseVersionList').DatabaseVersionList; all: DatabaseVersion[] } | null>(null);
  /** The last saves, once the person has asked to go back to them. */
  const [last, setLast] = useState<{ Parts: typeof import('./DatabaseVersionList'); all: DatabaseVersion[] } | null>(null);
  const [after, setAfter] = useState<{ Kept: typeof import('./DatabaseVersionList').KeptAfterAll } | null>(null);
  const conflict = unsaved.find(({ code }) => code === 'revision-conflict');
  const unread = unsaved.find(({ code }) => code === 'unreadable');
  const worst = unread ?? conflict ?? unsaved.find(({ state }) => state === 'storage-limit-reached') ?? unsaved[0];
  const undecided = access?.versions?.undecided ?? [];
  const shown = Boolean(worst) || Boolean(after) || undecided.length > 0;

  // The notice goes with the button that was pressed in it.
  const held = useRef(false);
  useEffect(() => {
    if (shown) return;
    if (held.current) appRootRef?.current?.focus({ preventScroll: true });
    held.current = false;
    setProblem('');
    setLast(null);
    setVersions(null);
  }, [shown, appRootRef]);
  // What was said of one failure is not said of the next.
  const wrong = Boolean(worst);
  useEffect(() => {
    if (!wrong) return;
    setProblem('');
    setAfter(null);
  }, [wrong]);

  const run = async (what: () => Promise<unknown>, failed: string): Promise<void> => {
    held.current = true;
    setBusy(true);
    setProblem('');
    try {
      await what();
    } catch (error) {
      setProblem(`${failed} ${error instanceof Error ? error.message : String(error)}`.trim());
    } finally {
      setBusy(false);
    }
  };
  const reopen = (): void => {
    held.current = true;
    onReopen();
  };

  if (!worst) {
    if (after) return <after.Kept onClose={() => { held.current = true; setAfter(null); }} />;
    if (undecided.length > 0) {
      return (
        <section aria-label="Saved data" data-softn-databases="undecided" style={{ ...BOX, background: '#fff4e5', color: '#3a2a00' }}>
          <span role="status" style={{ flex: '1 1 240px' }}>
            <strong>This app has more than one set of saved data.</strong> It goes on with what it had before, and nothing is lost.
          </span>
          <button type="button" style={BUTTON} disabled={busy} aria-expanded={Boolean(versions)}
            onClick={() => void run(async () => {
              if (versions) return setVersions(null);
              const [{ DatabaseVersionList }, all] = await Promise.all([import('./DatabaseVersionList'), access!.versions!.list()]);
              setVersions({ List: DatabaseVersionList, all: all.filter(({ name }) => undecided.includes(name)) });
            }, 'They could not be read.')}>
            {versions ? 'Hide them' : 'Compare them'}
          </button>
          {versions && <versions.List all={versions.all} busy={busy}
            onDownload={(version) => void run(async () => onDownload(fileOf(version.dbKey), await access!.versions!.export(version.name, version.dbKey)), 'No copy was made.')}
            onUse={(version) => void run(async () => { await access!.versions!.recover(version.name, version.dbKey); reopen(); }, 'Nothing was changed.')} />}
          {problem && <p role="alert" style={WIDE}>{problem}</p>}
        </section>
      );
    }
    return slow ? <div role="status" data-softn-databases="saving" style={SAVING}>Saving…</div> : null;
  }

  const names = unsaved.map(({ dbKey }) => fileOf(dbKey)).join(', ');
  const several = unsaved.length > 1;
  const [title, what] = unread
    ? ['What this app saved could not be read.', 'The browser did not open its storage. The app has started without its data, and nothing you do in it now is saved. What was saved before is still there.']
    : conflict
      ? ['This app was changed somewhere else.', `${names} ${several ? 'were' : 'was'} saved in another tab, replaced or removed since you opened the app here. What you change here is not saved, so that it does not replace that.`]
      : [];
  const saved = worst.updatedAt
    ? `Last saved ${whenOf(worst.updatedAt)}.`
    : worst.revision > 0 ? 'What was saved before is still there.' : 'Nothing of it has been saved yet.';
  const askLast = (): Promise<void> => run(async () => {
    const [Parts, all] = await Promise.all([import('./DatabaseVersionList'), access!.versions!.list()]);
    setLast({ Parts, all: Parts.lastSavesOf(unsaved.map(({ dbKey }) => dbKey), all) });
  }, 'It cannot go back.');
  return (
    <section aria-label="Saving" data-softn-databases="unsaved" style={BOX}>
      <span style={{ flex: '1 1 260px' }}>
        {/* Read out when it comes, and not again for each save that fails after it. */}
        <strong role="alert">
          {title ?? (worst.state === 'storage-limit-reached' ? 'There is no room to save.' : 'Your last changes are not saved.')}
        </strong>{' '}
        {what ?? (worst.state === 'storage-limit-reached'
          ? `${names} ${several ? 'need' : 'needs'} ${sizeOf(unsaved.reduce((sum, { byteLength }) => sum + (byteLength ?? 0), 0))}. ${saved}`
          : `This browser could not keep ${names}. ${saved}`)}
      </span>
      {unread && <button type="button" style={BUTTON} disabled={busy} onClick={reopen}>Open the app again</button>}
      {!what && (
        <button type="button" style={BUTTON} disabled={busy || !access} onClick={() => void run(() => access!.flush(), 'Still not saved.')}>
          {busy ? 'One moment…' : 'Try again'}
        </button>
      )}
      <button type="button" style={BUTTON} disabled={busy || !access} onClick={() => void run(async () => {
        for (const { dbKey } of unsaved) {
          const bytes = await access!.export(dbKey);
          if (!bytes) throw new Error(`${fileOf(dbKey)} could not be read.`);
          onDownload(fileOf(dbKey), bytes);
        }
      }, 'No copy was made.')}>
        Download a copy
      </button>
      {what
        ? !unread && <button type="button" style={BUTTON} disabled={busy} onClick={reopen}>Open the saved data</button>
        : worst.revision > 0 && access?.versions && !last && <button type="button" style={BUTTON} disabled={busy} onClick={() => void askLast()}>Go back to the last save</button>}
      {last ? (
        <last.Parts.GoBack last={last.all} busy={busy} onStay={() => setLast(null)} onBack={() => void run(async () => {
          // Closed, the app would try once more to save just what is to be gone.
          if (await access!.versions!.letGo(last.all.map(({ dbKey }) => dbKey))) return reopen();
          setLast(null);
          setAfter({ Kept: last.Parts.KeptAfterAll });
        }, '')} />
      ) : (
        <p style={WIDE}>
          The copy you download has everything you see here now.
          {what && ` ${unread ? 'Open the app again' : 'Open the saved data'} starts the app again with what is saved. What you changed only here is gone then, except in a copy.`}
        </p>
      )}
      {problem && <p role="alert" style={WIDE}>{problem}</p>}
    </section>
  );
}
