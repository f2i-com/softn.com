import React from 'react';
import type { HostingMode } from '../../lib/api';

/** Where the app runs. Only for a directory whose owner lets publishers choose (isPublicServerHostingAllowed). */
export function HostingFields({
  hosting,
  onHosting,
  backendUrl,
  onBackendUrl,
  withholdBackend,
  onWithholdBackend,
}: {
  hosting: HostingMode;
  onHosting: (mode: HostingMode) => void;
  backendUrl: string;
  onBackendUrl: (url: string) => void;
  withholdBackend: boolean;
  onWithholdBackend: (on: boolean) => void;
}): React.ReactElement {
  return (
    <>
      <label className="field">
        <span className="field-label">Where it runs</span>
        <select value={hosting} onChange={(e) => onHosting(e.target.value as HostingMode)}>
          <option value="browser">On each visitor&rsquo;s device</option>
          <option value="hybrid">On a SoftN server, or on the visitor&rsquo;s device</option>
          <option value="server">On a SoftN server only</option>
        </select>
        <span className="muted">On a server, an app with a backend shares its data between everyone who uses it. On a device, each person has their own.</span>
      </label>
      {hosting !== 'browser' && (
        <label className="field">
          <span className="field-label">Address of your own backend (optional)</span>
          <input type="text" value={backendUrl} onChange={(e) => onBackendUrl(e.target.value)} maxLength={300} placeholder="Leave empty to run it on SoftN" />
        </label>
      )}
      {hosting === 'server' && (
        <label className="check">
          <input type="checkbox" checked={withholdBackend} onChange={(e) => onWithholdBackend(e.target.checked)} /> Leave the backend files out of the download
        </label>
      )}
    </>
  );
}
