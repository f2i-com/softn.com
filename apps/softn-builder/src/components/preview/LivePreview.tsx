/**
 * LivePreview - Real-time SoftN renderer
 */

import React, { useMemo, useState, useEffect, useRef, Component, ErrorInfo, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useCanvasStore } from '../../stores/canvasStore';
import { useProjectStore } from '../../stores/projectStore';
import { useFilesStore } from '../../stores/filesStore';
import { useSchemaStore } from '../../stores/schemaStore';
import { debug } from '../../utils/debug';
import { entryFileId } from '../../utils/logicFiles';
import { buildPermissionJson } from '../../utils/permissions';
import type { CollectionDef } from '../../types/builder';
import { previewSourceFor, undeclaredPythonPackage } from '../../utils/previewSource';
import { type AppUpdateResult, inspectDeclaration, type PermissionConfig } from '@softn/core/authoring';
import { createUiBackendBridge, hasEmbeddedBackend } from '@softn/runtime-shell/uiBackendBridge';
import { envelopeFor } from '../../utils/xdbFormat';
import type { PreviewRuntimeProps } from './PreviewRuntime';
import type { ContainerPreviewRuntimeProps } from './ContainerPreviewRuntime';
import { PreviewProblems } from './PreviewProblems';
import { ensureUiRuntimeRegistered } from '../../utils/uiRuntimeLoader';
import { previewThemeProps } from '../../utils/previewTheme';

/** Nothing declared: the preview enforces, and grants nothing, as a runtime would. */
const NOTHING_DECLARED: PermissionConfig = Object.freeze({ permissions: Object.freeze({}) }) as PermissionConfig;

// Error boundary to catch rendering errors in the preview
interface ErrorBoundaryProps {
  children: ReactNode;
  fallback: (error: Error) => ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
}

class PreviewErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, error: null };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('[LivePreview] Render error:', error, errorInfo);
  }

  render() {
    if (this.state.hasError && this.state.error) {
      return this.props.fallback(this.state.error);
    }
    return this.props.children;
  }
}

const styles: Record<string, React.CSSProperties> = {
  container: {
    height: '100%',
    display: 'flex',
    flexDirection: 'column',
    background: 'var(--ink)',
  },
  header: {
    borderBottom: '1px solid var(--line-soft)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    background: 'var(--ink-2)',
    flexWrap: 'wrap',
  },
  title: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 8,
    fontFamily: 'var(--display)',
    fontWeight: 700,
    fontSize: 14,
    letterSpacing: '-0.01em',
    color: 'var(--paper)',
  },
  // The one place in Builder where something is running, so the one place
  // the brand's mint belongs: the live mark, as on the runtime's player.
  live: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 6,
    padding: '1px 8px',
    borderRadius: 999,
    border: '1px solid var(--mint-edge)',
    background: 'var(--mint-glow-soft)',
    fontFamily: 'var(--body)',
    fontSize: 11,
    fontWeight: 600,
    letterSpacing: 0,
    color: 'var(--mint)',
  },
  liveDot: {
    width: 6,
    height: 6,
    borderRadius: '50%',
    background: 'var(--mint)',
  },
  size: {
    fontFamily: 'var(--mono)',
    fontSize: 11,
    color: 'var(--dim)',
  },
  controls: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
  },
  previewWrapper: {
    flex: 1,
    overflow: 'hidden',
    padding: 8,
    display: 'flex',
    alignItems: 'stretch',
    justifyContent: 'center',
  },
  // The stage the device sits on: the workspace's ground, not a white sheet
  // that lit up the whole window in the dark theme.
  previewFrame: {
    background: 'var(--ink-3)',
    borderRadius: 8,
    border: '1px solid var(--line-soft)',
    overflow: 'hidden',
    transition: 'width 0.3s ease',
    display: 'flex',
    flexDirection: 'column',
  },
  previewContent: {
    flex: 1,
    overflow: 'auto',
  },
  error: {
    padding: '16px 18px',
    color: 'var(--paper)',
    background: 'var(--bl-danger-soft)',
    border: '1px solid var(--danger)',
    borderRadius: 8,
    margin: 16,
    fontSize: 13,
    lineHeight: 1.55,
    overflowWrap: 'anywhere',
    whiteSpace: 'pre-wrap',
  },
  loading: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    height: '100%',
    color: 'var(--dim)',
    fontSize: 13,
  },
  infoBanner: {
    margin: '8px 8px 0',
    padding: '7px 12px',
    borderRadius: 8,
    border: '1px solid var(--line-soft)',
    background: 'var(--ink-2)',
    color: 'var(--dim)',
    fontSize: 12,
    lineHeight: 1.45,
  },
  emptyState: {
    height: '100%',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    color: 'var(--dim)',
    fontSize: 13,
    textAlign: 'center',
    padding: 20,
  },
};

/**
 * What is drawn in the app's place when it could not go on: its logic threw
 * as it started, or its page could not be drawn. While it is there the
 * header says the app has stopped; it went on saying "Running" over it.
 */
