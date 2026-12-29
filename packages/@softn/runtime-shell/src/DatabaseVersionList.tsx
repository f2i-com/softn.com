/** What there is of a database that was saved twice, to compare, to keep and to choose, and the way back to a last save. ./DatabaseNotice opens them when asked. */
import React from 'react';
import type { DatabaseVersion } from '@softn/container';
import { BOX, BUTTON, WIDE, fileOf, sizeOf, whenOf } from './DatabaseNotice';

/** The last saves of some databases. Throws when there is none of one, or a damaged one. */
export function lastSavesOf(wanted: readonly string[], all: readonly DatabaseVersion[]): DatabaseVersion[] {
  const found = all.filter(({ dbKey, current }) => current && wanted.includes(dbKey));
  if (found.length < wanted.length) throw new Error('There is no last save of it.');
  if (found.some(({ sound }) => !sound)) throw new Error('The last save is damaged.');
  return found;
}

/** The person went back, and the changes were saved after all: what was wrong is gone by then. */
export function KeptAfterAll({ onClose }: { onClose(): void }): React.ReactElement {
  return (
    <section aria-label="Saving" data-softn-databases="kept" style={BOX}>
      <span role="status" style={{ flex: '1 1 260px' }}>
        <strong>Your last changes were saved after all.</strong> There was no going back from them any more, and the app goes on with them.
      </span>
      <button type="button" style={BUTTON} onClick={onClose}>Close</button>
    </section>
  );
}

export function GoBack({ last, busy, onBack, onStay }: {
  last: readonly DatabaseVersion[];
  busy: boolean;
  onBack(): void;
  onStay(): void;
}): React.ReactElement {
  return (
    <p style={{ ...WIDE, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '6px 10px' }}>
      <span style={{ flex: '1 1 260px' }}>
        The app starts again with {last.map(({ dbKey, byteLength, updatedAt }) => `${fileOf(dbKey)} (${sizeOf(byteLength)}${updatedAt ? `, saved ${whenOf(updatedAt)}` : ''})`).join(' and ')}. What you changed since then is gone.
      </span>
      <button type="button" style={BUTTON} disabled={busy} onClick={onBack}>Go back</button>
      <button type="button" style={BUTTON} disabled={busy} onClick={onStay}>Keep working</button>
    </p>
  );
}

export function DatabaseVersionList({ all, busy, onDownload, onUse }: {
  all: readonly DatabaseVersion[];
  busy: boolean;
  onDownload(version: DatabaseVersion): void;
  onUse(version: DatabaseVersion): void;
}): React.ReactElement {
  return (
    <>
      <ul style={{ ...WIDE, padding: 0, listStyle: 'none', display: 'grid', gap: 6 }}>
        {all.map((version) => (
          <li key={`${version.name}\n${version.dbKey}`} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px 10px' }}>
            <span style={{ flex: '1 1 200px' }}>
              <strong>{version.dbKey}</strong>{version.current ? ' (in use)' : ''}, {sizeOf(version.byteLength)}
              {version.updatedAt ? `, saved ${whenOf(version.updatedAt)}` : ''}
            </span>
            <button type="button" style={BUTTON} disabled={busy} aria-label={`Download ${version.dbKey}`} onClick={() => onDownload(version)}>Download</button>
            <button type="button" style={BUTTON} disabled={busy || !version.sound} aria-label={`Use ${version.dbKey} from now on`} onClick={() => onUse(version)}>Use this one</button>
          </li>
        ))}
      </ul>
      <p style={WIDE}>The app starts again with the one you choose. The others stay on this device, as they are.</p>
    </>
  );
}
