import React, { useEffect, useMemo, useState } from 'react';
import type { ContainerDiagnostics, RequestTrace } from '@softn/container';
import { AppLog } from './appLog';

const DeveloperPanel = React.lazy(() => import('./DeveloperPanel'));

/**
 * The developer panel beside an editor's preview: opened by the person, and fetched then.
 * `project` tells one project from another: what the app of the last one printed is not the next one's.
 */
export function useDeveloperTools(name: string, project: string | null, onFix?: (request: RequestTrace) => void): {
  log: AppLog;
  app: ContainerDiagnostics | null;
  /** Told of the app that runs now, and null when it ends. */
  setApp: (app: ContainerDiagnostics | null) => void;
  open: boolean;
  toggle: () => void;
  panel: React.ReactElement | null;
} {
  const [log] = useState(() => new AppLog());
  const [app, setApp] = useState<ContainerDiagnostics | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => () => log.clear(), [log, project]);
  const toggle = useMemo(() => () => setOpen((is) => !is), []);
  return {
    log, app, setApp, open, toggle,
    panel: open ? <React.Suspense fallback={null}><DeveloperPanel name={name} app={app} log={log} onClose={toggle} onFix={onFix} /></React.Suspense> : null,
  };
}