function StoppedInPlace({ onShown, children }: { onShown: (shown: boolean) => void; children: ReactNode }) {
  useEffect(() => {
    onShown(true);
    return () => onShown(false);
  }, [onShown]);
  return <>{children}</>;
}

const deviceDimensions = {
  desktop: { width: 1440, height: 900 },
  tablet: { width: 768, height: 1024 },
  mobile: { width: 390, height: 844 },
};

const devices = ['responsive', 'desktop', 'tablet', 'mobile'] as const;
type PreviewDevice = (typeof devices)[number];
const deviceLabels: Record<PreviewDevice, string> = { responsive: 'Fit', desktop: 'Desktop', tablet: 'Tablet', mobile: 'Phone' };

// Threshold for warning (very large UIs)
const WARN_ELEMENTS_THRESHOLD = 500;
const WARN_SOURCE_LENGTH_THRESHOLD = 100000;

interface DeviceViewportProps {
  device: PreviewDevice;
  children: ReactNode;
}

function DeviceViewport({ device, children }: DeviceViewportProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [scale, setScale] = useState(1);
  const [mountNode, setMountNode] = useState<HTMLElement | null>(null);
  const dimensions = device === 'responsive' ? null : deviceDimensions[device];

  useEffect(() => {
    if (!dimensions) return;
    const updateScale = () => {
      const container = containerRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      const nextScale = Math.min(rect.width / dimensions.width, rect.height / dimensions.height, 1);
      setScale(Number.isFinite(nextScale) && nextScale > 0 ? nextScale : 1);
    };

    updateScale();
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined' && containerRef.current) {
      observer = new ResizeObserver(() => updateScale());
      observer.observe(containerRef.current);
    }
    window.addEventListener('resize', updateScale);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', updateScale);
    };
  }, [dimensions]);

  useEffect(() => {
    const iframe = iframeRef.current;
    if (!iframe) return;

    const doc = iframe.contentDocument;
    if (!doc) return;

    doc.open();
    doc.write(`<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <style>
      html, body, #softn-preview-root {
        width: 100%;
        height: 100%;
        margin: 0;
        padding: 0;
      }
      body {
        overflow: auto;
        background: #fff;
      }
    </style>
  </head>
  <body>
    <div id="softn-preview-root"></div>
  </body>
</html>`);
    doc.close();
    setMountNode(doc.getElementById('softn-preview-root'));
  }, []);

  return (
    <div
      ref={containerRef}
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      <div
        className="bl-device-frame"
        data-responsive={!dimensions}
        style={{
          width: dimensions ? Math.round(dimensions.width * scale) : '100%',
          height: dimensions ? Math.round(dimensions.height * scale) : '100%',
        }}
      >
        <iframe
          ref={iframeRef}
          title="Device Preview"
          style={{
            display: 'block',
            width: dimensions?.width ?? '100%',
            height: dimensions?.height ?? '100%',
            border: 0,
            transform: dimensions ? `scale(${scale})` : undefined,
            transformOrigin: 'top left',
          }}
        />
      </div>
      {mountNode ? createPortal(children, mountNode) : null}
    </div>
  );
}

/**
 * `value`, once it has stopped changing for `ms`: beside the canvas the
 * page changes with every key pressed in a property, and the running app is
 * handed the page when the typing pauses and not once a letter. (It takes a
 * new page where it stands, with the state it has; a change to its logic
 * starts the logic again with its variables carried over. See core's
 * LiveApp.) The second thing returned says a change is waiting. With no
 * delay the value is passed straight on.
 */
export function useSettled<T>(value: T, ms: number): [T, boolean] {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    if (ms <= 0 || Object.is(value, settled)) return;
    const timer = setTimeout(() => setSettled(value), ms);
    return () => clearTimeout(timer);
  }, [value, settled, ms]);
  return ms <= 0 ? [value, false] : [settled, !Object.is(value, settled)];
}

interface LivePreviewProps {
  /**
   * Beside the canvas, in Design. The header is the one row a pane has room
   * for: whether the app is running, and its viewport size; the pane is put
   * away by the button that brought it, at the end of the row of tabs. And
   * the app is handed the page after a pause in the editing
   * ({@link useSettled}).
   */
  beside?: boolean;
  /** Pause the web container while Game Studio covers the preview. */
  active?: boolean;
}

/**
 * How long the page must be left alone before the app beside the canvas is
 * handed it. It was 450 ms while every change started the app again; a page
 * is now drawn where the app stands, which costs little, so the wait is only
 * there to gather a word's worth of keys.
 */
const SETTLE_MS = 200;

