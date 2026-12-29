import React, { useEffect, useRef, useState } from 'react';
import type { Capability } from '@softn/bundle-format/capabilities';
import {
  mountSoftNContainer,
  type ContainerBootStatus,
  type ContainerPermissions,
  type SoftNContainerHandle,
} from '@softn/container/mount';
import type { PermissionConfig } from '@softn/core';
import { hostedContainerOptions } from '@softn/runtime-shell/containerHost';
import { webPreviewEntries } from '@softn/editor-shared/prepareWebSource';

// Which bytes a file's are, by the array that holds them: an image replaced by another of
// the same size is another array. (Keyed by its length alone, the preview kept the old one.)
const binaryIds = new WeakMap<Uint8Array, number>();
let nextBinaryId = 1;
function binaryId(bytes: Uint8Array): number {
  let id = binaryIds.get(bytes);
  if (id === undefined) {
    id = nextBinaryId++;
    binaryIds.set(bytes, id);
  }
  return id;
}

export interface ContainerPreviewRuntimeProps {
  active?: boolean;
  projectId: string;
  files: Record<string, string | Uint8Array>;
  themeMode: 'light' | 'dark' | 'system';
  declaredPermissions: PermissionConfig | null;
  grantedCapabilities: string[];
  onError?: (error: Error) => void;
  /** For the developer panel: what it prints, and the app itself while it runs. */
  onConsole?: (level: 'log' | 'info' | 'warn' | 'error', text: string) => void;
  onApp?: (app: SoftNContainerHandle | null) => void;
}

export function ContainerPreviewRuntime({
  active = true,
  projectId,
  files,
  themeMode,
  declaredPermissions,
  grantedCapabilities,
  onError,
  onConsole,
  onApp,
}: ContainerPreviewRuntimeProps): React.ReactElement {
  const hostRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<SoftNContainerHandle | null>(null);
  const prevDisposeRef = useRef<Promise<void>>(Promise.resolve());
  const [bootStatus, setBootStatus] = useState<ContainerBootStatus | null>(null);
  // The editor can open while the container is still mounting. Never
  // remount just to pause or resume a running play session.
  const activeRef = useRef(active);
  useEffect(() => {
    activeRef.current = active;
    handleRef.current?.setActive(active);
  }, [active]);
  const grantedRef = useRef(grantedCapabilities);
  grantedRef.current = grantedCapabilities;
  const themeRef = useRef(themeMode);
  themeRef.current = themeMode;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const listenersRef = useRef({ onConsole, onApp });
  listenersRef.current = { onConsole, onApp };

  const filesKey = JSON.stringify(
    Object.keys(files)
      .sort()
      .map((k) => {
        const v = files[k];
        return [k, typeof v === 'string' ? v : `b:${binaryId(v)}`];
      })
  );
  const permissionsKey = JSON.stringify(declaredPermissions ?? null);

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    let cancelled = false;
    const ac = new AbortController();
    let disposeMounted: (() => Promise<void>) | null = null;
    setBootStatus({ phase: 'opening', message: 'Starting container preview…', percent: 10 });

    const mountRun = (async () => {
      await prevDisposeRef.current.catch(() => undefined);
      if (cancelled || ac.signal.aborted) return;
      const source = await webPreviewEntries(files);
      if (cancelled || ac.signal.aborted) return;
      const initialTheme = themeRef.current === 'dark' || themeRef.current === 'light' ? themeRef.current : 'auto';
      const handle = await mountSoftNContainer(el, {
        source,
        appId: `builder-preview-${projectId}`,
        // The build's own folder and core's engine for the Python tiers.
        ...hostedContainerOptions(),
        theme: initialTheme,
        persistStorage: false,
        signal: ac.signal,
        extensionRuntime: {
          hostKind: 'softn',
          usageMode: 'personal-noncommercial',
          requireLicenseAcceptance: false,
        },
        // The Builder asks; what was allowed in this preview is in place before the app's
        // first script runs.
        permissionMode: 'deny',
        initialGrantedCapabilities: grantedRef.current as Capability[],
        permissionsOverride: (declaredPermissions ?? undefined) as unknown as ContainerPermissions | undefined,
        onStatus: (status) => {
          if (!cancelled && !ac.signal.aborted) setBootStatus(status);
        },
        onError: (err: Error) => {
          if (!cancelled && !ac.signal.aborted) onErrorRef.current?.(err);
        },
        onConsole: (level, text) => {
          // eslint-disable-next-line no-console -- the app's own printing, at the level it printed at
          console[level]('[SoftN app]', text);
          if (!cancelled) listenersRef.current.onConsole?.(level, text);
        },
      });
      if (cancelled || ac.signal.aborted) {
        await Promise.resolve(handle.dispose()).catch(() => undefined);
        return;
      }
      handleRef.current = handle;
      listenersRef.current.onApp?.(handle);
      disposeMounted = () => Promise.resolve(handle.dispose()).then(() => undefined, () => undefined);
      if (!activeRef.current) handle.setActive(false);
      handle.setGrantedCapabilities(grantedRef.current as Capability[]);
      handle.setTheme?.(themeRef.current === 'dark' || themeRef.current === 'light' ? themeRef.current : 'auto');
      setBootStatus(null);
    })();
    mountRun.catch((err: unknown) => {
      if (!cancelled && !ac.signal.aborted) {
        setBootStatus(null);
        onErrorRef.current?.(err instanceof Error ? err : new Error(String(err)));
      }
    });

    return () => {
      cancelled = true;
      ac.abort();
      handleRef.current = null;
      listenersRef.current.onApp?.(null);
      const teardown = disposeMounted ? disposeMounted() : mountRun.catch(() => undefined);
      prevDisposeRef.current = teardown.then(() => undefined, () => undefined);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, filesKey, permissionsKey]);

  useEffect(() => {
    handleRef.current?.setTheme?.(themeMode === 'dark' || themeMode === 'light' ? themeMode : 'auto');
  }, [themeMode]);

  useEffect(() => {
    handleRef.current?.setGrantedCapabilities(grantedCapabilities as Capability[]);
  }, [grantedCapabilities]);

  return (
    <div style={{ width: '100%', height: '100%', minHeight: 320, position: 'relative' }}>
      <div
        ref={hostRef}
        data-container-preview="true"
        style={{ width: '100%', height: '100%', minHeight: 320, position: 'relative', overflow: 'auto' }}
      />
      {bootStatus && bootStatus.phase !== 'awaiting-license' && (
        <div
          role="status"
          aria-live="polite"
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            gap: 6,
            background: 'var(--bl-bg, rgba(15, 23, 42, 0.88))',
            color: 'var(--paper, #f8fafc)',
            fontSize: 13,
            pointerEvents: 'none',
            zIndex: 2,
          }}
        >
          <strong>{bootStatus.message}</strong>
          {bootStatus.detail && <span style={{ opacity: 0.72, fontSize: 12 }}>{bootStatus.detail}</span>}
        </div>
      )}
    </div>
  );
}