export function LivePreview({ beside = false, active = true }: LivePreviewProps) {
  const { elements, rootId } = useCanvasStore();
  const { name: projectName, version: projectVersion, projectFormat, projectId, logicSource, collections: projectCollections, themeMode, permissions, pythonPackages, setPythonPackages, source: retainedSource, assets: projectAssets } = useProjectStore();
  // The preview runs under the project's own declaration, as the runtime
  // will: a call the app has not declared fails here too, not first in the
  // runtime after export. And what it declares is withheld until it is
  // allowed here, as a runtime withholds it until it is allowed there: the
  // declaration was handed over as granted, so a declared `net` reached its
  // hosts and a Camera opened the camera with nobody asked, and with nothing
  // declared none was handed over, which core reads as a host enforcing
  // nothing at all. An Allow answers this project's declaration as it
  // stands, until it changes.
  const declaration = useMemo(() => {
    const json = buildPermissionJson(permissions);
    const declared = json ? (JSON.parse(json) as PermissionConfig) : null;
    return { declared, requested: declared ? inspectDeclaration(declared).requested : [], key: `${projectId}\u0000${json ?? ''}` };
  }, [permissions, projectId]);
  const [allowedKey, setAllowedKey] = useState<string | null>(null);
  useEffect(() => {
    setAllowedKey((allowed) => (allowed === declaration.key ? allowed : null));
  }, [declaration.key]);
  const previewAllowed = declaration.requested.length > 0 && allowedKey === declaration.key;
  const previewPermissionConfig = useMemo<PermissionConfig>(() => {
    const { declared, requested } = declaration;
    if (!declared) return NOTHING_DECLARED;
    if (requested.length === 0 || previewAllowed) return declared;
    return { app: declared.app, permissions: {}, consentPending: true };
  }, [declaration, previewAllowed]);
  const { entities, seedData, recordIdentity } = useSchemaStore();
  const { activeFileId, uiFiles, logicFiles, assetFiles, nodes } = useFilesStore();
  const previewAssets = useMemo(() => new Map(
    retainedSource.manifest !== null || assetFiles.size > 0
      ? [...assetFiles.entries()].map(([id, asset]) => [nodes.get(id)?.path ?? asset.bundlePath ?? asset.name, asset] as const)
      : projectAssets.map((asset) => [asset.bundlePath ?? `assets/${asset.name}`, asset] as const)
  ), [retainedSource.manifest, assetFiles, nodes, projectAssets]);
  const [device, setDevice] = useState<PreviewDevice>('responsive');
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [forceRender, setForceRender] = useState(false);
  const [PreviewComponent, setPreviewComponent] = useState<React.ComponentType<PreviewRuntimeProps> | null>(null);
  const [ThemeProvider, setThemeProvider] = useState<typeof import('@softn/components/theme').ThemeProvider | null>(null);
  const [ContainerComponent, setContainerComponent] = useState<React.ComponentType<ContainerPreviewRuntimeProps> | null>(null);
  const [previewRecordsFor, setPreviewRecordsFor] = useState<typeof import('./PreviewRuntime').previewRecordsFor | null>(null);
  const [sourceInfo, setSourceInfo] = useState<string | null>(null);
  // Which start of the app this is. A new one is a new engine and the
  // records the app began with: the way out of a logic that has stopped,
  // which was leaving Preview and coming back, if a person thought of it.
  const [run, setRun] = useState(0);
  const [stopped, setStopped] = useState(false);
  // The renderer draws a failure in the app's place (StoppedInPlace), which
  // the strip of what the logic reported leaves to it.
  const [failedInPlace, setFailedInPlace] = useState(false);

  // Mount indicator
  useEffect(() => {
    debug('[LivePreview] Component mounted');
  }, []);

  // Reset forceRender and per-project crash/problem state when switching projects.
  useEffect(() => {
    setForceRender(false);
    setStopped(false);
    setFailedInPlace(false);
    setUpdateNews(null);
    lastComposed.current = null;
  }, [projectId, rootId]);

  // Merge schema entities with project collections
  const collections = useMemo((): CollectionDef[] => {
    debug('[LivePreview] Building collections from entities:', {
      entityCount: entities.length,
      entityIds: entities.map((e) => e.id),
      seedDataKeys: Array.from(seedData.keys()),
      seedDataSizes: Array.from(seedData.entries()).map(([k, v]) => `${k}: ${v.length} records`),
      projectCollectionsCount: projectCollections.length,
      projectCollectionsWithFullRecords: projectCollections
        .filter((c) => c.fullRecords?.length)
        .map((c) => c.name),
    });

    const schemaCollections: CollectionDef[] = entities.map((entity) => {
      const entitySeedData = seedData.get(entity.id) || [];
      // Current editable rows win over the original imported snapshot.
      const fullRecords = entitySeedData.map((data, index) => envelopeFor(entity.name, data, recordIdentity.get(entity.id)?.[index]));

      debug(
        `[LivePreview] Entity "${entity.name}" (id=${entity.id}): ${entitySeedData.length} records, fullRecords: ${fullRecords?.length || 0}`
      );
      return {
        name: entity.name,
        alias: entity.alias,
        fields: entity.fields,
        seedData: entitySeedData,
        fullRecords, // Current Data edits with their stable imported identities
      };
    });
    const schemaNames = new Set(schemaCollections.map((c) => c.name));
    const manualCollections = projectCollections.filter((c) => !schemaNames.has(c.name));
    return [...schemaCollections, ...manualCollections];
  }, [entities, seedData, recordIdentity, projectCollections]);
  const previewRecords = useMemo(() => previewRecordsFor?.(collections) ?? {}, [previewRecordsFor, collections]);

  const uiHasEmbeddedBackend = projectFormat !== 'web' && hasEmbeddedBackend(retainedSource.manifest);
  const uiBackendBridge = useMemo(() => {
    if (!uiHasEmbeddedBackend || !retainedSource.manifest) return null;
    const textFiles: Record<string, string> = {};
    const binaryFiles: Record<string, Uint8Array> = {};
    for (const [extraPath, bytes] of retainedSource.extraEntries) {
      const clean = extraPath.replace(/^\/+/, '');
      if (!clean) continue;
      if (/\.(?:php|phtml|sql|js|mjs|ts|py|rs|toml|json|txt|htaccess)$/i.test(clean)) {
        textFiles[clean] = new TextDecoder().decode(bytes);
      } else {
        binaryFiles[clean] = bytes;
      }
    }
    for (const lf of logicFiles.values()) {
      const clean = lf.path.replace(/^\/+/, '');
      if (clean) textFiles[clean] = lf.content;
    }
    for (const [assetPath, asset] of previewAssets) {
      const clean = assetPath.replace(/^\/+/, '');
      if (clean && !binaryFiles[clean]) binaryFiles[clean] = asset.data;
    }
    return createUiBackendBridge({
      appId: `builder-preview-${projectId}-${run}`,
      manifest: retainedSource.manifest,
      textFiles,
      binaryFiles,
      persistStorage: false,
    });
  }, [uiHasEmbeddedBackend, retainedSource.manifest, retainedSource.extraEntries, logicFiles, previewAssets, projectId, run]);

  useEffect(() => {
    uiBackendBridge?.activate();
    return () => {
      uiBackendBridge?.dispose();
    };
  }, [uiBackendBridge]);

  const { files: containerFiles, entry: webEntryPath, hasRuntimeEntry: webHasRuntimeEntry } = useMemo(() => {
    const out: Record<string, string | Uint8Array> = {};
    // Preserve extra bundle entries first (e.g. PHP vendor/, .htaccess, SQLite seeds, etc.)
    // so live edits to UI/logic/backend files below override them cleanly.
    for (const [extraPath, bytes] of retainedSource.extraEntries) {
      const clean = extraPath.replace(/^\/+/, '');
      if (clean && clean !== 'manifest.json' && clean !== 'permission.json') {
        out[clean] = bytes;
      }
    }
    let mainHtmlPath = 'index.html';
    if (projectFormat !== 'web') return { files: out, entry: mainHtmlPath, hasRuntimeEntry: false };
    const hasContainerBackend =
      Boolean(
        retainedSource.manifest &&
          typeof retainedSource.manifest.backend === 'object' &&
          retainedSource.manifest.backend !== null &&
          !Array.isArray(retainedSource.manifest.backend)
      ) ||
      [...logicFiles.values()].some((lf) =>
        /^(?:server|backend)\/.*\.(?:php|phtml|rs)$/i.test(lf.path) ||
        /^(?:server|backend)\/(?:Cargo\.toml|server\.(?:js|mjs|ts|py)|app\.py|main\.py)$/i.test(lf.path)
      ) ||
      [...retainedSource.extraEntries.keys()].some((k) =>
        /^(?:server|backend)\/(?:Cargo\.toml|public\/index\.php|index\.php|server\.(?:js|mjs|ts|py)|app\.py|main\.py|src\/main\.rs)$/i.test(k)
      );
    const skipServerPath = (p: string) =>
      /^server\/.*\.logic$/i.test(p) || (!hasContainerBackend && p.startsWith('server/'));
    const entryId = entryFileId(uiFiles, retainedSource);
    for (const [id, ui] of uiFiles) {
      const p = ui.path.replace(/^\/+/, '');
      if (skipServerPath(p)) continue;
      out[p] = ui.originalSource ?? '';
      if (id === entryId) mainHtmlPath = p;
    }
    if (!(mainHtmlPath in out)) {
      const firstHtml = Object.keys(out).find((k) => /\.html?$/i.test(k));
      if (firstHtml) mainHtmlPath = firstHtml;
    }
    for (const [, lf] of logicFiles) {
      const path = lf.path.replace(/^\/+/, '');
      if (!skipServerPath(path)) out[path] = lf.content;
    }
    for (const [assetPath, asset] of previewAssets) {
      const path = assetPath.replace(/^\/+/, '');
      if (!skipServerPath(path)) out[path] = asset.data;
    }
    const xdb: string[] = [];
    for (const col of collections) {
      const xdbPath = retainedSource.xdbPaths.get(col.name) ?? `xdb/${col.name}.xdb`;
      if (xdbPath.startsWith('server/')) continue;
      xdb.push(xdbPath);
      out[xdbPath] = JSON.stringify({
        collection: col.name,
        records: col.fullRecords ?? col.seedData ?? [],
      });
    }
    // Preserve backend, databases, frontendRoot, ssrEntry, importMap, id from the retained manifest
    const baseManifest: Record<string, unknown> = retainedSource.manifest
      ? (JSON.parse(JSON.stringify(retainedSource.manifest)) as Record<string, unknown>)
      : {};
    const appRuntime =
      baseManifest.applicationRuntime && typeof baseManifest.applicationRuntime === 'object' && !Array.isArray(baseManifest.applicationRuntime)
        ? (baseManifest.applicationRuntime as Record<string, unknown>)
        : null;
    const manifestBackend =
      baseManifest.backend && typeof baseManifest.backend === 'object' && !Array.isArray(baseManifest.backend)
        ? (baseManifest.backend as Record<string, unknown>)
        : null;
    if (!(mainHtmlPath in out)) {
      const firstHtml = Object.keys(out).find((k) => /\.html?$/i.test(k));
      if (firstHtml) {
        mainHtmlPath = firstHtml;
      } else {
        const candidates = [
          typeof baseManifest.main === 'string' ? baseManifest.main.trim().replace(/^\/+/, '') : '',
          typeof appRuntime?.entry === 'string' ? appRuntime.entry.trim().replace(/^\/+/, '') : '',
          typeof manifestBackend?.entry === 'string' ? manifestBackend.entry.trim().replace(/^\/+/, '') : '',
        ].filter(Boolean);
        const retainedMatch = candidates.find((c) => c in out);
        if (retainedMatch) {
          mainHtmlPath = retainedMatch;
        } else if (candidates.length > 0 && (hasContainerBackend || appRuntime !== null)) {
          mainHtmlPath = candidates[0];
        }
      }
    }
    const existingConfig =
      baseManifest.config && typeof baseManifest.config === 'object' && !Array.isArray(baseManifest.config)
        ? (baseManifest.config as Record<string, unknown>)
        : {};
    out['manifest.json'] = JSON.stringify({
      ...baseManifest,
      formatVersion: baseManifest.formatVersion ?? 2,
      engine: 2,
      name: projectName || 'Untitled App',
      version: projectVersion || '1.0.0',
      main: mainHtmlPath,
      files: { xdb },
      config: {
        ...existingConfig,
        execution: 'worker',
        ...(pythonPackages.length > 0 ? { python: { packages: pythonPackages } } : {}),
      },
    });
    const permJson = buildPermissionJson(permissions);
    if (permJson) out['permission.json'] = permJson;
    const entryVal = out[mainHtmlPath];
    const hasRuntimeEntry =
      (typeof entryVal === 'string' && entryVal.trim().length > 0) ||
      (entryVal instanceof Uint8Array && entryVal.byteLength > 0) ||
      hasContainerBackend ||
      appRuntime !== null;
    return { files: out, entry: mainHtmlPath, hasRuntimeEntry };
  }, [projectFormat, uiFiles, logicFiles, previewAssets, collections, retainedSource, projectName, projectVersion, pythonPackages, permissions]);

  // Get source - prioritize ui/main.ui for stable preview behavior.
  // IMPORTANT: useMemo must be a pure computation — no setState calls.
  // Errors and info are returned as part of the result and synced via useEffect.
  const previewStateNow = useMemo(
    () => {
      if (projectFormat === 'web') {
        const entry = containerFiles[webEntryPath];
        return {
          source: typeof entry === 'string' ? entry : '',
          error: null,
          info: null,
          composition: undefined,
        };
      }
      return previewSourceFor({ elements, rootId, logicSource, collections, activeFileId, uiFiles, logicFiles, nodes, retainedSource, pythonPackages });
    },
    [projectFormat, containerFiles, webEntryPath, elements, rootId, logicSource, collections, activeFileId, uiFiles, logicFiles, nodes, retainedSource, pythonPackages]
  );
  const [settledState] = useSettled(previewStateNow, beside ? SETTLE_MS : 0);
  // A web container's files settle as a SoftN app's state does, while a file is being typed
  // in beside the preview: every keystroke was a new set of files, and the container was
  // started again on each one.
  const [settledContainerFiles] = useSettled(containerFiles, beside ? SETTLE_MS : 0);
  // A project that cannot be composed for a moment (a file half written)
  // does not take the running app away: the last state that composed stays,
  // for this start of the app, and a line under the header says what is
  // wrong with the newest. Only while the project's packages are what they
  // were: a package the app imports and no longer declares is said in the
  // app's place, with its fix, as it always was.
  const lastComposed = useRef<{ run: number; packages: typeof pythonPackages; state: typeof settledState } | null>(null);
  if (!settledState.error && settledState.source.trim()) lastComposed.current = { run, packages: pythonPackages, state: settledState };
  const heldState =
    settledState.error && lastComposed.current?.run === run && lastComposed.current.packages === pythonPackages
      ? lastComposed.current.state
      : null;
  const previewState = heldState ?? settledState;
  const heldError = heldState ? settledState.error : null;
  const source = previewState.source;
  // What became of the last change, as the running app's renderer said
  // (core's AppUpdateResult): shown while it is news.
  const [updateNews, setUpdateNews] = useState<AppUpdateResult | null>(null);
  // Said in the header while the app shown is a moment behind the page.
  const updating = previewStateNow.source !== source;

  // Sync error and info from the pure useMemo result into component state.
  const webPreviewFiles = projectFormat === 'web' ? settledContainerFiles : null;
  useEffect(() => {
    setError(previewState.error);
    setSourceInfo(previewState.info);
  }, [previewState.error, previewState.info, webPreviewFiles]);

  // Dynamically import SoftN renderer and ThemeProvider
  useEffect(() => {
    let active = true;
    const loadRenderer = async () => {
      setIsLoading(true);
      try {
        if (projectFormat === 'web') {
          const mod = await import('./ContainerPreviewRuntime');
          if (!active) return;
          setContainerComponent(() => mod.ContainerPreviewRuntime);
        } else {
            const [preview] = await Promise.all([import('./ClassicPreviewSurface'), ensureUiRuntimeRegistered()]);
          if (!active) return;
          setPreviewComponent(() => preview.PreviewRuntime);
            setThemeProvider(() => preview.ThemeProvider);
          setPreviewRecordsFor(() => preview.previewRecordsFor);
        }
      } catch (e) {
        // If import fails, show placeholder
        console.error('[LivePreview] Failed to load preview runtime:', e);
        if (active) {
          setPreviewComponent(null);
          setContainerComponent(null);
        }
      }

      if (active) setIsLoading(false);
    };
    loadRenderer();
    return () => {
      active = false;
    };
  }, [projectFormat]);

  const renderError = (err: Error) => (
    <StoppedInPlace onShown={setFailedInPlace}>
      <div style={styles.error}>
        <div style={{ fontWeight: 600, marginBottom: 8 }}>Preview Error</div>
        <div style={{ fontFamily: 'monospace', fontSize: 12 }}>{err.message}</div>
        <details style={{ marginTop: 12 }}>
          <summary style={{ cursor: 'pointer' }}>Stack trace</summary>
          <pre style={{ fontSize: 10, overflow: 'auto', maxHeight: 200 }}>{err.stack}</pre>
        </details>
      </div>
    </StoppedInPlace>
  );

  // Check if content is very large (just for warning, will still render)
  const isVeryLarge =
    elements.size > WARN_ELEMENTS_THRESHOLD || source.length > WARN_SOURCE_LENGTH_THRESHOLD;
  const shouldRender = !isVeryLarge || forceRender;

  const renderContent = () => {
    debug('[LivePreview] renderContent called:', {
      hasError: !!error,
      hasPreviewComponent: !!PreviewComponent,
      sourceLength: source.length,
      elementsCount: elements.size,
      isLoading,
      isVeryLarge,
      shouldRender,
    });

    if (isLoading) {
      return (
        <div style={styles.loading}>
          <div style={{ textAlign: 'center' }}>
            <div style={{ marginBottom: 6, color: 'var(--paper)' }}>Starting the preview…</div>
            <div style={{ fontSize: 11.5 }}>Loading the SoftN runtime</div>
          </div>
        </div>
      );
    }

    if (error) {
      // The composer refuses a package the app imports but does not declare,
      // naming the manifest line to add. The Builder writes that line from a
      // project setting, so the fix is one click here rather than a trip to
      // the export dialog.
      const missing = undeclaredPythonPackage(error);
      return (
        <div style={styles.error} role="alert">
          <div style={{ fontWeight: 600, marginBottom: 6 }}>The preview could not start</div>
          {error}
          <div style={{ marginTop: 12, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {missing && (
              <button
                type="button"
                className="bl-btn bl-btn-sm bl-btn-primary"
                onClick={() => setPythonPackages([...pythonPackages, missing])}
                data-action="enable-python-package"
              >
                Enable {missing}
              </button>
            )}
            <button
              type="button"
              className="bl-btn bl-btn-sm"
              onClick={() => {
                setError(null);
                setRun((n) => n + 1);
              }}
              data-action="retry-preview"
            >
              Retry preview
            </button>
          </div>
        </div>
      );
    }

    if (!source.trim() && !(projectFormat === 'web' && webHasRuntimeEntry)) {
      return (
        <div style={styles.emptyState}>
          <div>
            <div style={{ fontFamily: 'var(--display)', fontSize: 17, fontWeight: 700, letterSpacing: '-0.02em', color: 'var(--paper)', marginBottom: 6 }}>Nothing to preview yet</div>
            {projectFormat === 'web'
              ? <div>Add HTML to <code>{webEntryPath}</code> in Code to see your page here.</div>
              : <div>This app has no UI file to run. Add <code>ui/main.ui</code> in Files.</div>}
          </div>
        </div>
      );
    }

    // Show warning for very large UIs (500+ elements or 100KB+)
    if (isVeryLarge && !forceRender) {
      return (
        <div style={{ padding: 24, textAlign: 'center' }}>
          <div style={{ fontFamily: 'var(--display)', fontSize: 17, fontWeight: 700, letterSpacing: '-0.02em', marginBottom: 8, color: 'var(--paper)' }}>A large page</div>
          <div style={{ color: 'var(--dim)', marginBottom: 16, fontSize: 13 }}>
            This UI has {elements.size} elements ({source.length.toLocaleString()} characters).
            <br />
            Rendering may be slow or cause memory issues.
          </div>
          <button type="button" className="bl-btn bl-btn-primary" onClick={() => setForceRender(true)} style={{ marginRight: 8 }}>
            Preview anyway
          </button>
          <button
            onClick={() => {
              // Show source as plain text in a new tab (never HTML-interpolated via document.write).
              const blob = new Blob([source], { type: 'text/plain;charset=utf-8' });
              const url = URL.createObjectURL(blob);
              window.open(url, '_blank', 'noopener,noreferrer');
              window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
            }}
            type="button"
            className="bl-btn"
          >
            View source
          </button>
        </div>
      );
    }

    if (projectFormat === 'web' && ContainerComponent) {
      const startKey = `web-${projectId}-${run}`;
      return (
        <DeviceViewport device={device}>
          <PreviewErrorBoundary key={startKey} fallback={renderError}>
            <ContainerComponent
              active={active}
              key={startKey}
              projectId={projectId}
              files={settledContainerFiles}
              themeMode={themeMode}
              declaredPermissions={declaration.declared}
              grantedCapabilities={previewAllowed ? declaration.requested : []}
              onError={(err) => {
                setError(err.message);
              }}
            />
          </PreviewErrorBoundary>
        </DeviceViewport>
      );
    }

    if (PreviewComponent && ThemeProvider && shouldRender) {
      // The canonical parser handles comments. Regex removal also removes
      // comment-looking text inside strings, changing the running program.
      const cleanSource = source;
      debug(
        '[LivePreview] Rendering PreviewComponent with source length:',
        cleanSource.length
      );

      const loadingFallback = (
        <div style={{ padding: 24, textAlign: 'center', color: 'var(--dim)' }}>
          <div style={{ marginBottom: 8 }}>Rendering the preview…</div>
          <div style={{ fontSize: 11 }}>Parsing {source.length.toLocaleString()} characters</div>
        </div>
      );

      const errorFallback = (err: Error) => (
        <StoppedInPlace onShown={setFailedInPlace}>
          <div style={styles.error} role="alert">
            <div style={{ fontWeight: 600, marginBottom: 8 }}>The app stopped with an error</div>
            <div style={{ fontFamily: 'var(--mono)', fontSize: 12 }}>{err.message}</div>
          </div>
        </StoppedInPlace>
      );

      // Each start of the app has boundaries of its own, so a restart starts
      // again a page that could not be drawn as well as an engine. An Allow
      // is not a start: the running app is handed its declaration and goes
      // on (a Withhold starts its logic again, with its variables).
      const startKey = `${projectId}-${run}`;
      const preview = (
        <PreviewErrorBoundary key={startKey} fallback={renderError}>
          <PreviewComponent
            key={startKey}
            source={cleanSource}
            loading={loadingFallback}
            error={errorFallback}
            projectId={projectId}
            records={previewRecords}
            assets={previewAssets}
            importResolver={previewState.composition?.importResolver}
            logicBasePath={previewState.composition?.logicBasePath}
            preIncludedLogicPaths={previewState.composition?.preIncludedLogicPaths}
            // A Python app's logic is its modules, not the markup's <logic>
            // block, which the composer leaves empty; without them the preview
            // of a Python app ran nothing at all.
            python={previewState.composition?.python}
            permissionConfig={previewPermissionConfig}
            netFetchHandler={uiBackendBridge?.netFetchHandler}
            onUpdate={setUpdateNews}
            onLoad={(doc: unknown) => {
              debug('[LivePreview] SoftNRenderer onLoad - document parsed:', doc);
            }}
            onError={(err: Error) => {
              console.error('[LivePreview] SoftNRenderer onError:', err);
            }}
          />
        </PreviewErrorBoundary>
      );

      return (
        <DeviceViewport device={device}>
          <PreviewErrorBoundary key={startKey} fallback={renderError}>
            <ThemeProvider {...previewThemeProps(themeMode)}>{preview}</ThemeProvider>
          </PreviewErrorBoundary>
        </DeviceViewport>
      );
    }

    debug('[LivePreview] Falling back to source display (no PreviewComponent)');
    // Fallback: render a simplified preview based on the generated source
    return (
      <div style={{ padding: 16, fontSize: 14, color: 'var(--dim)' }}>
        <div style={{ marginBottom: 16, fontWeight: 600 }}>Preview (Source)</div>
        <div style={{ marginBottom: 8, fontSize: 12, color: 'var(--dimmer)' }}>
          Elements: {elements.size} | Source: {source.length.toLocaleString()} chars
        </div>
        <div
          style={{
            fontFamily: 'var(--mono)',
            fontSize: 11,
            whiteSpace: 'pre-wrap',
            background: 'var(--ink)',
            padding: 12,
            borderRadius: 8,
            maxHeight: 400,
            overflow: 'auto',
          }}
        >
          {source || 'No components added yet'}
        </div>
      </div>
    );
  };

  return (
    <div style={styles.container} className="bl-live-preview" data-preview-pane={beside ? 'beside' : 'view'}>
      <div style={styles.header} className="bl-preview-header">
        <span style={styles.title}>
          {/* Beside the canvas the button that opened the pane names it, just above. */}
          {!beside && <span className="bl-preview-title">Preview</span>}
          {!error && !isLoading && source.trim() && !stopped && !failedInPlace && !updating && (
            <span style={styles.live} data-preview-live="true">
              <span style={styles.liveDot} aria-hidden="true" />
              Running
            </span>
          )}
          {/* The page has changed and the app shown has not started again yet. */}
          {updating && (
            <span className="bl-badge" data-preview-live="updating">
              Updating
            </span>
          )}
          {!error && !isLoading && source.trim() && (stopped || failedInPlace) && (
            <span className="bl-badge" data-tone="warn" data-preview-live="false">
              Stopped
            </span>
          )}
          {/* The strip has its own way back for a logic that stopped; this is for a failure drawn in the app's place. */}
          {!error && !isLoading && source.trim() && failedInPlace && !stopped && (
            <button type="button" className="bl-btn bl-btn-sm" data-action="restart-preview" onClick={() => setRun((n) => n + 1)}>
              Restart preview
            </button>
          )}
        </span>
        <div style={styles.controls}>
          {!beside && device !== 'responsive' && (
            <span style={styles.size} className="bl-preview-size" aria-hidden="true">
              {deviceDimensions[device].width} × {deviceDimensions[device].height}
            </span>
          )}
          <div className="bl-seg" role="group" aria-label="Preview device">
            {devices.map((d) => (
              <button
                key={d}
                type="button"
                aria-pressed={device === d}
                title={d === 'responsive' ? 'Fit to the workspace at actual size' : `${deviceLabels[d]}, ${deviceDimensions[d].width} × ${deviceDimensions[d].height}`}
                onClick={() => setDevice(d)}
              >
                {deviceLabels[d]}
              </button>
            ))}
          </div>
        </div>
      </div>
      <PreviewProblems key={projectId} run={run} onRestart={() => setRun((n) => n + 1)} onStopped={setStopped} />
      {sourceInfo && <div style={styles.infoBanner}>{sourceInfo}</div>}
      {/* The newest change, when it is news: kept back for a problem, or a
          start that could not keep what the app held. */}
      {(heldError || updateNews?.outcome === 'kept') && (
        <div style={styles.infoBanner} role="status" data-preview-update="kept">
          The newest change has a problem, so this is the last version that worked. {heldError ?? updateNews?.problem}
        </div>
      )}
      {!heldError && updateNews?.outcome === 'restarted' && updateNews.carried === false && updateNews.reason && (
        <div style={styles.infoBanner} role="status" data-preview-update="restarted">
          The app was started again. {updateNews.reason}{' '}
          <button type="button" className="bl-btn bl-btn-sm" onClick={() => setUpdateNews(null)}>
            Dismiss
          </button>
        </div>
      )}
      {collections.length > 0 && <div style={styles.infoBanner}>Try your app here. Records you add in the preview are thrown away when you leave it; the app’s saved records are edited in Data.</div>}
      {declaration.requested.length > 0 && (
        <div style={styles.infoBanner} role="note" data-preview-capabilities={previewAllowed ? 'allowed' : 'withheld'}>
          {previewAllowed ? (
            <>
              Allowed in this preview: {declaration.requested.join(', ')}, until the app’s permissions change.{' '}
              <button type="button" className="bl-btn bl-btn-sm" onClick={() => setAllowedKey(null)}>
                Withhold again
              </button>
            </>
          ) : (
            <>
              This app asks for {declaration.requested.join(', ')}. {declaration.requested.length === 1 ? 'It is' : 'They are'} withheld here until you allow{' '}
              {declaration.requested.length === 1 ? 'it' : 'them'}, as the runtime asks first.{' '}
              <button type="button" className="bl-btn bl-btn-sm bl-btn-primary" onClick={() => setAllowedKey(declaration.key)}>
                Allow in preview
              </button>
            </>
          )}
        </div>
      )}

      <div style={styles.previewWrapper}>
        <div
          style={{
            ...styles.previewFrame,
            width: '100%',
            maxWidth: '100%',
            height: '100%',
          }}
        >
          <div style={styles.previewContent}>{renderContent()}</div>
        </div>
      </div>
    </div>
  );
}
