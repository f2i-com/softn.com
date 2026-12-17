import React, { useState, useMemo, useEffect, useCallback, useRef } from 'react';
import { useAIStore, useWorkspaceStore, useVFSStore } from '../../stores';
import { gameEditorOpen } from '../../stores/gameEditor';
import { Icon } from '../common/Icon';
import { declarePythonPackage, getBundleEntryPath, MAIN_PAGE_PATH, resolveActivePreviewPath, resolveManifest, undeclaredPythonPackage } from '../../lib/studioProject';
import { createEphemeralXDBScope, type AppUpdateResult, type SoftNRendererProps, type XDBService } from '@softn/core/authoring';
import { hostedContainerOptions } from '@softn/runtime-shell/containerHost';
import { createUiBackendBridge, hasEmbeddedBackend } from '@softn/runtime-shell/uiBackendBridge';
import { webPreviewEntries } from '@softn/editor-shared/prepareWebSource';
import { containerSource } from '../../lib/containerSource';
import type { DevicePreset, ValidationError, VFSFile } from '../../types/studio';
import { PreviewError } from './PreviewError';
import { PAGE_PARSE, pageAndImports, pageParseProblems } from '../../lib/pageDiagnostics';
import { describeProblem, isSyntaxError, LOGIC_SYNTAX, logicSyntaxProblems } from '../../lib/logicCheck';
import type { ThemeProviderProps } from '@softn/components';
import { createPreviewAssetResolver } from '../../lib/previewAssets';
import { previewDeclaration, previewPermissionConfig } from '../../lib/previewPermissions';
import { CodeFile, FileEditor } from './FileEditor';
import { useEditStore } from '../../stores/editStore';
import { beginHandEdit, confirmLeaveDraft, confirmShowing, handEditRefusal } from '../../lib/handEdit';
import { askAgentToFix } from '../../lib/agentOrchestrator';
import { listenToConsoleErrors, notePreviewFault, readAppFault, readAppLog, type AppFault } from '../../lib/previewFaults';
import { MediaView, mediaKindFor } from './MediaView';
import { isLogicPath, isPagePath, pageScriptToEdit, projectContainerMode } from '../../lib/sourceKinds';
import {
  buildPreviewXDBState,
  composePreviewProject,
  previewDataKey,
  declaredThemeMode,
  replacePreviewXDBCollections,
  stripTemplateComments,
  previewLinkTarget,
  forgetPreviewScriptStorage,
  sweepPersistedPreviewStores,
} from '../../lib/previewProject';
import { onPreviewRestart } from '../../lib/previewRestart';

/**
 * The files the preview renders. While an agent run is writing, a burst of
 * steps would remount the app once per write — each remount reloading its
 * engine — so the preview follows the files at most every `delay` ms, and
 * at least every `maxWait` ms so a long run still shows its progress. With
 * no run, it follows every change at once, as it always has.
 */
export function useSettledFiles<T>(value: T, delay: number, maxWait = 2_000): T {
  const [settled, setSettled] = useState(value);
  const lastFlush = useRef(Date.now());
  useEffect(() => {
    if (delay <= 0) {
      lastFlush.current = Date.now();
      setSettled(value);
      return;
    }
    const wait = Math.max(0, Math.min(delay, maxWait - (Date.now() - lastFlush.current)));
    const timer = setTimeout(() => {
      lastFlush.current = Date.now();
      setSettled(value);
    }, wait);
    return () => clearTimeout(timer);
  }, [value, delay, maxWait]);
  return delay <= 0 ? value : settled;
}

/**
 * How many different things one run of an app may put in Studio's log. A handler that fails on
 * every keystroke, or thirty times a second in a game's loop, says its one line once; an app
 * with a new complaint each time stops being copied out here.
 */
/**
 * What the web preview is allowed while nothing is: one list, the same on every redraw. A new
 * one each time was passed on to the container, which empties its caches and tells its worker.
 */
const NOTHING_GRANTED: readonly string[] = [];

/** Live preview host for SoftN v2 Web App Containers (`@softn/container`). */
const StudioWebContainerPreview: React.FC<{
  files: Map<string, VFSFile>;
  activePage: string | null;
  theme: 'light' | 'dark' | 'auto';
  declaredPermissions: unknown;
  grantedCapabilities: readonly string[];
  extensionRuntime?: import('@softn/container').ExtensionHostOptions;
  onConsole: (level: 'log' | 'info' | 'warn' | 'error', text: string) => void;
  onError: (err: Error) => void;
}> = ({ files, activePage, theme, declaredPermissions, grantedCapabilities, extensionRuntime, onConsole, onError }) => {
  const hostRef = useRef<HTMLDivElement>(null);
  const handleRef = useRef<import('@softn/container/mount').SoftNContainerHandle | null>(null);
  const [bootStatus, setBootStatus] = useState<string | null>(null);
  // The initial HTML can appear before the worker has installed its event handlers.
  // Keep both pointer and keyboard input out until the startup overlay clears.
  useEffect(() => {
    if (hostRef.current) hostRef.current.inert = !!bootStatus;
  }, [bootStatus]);

  const vfsSource = useMemo(() => containerSource(files), [files]);
  useEffect(() => gameEditorOpen.subscribe(open => handleRef.current?.setActive(!open)), []);

  const onConsoleRef = useRef(onConsole);
  onConsoleRef.current = onConsole;
  const onErrorRef = useRef(onError);
  onErrorRef.current = onError;
  const grantedRef = useRef(grantedCapabilities);
  grantedRef.current = grantedCapabilities;
  const activePageRef = useRef(activePage);
  activePageRef.current = activePage;
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const extensionRuntimeRef = useRef(extensionRuntime);
  extensionRuntimeRef.current = extensionRuntime;

  useEffect(() => {
    const el = hostRef.current;
    if (!el) return;
    let cancelled = false;
    const abortController = new AbortController();
    setBootStatus('Starting container…');

    void (async () => {
      try {
        const [{ mountSoftNContainer }, source] = await Promise.all([import('@softn/container/mount'), webPreviewEntries(vfsSource)]);
        if (cancelled) return;
        const mounted = await mountSoftNContainer(el, {
          source,
          signal: abortController.signal,
          // The build's own folder and core's engine for the Python tiers.
          ...hostedContainerOptions(),
          theme: themeRef.current,
          persistStorage: false,
          extensionRuntime: {
            hostKind: 'softn',
            usageMode: 'personal-noncommercial',
            requireLicenseAcceptance: false,
            ...(extensionRuntimeRef.current ?? {}),
          },
          // Studio asks; what was allowed in this preview is in place before the app's
          // first script runs.
          permissionMode: 'deny',
          initialGrantedCapabilities: grantedRef.current as import('@softn/bundle-format/capabilities').Capability[],
          permissionsOverride: (declaredPermissions ?? undefined) as import('@softn/container/mount').ContainerPermissions | undefined,
          onStatus: (status) => {
            if (!cancelled) {
              setBootStatus(status.phase === 'ready' || status.phase === 'awaiting-license' ? null : status.message || null);
            }
          },
          onConsole: (level, text) => { if (!cancelled) onConsoleRef.current(level, text); },
          onError: (err) => { if (!cancelled) onErrorRef.current(err); },
        });
        if (cancelled) {
          mounted.dispose();
          return;
        }
        handleRef.current = mounted;
        if (gameEditorOpen.getState()) mounted.setActive(false);
        setBootStatus(null);
        mounted.setGrantedCapabilities(grantedRef.current as import('@softn/bundle-format/capabilities').Capability[]);
        mounted.setTheme?.(themeRef.current);
        const initialPage = activePageRef.current;
        if (initialPage && initialPage !== mounted.manifest.main && /\.html?$/i.test(initialPage)) {
          await mounted.navigate(initialPage).catch(() => undefined);
        }
      } catch (err) {
        if (cancelled) return;
        const msg = err instanceof Error ? err.message : String(err);
        setBootStatus(null);
        onErrorRef.current(err instanceof Error ? err : new Error(msg));
      }
    })();

    return () => {
      cancelled = true;
      abortController.abort();
      handleRef.current?.dispose();
      handleRef.current = null;
    };
  }, [vfsSource, declaredPermissions]);

  useEffect(() => {
    handleRef.current?.setTheme?.(theme);
  }, [theme]);

  useEffect(() => {
    handleRef.current?.setGrantedCapabilities(grantedCapabilities as import('@softn/bundle-format/capabilities').Capability[]);
  }, [grantedCapabilities]);

  // A page chosen once the app is up, the main page included: the container opens on the main
  // page (above), and is not opened again for a page, so going back to it is a navigation too.
  useEffect(() => {
    const h = handleRef.current;
    if (h && activePage && /\.html?$/i.test(activePage)) {
      void h.navigate(activePage).catch(() => undefined);
    }
  }, [activePage]);

  // The canvas displays errors beside the host. Keep hostRef mounted so the next
  // source edit can start a fresh container after a failed mount.
  return (
    <div style={{ position: 'relative', width: '100%', height: '100%', flex: '1 1 auto', minHeight: 0 }}>
      <div ref={hostRef} style={{ width: '100%', height: '100%' }} />
      {bootStatus && (
        <div
          role="status"
          aria-live="polite"
          style={{
            position: 'absolute',
            inset: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            background: 'var(--studio-bg, #0f172a)',
            opacity: 0.92,
            color: 'var(--studio-text-dim, #94a3b8)',
            fontSize: 13,
            cursor: 'progress',
          }}
        >
          {bootStatus}
        </div>
      )}
    </div>
  );
};

const APP_LOG_LINES = 12;
/** And how many different lines of its own (console.log, console.warn) a project may put there. */
const APP_PRINT_LINES = 40;

/**
 * The name of the element the previewed app is drawn in, for the theme provider: a side the
 * project declares is written on that element, and Studio's own document keeps Studio's.
 */
const PREVIEW_THEME_BOX = 'studio-preview';

export type CanvasViewMode = 'preview' | 'code';

/** Where the Preview | Code choice is kept: this tab's session, like the rest of the canvas's view state. */
const VIEW_MODE_KEY = 'softn.studio.canvasView.v1';

export function readCanvasViewMode(): CanvasViewMode {
  try {
    return window.sessionStorage.getItem(VIEW_MODE_KEY) === 'code' ? 'code' : 'preview';
  } catch {
    return 'preview';
  }
}

export function writeCanvasViewMode(mode: CanvasViewMode): void {
  try {
    window.sessionStorage.setItem(VIEW_MODE_KEY, mode);
  } catch {
    // Storage can be blocked; the choice then lasts as long as the canvas.
  }
}

/** The widths a page is previewed at: a desktop browser's, a tablet's and a phone's. */
export const DEVICE_WIDTHS: Record<DevicePreset, number> = {
  desktop: 1280,
  tablet: 768,
  mobile: 375,
};

const DEVICE_LABELS: Record<DevicePreset, string> = { desktop: 'Desktop', tablet: 'Tablet', mobile: 'Phone' };
const DEVICE_ICONS: Record<DevicePreset, 'desktop' | 'tablet' | 'mobile'> = { desktop: 'desktop', tablet: 'tablet', mobile: 'mobile' };

/**
 * Desktop | Tablet | Phone: the width the page is previewed at, kept with the project.
 *
 * Each choice is a picture and its word. Where the header has no room for the words they go and
 * the pictures stay (styles/editor.css, the `preview-header` container): the whole switch used
 * to go there, so with a panel open beside the preview there was no way to choose a width.
 */
export function DeviceSwitch({ preset, onChange }: { preset: DevicePreset; onChange: (preset: DevicePreset) => void }): React.ReactElement {
  return (
    <div className="st-view-switch st-device-switch" role="group" aria-label="Preview width">
      {(Object.keys(DEVICE_WIDTHS) as DevicePreset[]).map((id) => (
        <button
          key={id}
          type="button"
          aria-pressed={preset === id}
          // Its name wherever its word is not drawn.
          aria-label={DEVICE_LABELS[id]}
          title={`${DEVICE_LABELS[id]}: ${DEVICE_WIDTHS[id]} px wide`}
          onClick={() => onChange(id)}
        >
          <Icon name={DEVICE_ICONS[id]} size={13} />
          <span className="st-switch-label">{DEVICE_LABELS[id]}</span>
        </button>
      ))}
    </div>
  );
}

/**
 * The check's errors that stop the previewed page from being what was written:
 * logic that does not compile, and a parse error in the page or a page it
 * imports. The renderer draws such a page as best it can and calls it
 * loaded, so "Running" would go on over it; the canvas says this instead.
 */
export function previewBrokenBy(problems: ValidationError[], files: Map<string, VFSFile>, page: string | null): ValidationError | null {
  if (!page) return null;
  const errors = problems.filter((problem) => problem.level === 'error' && (problem.type === LOGIC_SYNTAX || problem.type === PAGE_PARSE));
  if (errors.length === 0) return null;
  const placed = new Set(pageAndImports(files, page));
  return errors.find((problem) => problem.type === LOGIC_SYNTAX || placed.has(problem.file)) ?? null;
}

/**
 * A parse diagnostic the renderer printed, at a line of the page it composed (the page with its
 * imports in place), said at the line of the file it is in, as the problem list says it. Null
 * when it is not a parse diagnostic, or is in no file of the page.
 */
export function placeParseLine(text: string, files: Map<string, VFSFile>, page: string | null): string | null {
  const parsed = /^Parse (error|warning) at line \d+:\d+:\s*([\s\S]*)$/.exec(text);
  if (!parsed || !page) return null;
  const [, severity, message] = parsed;
  const pages = pageAndImports(files, page);
  const own = pageParseProblems(new Map(pages.flatMap((path) => {
    const file = files.get(path);
    return file ? [[path, file] as const] : [];
  })));
  const found = own.find((problem) => problem.level === severity && problem.message.endsWith(message.trim()));
  return found ? `${found.file}${found.line ? `, line ${found.line}` : ''}: ${found.message}` : null;
}

/** The files `include` keeps, by path and content (bytes by version and size): equal while none of them has changed. */
function filesKey(files: Map<string, VFSFile>, include: (path: string) => boolean): string {
  const parts: string[] = [];
  for (const [path, file] of files) {
    if (!include(path)) continue;
    const content = typeof file.content === 'string' ? file.content : `${file.version}\u0000${file.lastModified}\u0000${file.content.byteLength}`;
    parts.push(`${path}\u0000${content}`);
  }
  return parts.sort().join('\u0001');
}

/** Preview | Code, for a file that is both a page and source. */
export function ViewSwitch({ mode, onChange }: { mode: CanvasViewMode; onChange: (mode: CanvasViewMode) => void }): React.ReactElement {
  return (
    <div className="st-view-switch" role="group" aria-label="Show the file as">
      {/* The words give way to the pictures in a header with no room for both, as the device
          switch's do; each button keeps its name. */}
      <button type="button" aria-pressed={mode === 'preview'} aria-label="Preview" title="Preview: the page as it runs" onClick={() => onChange('preview')}>
        <Icon name="eye" size={13} />
        <span className="st-switch-label">Preview</span>
      </button>
      <button type="button" aria-pressed={mode === 'code'} aria-label="Code" title="Code: the file’s source" onClick={() => onChange('code')}>
        <Icon name="code" size={13} />
        <span className="st-switch-label">Code</span>
      </button>
    </div>
  );
}

interface VisualCanvasProps {
  /** The Narrator artifact panel has its own Files view and an external composer. */
  onShowFiles?: () => void;
  onStartBrief?: () => void;
  /** Bring the chat into view, where the canvas and the chat are not on screen together (a phone). */
  onShowChat?: () => void;
}

interface StablePreviewSurfaceProps {
  expanded: boolean;
  /** A phone's layout. The surface draws its bar there as anywhere else (it used to hide it); the frame's shape is the caller's, in `frameStyle`. */
  isMobile: boolean;
  label: string;
  frameStyle: React.CSSProperties;
  chrome: React.ReactNode;
  onClose: () => void;
  children: React.ReactNode;
}

/**
 * The preview child always occupies the same host node. Expanding changes only
 * that host's presentation, so stateful renderers, iframes, media, and games do
 * not restart simply because the user asks for more screen space.
 */
export function StablePreviewSurface({
  expanded,
  label,
  frameStyle,
  chrome,
  onClose,
  children,
}: StablePreviewSurfaceProps): React.ReactElement {
  const surfaceRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!expanded) return;
    const previouslyFocused = document.activeElement as HTMLElement | null;
    closeButtonRef.current?.focus();
    return () => {
      if (previouslyFocused?.isConnected) previouslyFocused.focus();
    };
  }, [expanded]);

  const trapDialogFocus = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (!expanded || event.key !== 'Tab') return;
    const surface = surfaceRef.current;
    if (!surface) return;
    const focusable = Array.from(
      surface.querySelectorAll<HTMLElement>(
        'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
      )
    ).filter(
      (element) => !element.hidden && !element.closest<HTMLElement>('[aria-hidden="true"]')
    );
    if (focusable.length === 0) return;
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <div
      ref={surfaceRef}
      data-softn-preview-surface="true"
      style={{
        ...styles.previewFrame,
        ...frameStyle,
        ...(expanded ? styles.expandedPreviewFrame : {}),
      }}
      role={expanded ? 'dialog' : undefined}
      aria-modal={expanded ? 'true' : undefined}
      aria-label={expanded ? `${label} expanded preview` : undefined}
      onKeyDown={trapDialogFocus}
    >
      {/* The preview's own bar, on a phone as well: it was hidden there, and with it Refresh,
          Reset data and Expand, which a phone then had no way to reach. Its words give way to
          pictures by the room it has (styles/editor.css). */}
      <div
        className="st-preview-bar"
        style={{
          ...styles.previewChrome,
          ...(expanded ? { display: 'none' } : {}),
        }}
        aria-hidden={expanded || undefined}
      >
        {chrome}
      </div>
      <div
        data-softn-preview-content="true"
        style={{
          ...styles.previewContentHost,
          ...(expanded ? styles.expandedContent : {}),
        }}
      >
        {children}
      </div>
      {/* The expanded preview's own bar: a row above the page, never over it. It used to float on
          the page's top corners, where it covered the app's own header and whatever buttons the
          app has there. It comes after the page in this markup, so the page's node is the same
          one whether or not it is expanded (see above), and is drawn first by `order`. */}
      {expanded && (
        <div className="st-preview-expanded-bar" style={styles.expandedBar}>
          <div style={styles.expandedLabel} title={label}>{label}</div>
          <button
            ref={closeButtonRef}
            onClick={onClose}
            style={styles.expandedCloseBtn}
            aria-label="Close expanded preview"
            title="Close expanded preview (Esc)"
          >
            <Icon name="x" size={16} />
            <span>Close</span>
          </button>
        </div>
      )}
    </div>
  );
}

export const VisualCanvas: React.FC<VisualCanvasProps> = ({ onStartBrief, onShowChat, onShowFiles }) => {
  // Each field on its own: taken as the whole store, every line of the log drew the canvas and
  // the running app again, and an app that prints, or a run that works, writes to it all the time.
  const brief = useWorkspaceStore((s) => s.brief);
  const blueprint = useWorkspaceStore((s) => s.blueprint);
  const devicePreset = useWorkspaceStore((s) => s.devicePreset);
  const activePageId = useWorkspaceStore((s) => s.activePageId);
  const activeFilePath = useWorkspaceStore((s) => s.activeFilePath);
  const projectId = useWorkspaceStore((s) => s.projectId);
  const projectName = useWorkspaceStore((s) => s.projectName);
  const setActiveFilePath = useWorkspaceStore((s) => s.setActiveFilePath);
  const setDevicePreset = useWorkspaceStore((s) => s.setDevicePreset);
  const checkProblems = useWorkspaceStore((s) => s.errors);
  const liveFiles = useVFSStore((s) => s.files);
  const agentWriting = useAIStore((s) => s.agentState === 'building');
  const aiConnected = useAIStore((s) => s.providers.some((provider) => provider.id === s.activeProviderId));
  const files = useSettledFiles(liveFiles, agentWriting ? 600 : 0);
  const [activeVFSFile, setActiveVFSFile] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);
  // Whoever replaces the project's files whole asks for the app to be started again
  // (lib/previewRestart.ts): the running app would keep the state of the files it began with.
  useEffect(() => onPreviewRestart(() => setRefreshKey((k) => k + 1)), []);
  const [isExpandedPreview, setIsExpandedPreview] = useState(false);
  const artifactsOnly = Boolean(onShowFiles);
  const [viewMode, setViewModeState] = useState<CanvasViewMode>(() => artifactsOnly ? 'preview' : readCanvasViewMode());
  const setViewMode = useCallback((mode: CanvasViewMode) => {
    // Leaving the code view leaves the editor that may be open in it: a draft that is not
    // saved is asked about first, and the view stays where it is when the answer is no.
    if (mode !== 'code' && !confirmLeaveDraft()) return;
    setViewModeState(mode);
    if (!artifactsOnly) writeCanvasViewMode(mode);
  }, [artifactsOnly]);
  const [PreviewComponent, setPreviewComponent] =
    useState<React.ComponentType<SoftNRendererProps> | null>(null);
  const [ThemeProviderComponent, setThemeProviderComponent] =
    useState<React.ComponentType<ThemeProviderProps> | null>(null);
  const [rendererError, setRendererError] = useState<string | null>(null);
  const [rendererRetry, setRendererRetry] = useState(0);
  const [isMobile, setIsMobile] = useState(false);
  const seededPreviewRef = useRef<{
    xdb: XDBService;
    collections: Set<string>;
  } | null>(null);

  useEffect(() => {
    const check = () => setIsMobile(window.innerWidth < 768);
    check();
    window.addEventListener('resize', check);
    return () => window.removeEventListener('resize', check);
  }, []);

  const pages = blueprint?.pages ?? [];
  const currentPage = pages.find((p) => p.id === activePageId) ?? pages[0];
  const previewAppId = useMemo(() => {
    const base = projectId || projectName || blueprint?.appName || 'softn-preview';
    return `studio-preview-${String(base)
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, '-')}`;
  }, [projectId, projectName, blueprint?.appName]);

  const manifest = resolveManifest(files);
  // What the preview runs the app under (lib/previewPermissions.ts): what it
  // asks for, withheld until it is allowed here, for this project and this
  // declaration of it, and for as long as Studio is open. Kept by its text,
  // so an edit to another file leaves it, and the devices it governs, as
  // they are.
  const permissionFile = files.get('permission.json')?.content;
  const permissionText = typeof permissionFile === 'string' ? permissionFile : undefined;
  const legacyPermissions = JSON.stringify(manifest?.permissions ?? null);
  const declaration = useMemo(
    () => previewDeclaration(permissionText, JSON.parse(legacyPermissions), projectId ?? ''),
    [permissionText, legacyPermissions, projectId]
  );
  const [allowedKey, setAllowedKey] = useState<string | null>(null);
  // An Allow answers the declaration it was given for: another project, or
  // an edit to what this one asks for, is asked about afresh.
  useEffect(() => {
    setAllowedKey((allowed) => (allowed === declaration.key ? allowed : null));
  }, [declaration.key]);
  const previewAllowed = declaration.requested.length > 0 && allowedKey === declaration.key;
  const previewPermissions = useMemo(() => previewPermissionConfig(declaration, allowedKey), [declaration, allowedKey]);
  const manifestPages = Array.isArray(manifest?.pages)
    ? (manifest.pages as Array<Record<string, unknown>>)
    : [];

  const previewWidth = DEVICE_WIDTHS[devicePreset] ?? DEVICE_WIDTHS.desktop;

  const hasFiles = files.size > 0;
  const selectedSurfaceLabel = activeVFSFile
    ? (activeVFSFile.split('/').pop() ?? activeVFSFile)
    : (currentPage?.name ?? 'Preview');

  useEffect(() => {
    const nextPath = resolveActivePreviewPath(files, activeVFSFile, activeFilePath);
    if (nextPath !== activeVFSFile) setActiveVFSFile(nextPath);
  }, [files, activeFilePath, activeVFSFile]);

  // A link in the app to another of its pages shows that page here; see previewLinkTarget.
  const followPreviewLink = useCallback(
    (href: string): boolean => {
      const path = activeVFSFile ? previewLinkTarget(files, activeVFSFile, href) : null;
      if (path !== null && path !== activeVFSFile && confirmShowing(path)) setActiveFilePath(path);
      return true;
    },
    [files, activeVFSFile, setActiveFilePath]
  );

  // Get preview content for the active VFS file
  const previewFileContent = activeVFSFile
    ? (() => {
        const file = files.get(activeVFSFile);
        return file && typeof file.content === 'string' ? file.content : null;
      })()
    : null;

  const activeContent = activeVFSFile ? files.get(activeVFSFile)?.content ?? null : null;

  // Determine if the active file is HTML-renderable
  // A page written as HTML is a page, run as the app runs it; an .html the
  // app keeps among its assets is shown as the file it is.
  const isHtmlFile = activeVFSFile ? /\.(html|htm)$/i.test(activeVFSFile) && !isPagePath(activeVFSFile) : false;
  // Images, audio, video, fonts and PDFs are shown as themselves; so is any
  // other file kept as bytes, with its name, type and size.
  const showsAsMedia = Boolean(
    activeVFSFile && activeContent !== null && (mediaKindFor(activeVFSFile) || typeof activeContent !== 'string'),
  );
  const isManifestFile = activeVFSFile === 'manifest.json';
  const isSoftNUIFile = activeVFSFile ? isPagePath(activeVFSFile) : false;
  const isV2Container = useMemo(() => projectContainerMode(files, brief) === 'web', [files, brief]);
  // A page is both something to look at and source: it gets Preview | Code.
  const canSwitchView = (isSoftNUIFile || isHtmlFile) && previewFileContent !== null;
  const showCode = canSwitchView && viewMode === 'code';
  const entryScript = useMemo(() => {
    if (!isV2Container || !isSoftNUIFile || !activeVFSFile || !previewFileContent) return null;
    return pageScriptToEdit(activeVFSFile, previewFileContent, files);
  }, [isV2Container, isSoftNUIFile, activeVFSFile, previewFileContent, files]);
  const webEntry = isV2Container ? getBundleEntryPath(files) : null;
  const isContainerEntry = Boolean(isV2Container && activeVFSFile && webEntry && activeVFSFile === webEntry);
  const previewWebApp = webEntry ? () => {
    if (!confirmShowing(webEntry)) return;
    setActiveFilePath(webEntry);
    setViewMode('preview');
  } : undefined;

  useEffect(() => {
    if (isV2Container || !hasFiles) return;
    let mounted = true;
    const loadRenderer = async () => {
      try {
        // Registered as the runtimes register them: the start-up set now, and
        // every other component (the light groups, charts, editors, Scene3D
        // and Three.js, the QR reader and its decoder) fetched the first time
        // a page draws it, so a preview loads only what the page uses.
        const [{ registerRuntimeComponents }, theme, renderer] = await Promise.all([
          import('@softn/components/lazy'),
          import('@softn/components/theme'),
          import('@softn/runtime-shell/ClassicPreviewRenderer'),
        ]);
        if (!mounted) return;
        registerRuntimeComponents();
        setThemeProviderComponent(() => theme.ThemeProvider ?? null);
        // The renderer a runtime uses: the page's <data> block binds its collections from the
        // preview's store (seeded below), under the names, filters, order and limits it gives
        // them. The plain renderer was handed every record under its collection's name, which
        // showed a collection read as another name as empty, and ignored filter, sort and limit.
        setPreviewComponent(() => renderer.ClassicPreviewRenderer);
      } catch (error) {
        if (mounted) setRendererError(error instanceof Error ? error.message : 'The preview renderer could not load.');
      }
    };

    loadRenderer();
    return () => {
      mounted = false;
    };
  }, [rendererRetry, isV2Container, hasFiles]);

  // The preview-data reset policy (see previewDataKey in lib/previewProject.ts):
  // the disposable XDB collections are reseeded from source only when an .xdb
  // file changes — its content, its path or its presence — or when the person
  // presses "Reset preview data". This memo used to depend on the whole file
  // map, so a one-character edit to a .ui file threw away every record typed
  // into the preview. `files` is read here on purpose without being a
  // dependency: the key already changes for exactly the edits that should
  // reseed, and `previewDataResets` counts the explicit resets.
  const previewDataKeyValue = useMemo(() => previewDataKey(files), [files]);
  const [previewDataResets, setPreviewDataResets] = useState(0);
  const previewXDBState = useMemo(
    () => buildPreviewXDBState(files),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [previewDataKeyValue, previewDataResets]
  );
  // The records go into the preview's store (below) and nowhere else: the page reads them
  // through its <data> block, as it does when the app runs. They used to be handed to the
  // page as well, every collection under its own name, so a page that declared none still
  // drew its rows here and was empty everywhere else.

  // The preview's records live in a store of its own, in memory, one for each project: made
  // when the project opens here and let go when it closes, as the Builder's preview and the
  // agent's check keep theirs. It was the browser's localStorage under the project's id, so
  // what the app wrote in the preview stayed after Studio closed (the collections the app made
  // itself were never cleared at all), counted against the storage every app's records share,
  // and outlived the project. The page runs under the store's own id, which is how its <data>
  // block and its script's `db` find the store, and what its script keeps in localStorage
  // under that id goes with the store. Made in an effect, which StrictMode runs twice, and the
  // page is drawn once it is there.
  const [previewStore, setPreviewStore] = useState<ReturnType<typeof createEphemeralXDBScope> | null>(null);
  useEffect(() => {
    if (isV2Container || !hasFiles) {
      setPreviewStore(null);
      return;
    }
    sweepPersistedPreviewStores();
    const store = createEphemeralXDBScope();
    setPreviewStore(store);
    return () => {
      store.dispose();
      forgetPreviewScriptStorage(store.appId);
      setPreviewStore((current) => (current === store ? null : current));
    };
  }, [previewAppId, isV2Container, hasFiles]);

  useEffect(() => {
    if (!previewStore) return;
    const { xdb } = previewStore;
    let disposed = false;
    void xdb.isReady
      .then(() => {
        if (disposed) return;
        const previous = seededPreviewRef.current;
        const previousCollections = previous?.xdb === xdb ? previous.collections : [];
        replacePreviewXDBCollections(xdb, previewXDBState, previousCollections);
        seededPreviewRef.current = { xdb, collections: new Set(previewXDBState.collections) };
      })
      .catch(() => {
        // Without the store the page has no records, here as in a runtime without one.
      });

    return () => {
      disposed = true;
    };
  }, [previewStore, previewXDBState]);

  // An asset is found from the page that names it; with no page open, from the app's main page.
  //
  // The asset resolver and the logic's import resolver (below) are made again only when what
  // they read changes: the files that are neither pages nor logic, and the logic files. A new
  // asset resolver made every asset's blob URL again on every edit. A new import resolver starts
  // the app again, and one made beside an edited page made the renderer parse and run the page
  // as it was before the edit first, then as it is: its parse errors were printed twice, and its
  // logic loaded twice.
  const assetKey = useMemo(() => filesKey(files, (path) => !isPagePath(path) && !isLogicPath(path)), [files]);
  const resolveAssetUrl = useMemo(
    () => createPreviewAssetResolver(files, activeVFSFile ?? getBundleEntryPath(files) ?? MAIN_PAGE_PATH),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `files` is read through assetKey: see above
    [assetKey, activeVFSFile]
  );

  const previewStoreHasEmbeddedBackend = !isV2Container && hasEmbeddedBackend(manifest);
  const backendFilesKey = useMemo(
    () => (previewStoreHasEmbeddedBackend ? filesKey(files, (p) => !p.startsWith('builder/')) : ''),
    [previewStoreHasEmbeddedBackend, files]
  );
  const uiBackendBridge = useMemo(() => {
    if (!previewStoreHasEmbeddedBackend || !manifest) return null;
    const textFiles: Record<string, string> = {};
    const binaryFiles: Record<string, Uint8Array> = {};
    for (const [p, f] of files) {
      if (p.startsWith('builder/')) continue;
      if (typeof f.content === 'string') textFiles[p] = f.content;
      else binaryFiles[p] = f.content;
    }
    return createUiBackendBridge({
      appId: previewAppId,
      manifest,
      textFiles,
      binaryFiles,
      persistStorage: false,
      onConsole: (_level, text) => {
        queueMicrotask(() => useWorkspaceStore.getState().addConsoleOutput('[Backend] ' + text));
      },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [previewStoreHasEmbeddedBackend, previewAppId, backendFilesKey, refreshKey, previewDataResets]);

  useEffect(() => {
    uiBackendBridge?.activate();
    return () => {
      uiBackendBridge?.dispose();
    };
  }, [uiBackendBridge]);

  const rendererFunctions = useMemo<Record<string, (...args: unknown[]) => unknown>>(
    () => ({
      asset: (assetPath: unknown) => resolveAssetUrl(String(assetPath ?? '')),
    }),
    [resolveAssetUrl]
  );

  // The previewed file is composed as the runtime composes a bundle's main,
  // Python logic and all (see composePreviewProject). A composition the
  // runtime would refuse is an error shown in the preview, not a page that
  // renders without the logic Run will then fail on.
  const preview = useMemo(() => {
    if (isV2Container || !isSoftNUIFile || !activeVFSFile || !previewFileContent) return null;
    const result = composePreviewProject(files, activeVFSFile);
    if (!result.ok) return result;
    const { composition } = result;
    // The page as it is written. Quoted paths under assets/ used to be swapped for data: URLs
    // here, which drew a picture named by its bare path (src="assets/logo.png") that no
    // runtime loads; asset() and the asset resolver below are what resolve a bundle file.
    const source = stripTemplateComments(composition.source);
    return { ok: true as const, composition, source };
  }, [isV2Container, isSoftNUIFile, activeVFSFile, previewFileContent, files]);
  // A project that cannot be composed for a moment (a file half written, an
  // include of a page not saved yet) does not take the running app off the
  // canvas: the last composition that worked stays, for the same page and the
  // same start, and the note above it says what is wrong with the newest.
  // Only while the manifest is what it was: a change to what the app needs to
  // run (a Python package it no longer declares) is not a file half written,
  // and is said in the app's place, with its fix, as it always was.
  const manifestFile = files.get('manifest.json')?.content;
  const manifestText = typeof manifestFile === 'string' ? manifestFile : null;
  const lastComposed = useRef<{ file: string | null; start: number; manifest: string | null; preview: Extract<NonNullable<typeof preview>, { ok: true }> } | null>(null);
  if (preview?.ok) lastComposed.current = { file: activeVFSFile, start: refreshKey, manifest: manifestText, preview };
  const heldPreview =
    preview &&
    !preview.ok &&
    lastComposed.current?.file === activeVFSFile &&
    lastComposed.current.start === refreshKey &&
    lastComposed.current.manifest === manifestText
      ? lastComposed.current.preview
      : null;
  const shownPreview = preview?.ok ? preview : heldPreview;
  const softNSource = shownPreview ? shownPreview.source : null;
  const composition = shownPreview ? shownPreview.composition : null;
  const logicKey = useMemo(() => filesKey(files, isLogicPath), [files]);
  const latestImportResolver = composition?.importResolver;
  const importResolver = useMemo(
    () => latestImportResolver,
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new resolver only for new logic files: see resolveAssetUrl
    [logicKey, activeVFSFile, latestImportResolver === undefined]
  );
  const compositionError = preview && !preview.ok ? preview.error : null;
  // What became of the last change to the running app, as its renderer said
  // (core's AppUpdateResult): shown while it is news, which is a version kept
  // back for a problem, and a start that could not keep the app's variables.
  const [previewUpdate, setPreviewUpdate] = useState<{ file: string | null; result: AppUpdateResult } | null>(null);
  const notePreviewUpdate = useCallback(
    (result: AppUpdateResult) => setPreviewUpdate({ file: activeVFSFile, result }),
    [activeVFSFile]
  );
  const updateNews = previewUpdate && previewUpdate.file === activeVFSFile ? previewUpdate.result : null;
  // One refusal has a one-edit fix: a .py file importing a package
  // manifest.json does not declare. The fix is offered where the refusal is
  // shown, and made through the VFS so it is one undoable change.
  const missingPackage = compositionError ? undeclaredPythonPackage(compositionError) : null;
  const enablePackage = useCallback((name: string) => {
    const vfs = useVFSStore.getState();
    const current = vfs.readFile('manifest.json');
    if (typeof current !== 'string') return;
    const next = declarePythonPackage(current, name);
    if (next !== null && next !== current) vfs.updateFile('manifest.json', next, 'user');
  }, []);
  /** The app is mounted and its logic can run, whether the frame shows it or its code. */
  const appMounted = Boolean(!isV2Container && isSoftNUIFile && softNSource && PreviewComponent);
  const containerMounted = Boolean(isV2Container && ((isSoftNUIFile && previewFileContent !== null) || isContainerEntry));

  // One run of the app: this source, since this start. A stop belongs to the run it happened
  // in, so a changed file or a restart is a new run with nothing stopped, and a late line from
  // the run before it is not taken for this one's.
  const webRunFiles = isV2Container ? files : null;
  const run = useMemo(() => ({ source: softNSource, webRunFiles, start: refreshKey, file: activeVFSFile }), [softNSource, webRunFiles, refreshKey, activeVFSFile]);
  const [stop, setStop] = useState<{ run: object; reason: string } | null>(null);
  const stoppedBecause = stop && stop.run === run ? stop.reason : null;

  // What the app prints with console.log and console.warn, copied to Studio's log. Each
  // different line is copied once for as long as this project is on the canvas (a page that
  // logs as it starts would say so again after every edit), and one run of the app may add no
  // more than APP_PRINT_LINES, so an app that logs in a loop fills neither the log nor the
  // saved project. The count is of the run: a page that prints a changing value is copied
  // out again after an edit or a restart, where a count for the whole session left it quiet
  // for good. (The log itself keeps its newest 500 lines whatever is put in it.)
  const printed = useRef<{ project: string | null; said: Set<string>; run: object | null; count: number; full: boolean }>({ project: null, said: new Set(), run: null, count: 0, full: false });
  const logAppLine = useCallback((text: string) => {
    if (printed.current.project !== projectId) printed.current = { project: projectId, said: new Set(), run: null, count: 0, full: false };
    const book = printed.current;
    if (book.run !== run) {
      book.run = run;
      book.count = 0;
      book.full = false;
      // What was said is remembered so as not to be said twice, and not without end.
      if (book.said.size > APP_PRINT_LINES * 10) book.said.clear();
    }
    if (book.full || book.said.has(text)) return;
    const over = book.count >= APP_PRINT_LINES;
    if (over) book.full = true;
    else {
      book.count++;
      book.said.add(text);
    }
    const line = over ? 'More lines from the app are not copied here: the browser’s console has them all.' : text;
    // Later, not now: the app may be printing from inside a render, where a store may not be written.
    queueMicrotask(() => useWorkspaceStore.getState().addConsoleOutput('[App] ' + line));
  }, [projectId, run]);

  // The files and the page a parse line printed now is about, for the listener below, which is
  // not made again for every change of them.
  const placing = useRef({ files, page: activeVFSFile });
  placing.current = { files, page: activeVFSFile };
  // The parse lines put in the log, with the files they were about: the same error, printed
  // again for the same files (by another page that imports the broken one, or a restart), is
  // in the log once. An edit that leaves it there says it again.
  const parseLogged = useRef<{ files: Map<string, VFSFile> | null; said: Set<string> }>({ files: null, said: new Set() });

  // What the app's logic reports goes to the browser's console and nowhere else, so it is
  // listened for while an app is mounted (lib/previewFaults.ts): each thing it says once to
  // Studio's log and to the agent's next run, and a stop to the frame, which says so.
  useEffect(() => {
    if (!appMounted) return;
    let listening = true;
    const said = new Set<string>();
    const stopListening = listenToConsoleErrors((args, level) => {
      if (!listening) return;
      if (level !== 'error') {
        // What the app itself printed: to the log, and not to the AI.
        const line = readAppLog(args, level);
        if (line !== null) logAppLine(line);
        return;
      }
      const raw = readAppFault(args);
      if (!raw) return;
      const report = (fault: AppFault) => {
        if (!listening) return;
        if (fault.text && !said.has(fault.text) && said.size < APP_LOG_LINES) {
          said.add(fault.text);
          useWorkspaceStore.getState().addConsoleOutput(`[App] ${fault.text}`);
          notePreviewFault(projectId, fault);
        }
        if (fault.stopped) setStop((was) => (was && was.run === run ? was : { run, reason: fault.text || 'A call in its logic ran until the engine cut it off.' }));
      };
      const { files: current, page } = placing.current;
      // Logic that does not compile is said where the check placed it: the engine names no file,
      // because what it compiles is the app's files joined (lib/logicCheck.ts).
      if (raw.text && isSyntaxError(raw.text)) {
        void logicSyntaxProblems(current).then(
          (problems) => {
            const problem = problems.find((p) => p.type === LOGIC_SYNTAX);
            report(problem ? { ...raw, text: describeProblem(problem) } : raw);
          },
          () => report(raw),
        );
        return;
      }
      // A parse error is said at its file's line, as the problem list says it, not at a line of
      // the composed page; and once for the files it is about.
      const placed = raw.text ? placeParseLine(raw.text, current, page) : null;
      const fault = placed ? { ...raw, text: placed } : raw;
      if (placed) {
        if (parseLogged.current.files !== current) parseLogged.current = { files: current, said: new Set() };
        if (parseLogged.current.said.has(placed)) return;
        parseLogged.current.said.add(placed);
      }
      // Later, not now: the runtime may be reporting from inside a render, where a store may not be written.
      queueMicrotask(() => report(fault));
    });
    return () => {
      listening = false;
      stopListening();
    };
  }, [appMounted, run, projectId, logAppLine]);

  /** A page that does not parse, or logic that does not compile, in what the frame is showing. */
  const brokenBy = useMemo(() => previewBrokenBy(checkProblems, files, isSoftNUIFile ? activeVFSFile : null), [checkProblems, files, isSoftNUIFile, activeVFSFile]);
  /** The app is actually rendering in the frame as written, and answering: the one thing the chrome marks as live. */
  const isLive = Boolean((appMounted || containerMounted) && !showCode && !stoppedBecause && !brokenBy);
  // Narrator starts with a real, empty HTML page. Keep its preview mounted and
  // distinguish it from a broken canvas while Studio is writing the first edit.
  const waitingForFirstPage = artifactsOnly && agentWriting && !showCode && !stoppedBecause && !brokenBy &&
    activeVFSFile === webEntry && files.size === 2 && files.has('manifest.json') && !!previewFileContent &&
    /<body>\s*<main>\s*<\/main>\s*<\/body>/i.test(previewFileContent) &&
    !/<(?:link|style|script)\b|\s(?:style|on\w+)\s*=/i.test(previewFileContent);

  // An .html file of the project is shown from its text (`srcdoc`), never
  // from an address. It was a blob: URL, which has Studio's origin: the
  // frame's sandbox held it inside the frame, but the address opened as a
  // page of its own ("Open Frame in New Tab") ran the file's script as
  // Studio, with the provider keys and every project in reach.
  const htmlPreview = isHtmlFile && previewFileContent ? previewFileContent : null;

  useEffect(() => {
    if (!isExpandedPreview) return;
    const previousOverflow = document.body.style.overflow;
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsExpandedPreview(false);
    };
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', closeOnEscape);
    };
  }, [isExpandedPreview]);

  // Toolbar actions
  const handleToolAction = useCallback((id: string) => {
    switch (id) {
      case 'refresh':
        setRefreshKey((k) => k + 1);
        break;
      case 'newtab':
        setIsExpandedPreview(true);
        break;
      case 'resetdata':
        // Reseed the preview's collections from the .xdb files as they are
        // now; the person asked for it, which is the only other time it happens.
        setPreviewDataResets((n) => n + 1);
        break;
    }
  }, []);

  // A draft whose file has gone from the project keeps its editor on the canvas (lib/handEdit.ts).
  const orphanedDraft = useEditStore((s) => (s.draft && !liveFiles.has(s.draft.path) ? s.draft.path : null));

  const renderPreviewContent = () => {
    if (orphanedDraft) return <FileEditor path={orphanedDraft} onClose={() => {}} />;

    if (isV2Container && (isContainerEntry || (isSoftNUIFile && previewFileContent !== null))) {
      const codeView = activeVFSFile && previewFileContent !== null
        ? <CodeFile path={activeVFSFile} source={previewFileContent} onPreview={previewWebApp} />
        : null;
      const requested = declaration.requested;
      const capabilityNote =
        requested.length > 0 ? (
          <div role="note" style={styles.capabilityNote} data-preview-capabilities={previewAllowed ? 'allowed' : 'withheld'}>
            {previewAllowed ? (
              <>
                Allowed in this preview: {requested.join(', ')}, until the project or its permission.json changes.{' '}
                <button type="button" className="st-btn st-btn-sm" onClick={() => setAllowedKey(null)}>
                  Withhold again
                </button>
              </>
            ) : (
              <>
                This project asks for {requested.join(', ')}. {requested.length === 1 ? 'It is' : 'They are'} withheld here until you allow{' '}
                {requested.length === 1 ? 'it' : 'them'}.{' '}
                <button type="button" className="st-btn st-btn-sm st-btn-primary" onClick={() => setAllowedKey(declaration.key)}>
                  Allow in preview
                </button>
              </>
            )}
          </div>
        ) : null;
      const stopNotice = stoppedBecause ? (
        <div role="alert" className="st-preview-stop-notice" data-preview-stopped="true">
          <p>
            <strong>Container error.</strong> {stoppedBecause}
          </p>
          <div className="st-preview-stop-actions">
            {aiConnected && !artifactsOnly && (
              <button
                type="button"
                className="st-btn st-btn-sm st-btn-primary"
                disabled={agentWriting}
                onClick={() => {
                  if (!askAgentToFix(stoppedBecause)) return;
                  const ws = useWorkspaceStore.getState();
                  if (ws.leftPanel !== 'ai' || !ws.leftPanelExpanded) ws.setLeftPanel('ai');
                  onShowChat?.();
                }}
              >
                Ask the AI to fix it
              </button>
            )}
            <button
              type="button"
              className="st-btn st-btn-sm"
              onClick={() => {
                setStop(null);
                setRefreshKey((k) => k + 1);
              }}
            >
              Restart the preview
            </button>
          </div>
        </div>
      ) : null;
      const declaredMode = declaredThemeMode(manifest);
      const containerTheme = declaredMode === 'dark' || declaredMode === 'light' ? declaredMode : 'auto';
      const rendererStyle = showCode && codeView ? { ...styles.rendererWrap, display: 'none' } : styles.rendererWrap;
      return (
        <>
          {showCode && codeView}
          <div style={rendererStyle}>
            {stopNotice}
            {capabilityNote}
            <StudioWebContainerPreview
              key={`${refreshKey}:${previewDataResets}`}
              files={files}
              activePage={activeVFSFile}
              theme={containerTheme}
              declaredPermissions={declaration.declared}
              grantedCapabilities={previewAllowed ? requested : NOTHING_GRANTED}
              onConsole={(_level, text) => {
                logAppLine(text);
              }}
              onError={(err) => {
                useWorkspaceStore.getState().addConsoleOutput(`[App] ${err.message}`);
                notePreviewFault(projectId, { text: err.message, stopped: true });
                setStop({ run, reason: err.message });
              }}
            />
          </div>
        </>
      );
    }

    if (showsAsMedia && activeVFSFile && activeContent !== null) {
      return <MediaView key={activeVFSFile} path={activeVFSFile} content={activeContent} />;
    }

    if (previewFileContent === null) {
      return (
        <div style={{ ...styles.previewContent, background: 'var(--studio-bg)' }}>
          <div style={styles.previewPlaceholder}>
            <Icon name="eye" size={32} color="var(--studio-border-strong)" />
            <span style={{ fontSize: 13, color: 'var(--studio-text-dim)', marginTop: 8 }}>
              {files.size} file{files.size !== 1 ? 's' : ''} loaded — select a file to preview
            </span>
          </div>
        </div>
      );
    }

    const codeView = activeVFSFile ? <CodeFile path={activeVFSFile} source={previewFileContent} onPreview={previewWebApp} /> : null;

    // Code, for a page whose preview is not running: nothing to keep alive.
    if (showCode && !(isSoftNUIFile && softNSource && PreviewComponent) && htmlPreview === null) {
      return codeView;
    }

    if (isSoftNUIFile && compositionError && !heldPreview) {
      return (
        <div style={styles.previewContent}>
          <div className="st-state-panel" role="alert">
            <h3 className="st-state-title">
              <span className="st-state-mark"><Icon name="alert-circle" size={16} /></span>
              This app cannot be previewed as it stands.
            </h3>
            <p className="st-state-message">{compositionError}</p>
            {missingPackage ? (
              <>
                <p className="st-state-note">
                  The app imports {missingPackage} but manifest.json does not ask for it. Enabling it adds
                  {' '}<code>{missingPackage}</code> to <code>config.python.packages</code>; Undo takes it back out.
                </p>
                <div className="st-state-actions">
                  <button type="button" className="st-btn st-btn-sm st-btn-primary" onClick={() => enablePackage(missingPackage)}>
                    Enable {missingPackage}
                  </button>
                </div>
              </>
            ) : (
              <p className="st-state-note">Run would stop at the same point: the preview composes the app the way the runtime does. Fix the file named above, or ask the AI to.</p>
            )}
            <details>
              <summary>View source</summary>
              <pre style={styles.filePreview}>{previewFileContent}</pre>
            </details>
          </div>
        </div>
      );
    }

    if (isSoftNUIFile && !PreviewComponent) {
      if (!rendererError) {
        return (
          <div style={styles.previewContent}>
            <div className="st-loading" role="status" aria-busy="true">Preparing preview…</div>
          </div>
        );
      }
      return (
        <div style={styles.previewContent}>
          <div className="st-state-panel" role="alert">
            <h3 className="st-state-title">
              <span className="st-state-mark"><Icon name="alert-circle" size={16} /></span>
              Preview could not start.
            </h3>
            <p className="st-state-message">{rendererError}</p>
            <div className="st-state-actions">
              <button
                type="button"
                className="st-btn st-btn-sm"
                onClick={() => { setRendererError(null); setRendererRetry((value) => value + 1); }}
              >
                Retry preview
              </button>
            </div>
            <details>
              <summary>View source</summary>
              <pre style={styles.filePreview}>{previewFileContent}</pre>
            </details>
          </div>
        </div>
      );
    }

    if (isSoftNUIFile && softNSource && PreviewComponent) {
      // What the project asks for is withheld until the person allows it
      // here, as a runtime withholds it until they allow it there: a call to
      // the network, storage or a device fails, and the page's pictures and
      // files from other sites wait. The capabilities are named, with the
      // Allow that grants them to this preview.
      const requested = declaration.requested;
      const capabilityNote =
        requested.length > 0 ? (
          <div role="note" style={styles.capabilityNote} data-preview-capabilities={previewAllowed ? 'allowed' : 'withheld'}>
            {previewAllowed ? (
              <>
                Allowed in this preview: {requested.join(', ')}, until the project or its permission.json changes.{' '}
                <button type="button" className="st-btn st-btn-sm" onClick={() => setAllowedKey(null)}>
                  Withhold again
                </button>
              </>
            ) : (
              <>
                This project asks for {requested.join(', ')}. {requested.length === 1 ? 'It is' : 'They are'} withheld here until you allow{' '}
                {requested.length === 1 ? 'it' : 'them'}: calls to {requested.length === 1 ? 'it' : 'them'} fail, and nothing is fetched from another site.{' '}
                <button type="button" className="st-btn st-btn-sm st-btn-primary" onClick={() => setAllowedKey(declaration.key)}>
                  Allow in preview
                </button>
              </>
            )}
          </div>
        ) : null;
      // The app's logic has stopped: said above the app, which still shows its last state and
      // answers nothing. Restart mounts it again with a fresh engine.
      const stopNotice = stoppedBecause ? (
        <div role="alert" className="st-preview-stop-notice" data-preview-stopped="true">
          <p>
            <strong>This app has stopped.</strong> {stoppedBecause} Fix it in the code, or ask the AI to.
          </p>
          <div className="st-preview-stop-actions">
            {/* Where a provider is connected: the reason, sent as the request the person would have typed. */}
            {aiConnected && !artifactsOnly && (
              <button
                type="button"
                className="st-btn st-btn-sm st-btn-primary"
                disabled={agentWriting}
                title={agentWriting ? 'The AI is working: ask when the run stops.' : undefined}
                onClick={() => {
                  if (!askAgentToFix(stoppedBecause)) return;
                  const ws = useWorkspaceStore.getState();
                  if (ws.leftPanel !== 'ai' || !ws.leftPanelExpanded) ws.setLeftPanel('ai');
                  onShowChat?.();
                }}
              >
                Ask the AI to fix it
              </button>
            )}
            <button type="button" className="st-btn st-btn-sm" onClick={() => setRefreshKey((k) => k + 1)}>
              Restart the preview
            </button>
          </div>
        </div>
      ) : null;
      // What became of the newest change, when it is news: kept back for a
      // problem (the app on the canvas is the last version that worked), or
      // started again without what it held.
      const heldProblem = heldPreview ? compositionError : updateNews?.outcome === 'kept' ? (updateNews.problem ?? null) : null;
      const updateNote = heldProblem ? (
        <div role="status" style={styles.capabilityNote} data-preview-update="kept">
          The newest change has a problem, so this is the last version that worked. {heldProblem}
        </div>
      ) : updateNews?.outcome === 'restarted' && updateNews.carried === false && updateNews.reason ? (
        <div role="status" style={styles.capabilityNote} data-preview-update="restarted">
          The app was started again. {updateNews.reason}{' '}
          <button type="button" className="st-btn st-btn-sm" onClick={() => setPreviewUpdate(null)}>
            Dismiss
          </button>
        </div>
      ) : null;
      // In Code the running app stays mounted, hidden, so switching back
      // finds it as it was rather than restarted.
      const rendererStyle = showCode ? { ...styles.rendererWrap, display: 'none' } : styles.rendererWrap;
      // What the renderer could not draw, titled by what went wrong and placed by the check.
      const previewError = (error: Error) => <PreviewError error={error} problems={checkProblems} page={activeVFSFile} />;
      return ThemeProviderComponent ? (
        <>
          {showCode && codeView}
          <div style={rendererStyle}>
          {stopNotice}
          {capabilityNote}
          {updateNote}
          {/* The app's own box: a side the project declares is written here, under Studio's notices and not on them. */}
          <div data-softn-theme-box={PREVIEW_THEME_BOX} style={styles.themeBox}>
          <ThemeProviderComponent followHost followSystem declaredMode={declaredThemeMode(manifest)} box={PREVIEW_THEME_BOX}>
            {previewStore && (
              <PreviewComponent
                key={`${activeVFSFile}\u0000${refreshKey}`}
                onUpdate={notePreviewUpdate}
                source={softNSource}
                functions={rendererFunctions}
                assetResolver={resolveAssetUrl}
                importResolver={importResolver}
                logicBasePath={composition?.logicBasePath}
                preIncludedLogicPaths={composition?.preIncludedLogicPaths}
                python={composition?.python}
                appId={previewStore.appId}
                xdb={previewStore.xdb}
                permissionConfig={previewPermissions}
                netFetchHandler={uiBackendBridge?.netFetchHandler}
                scriptExecutionMode="main"
                resumeSavedSyncRoom={false}
                failureNotices={false}
                onLink={followPreviewLink}
                error={previewError}
              />
            )}
          </ThemeProviderComponent>
          </div>
          </div>
        </>
      ) : (
        <>
          {showCode && codeView}
          <div style={rendererStyle}>
          {stopNotice}
          {capabilityNote}
          {updateNote}
          {previewStore && (
            <PreviewComponent
              key={`${activeVFSFile}\u0000${refreshKey}`}
              onUpdate={notePreviewUpdate}
              source={softNSource}
              functions={rendererFunctions}
              assetResolver={resolveAssetUrl}
              importResolver={importResolver}
              logicBasePath={composition?.logicBasePath}
              preIncludedLogicPaths={composition?.preIncludedLogicPaths}
              python={composition?.python}
              appId={previewStore.appId}
              xdb={previewStore.xdb}
              permissionConfig={previewPermissions}
              netFetchHandler={uiBackendBridge?.netFetchHandler}
              scriptExecutionMode="main"
              resumeSavedSyncRoom={false}
              failureNotices={false}
              onLink={followPreviewLink}
              error={previewError}
            />
          )}
          </div>
        </>
      );
    }

    if (htmlPreview !== null) {
      // Static-only sandboxed preview for standalone asset HTML files: parse with DOMParser
      // (defeating entity/attribute-splitting bypasses like `http-equiv="&#114;efresh"`), strip
      // active/navigation/prefetch tags (`meta[http-equiv]`, `base`, `link`, `script`, `iframe`,
      // `object`, `embed`), and insert a strict no-egress CSP `<meta>` at the start of `<head>`.
      let hardenedHtmlPreview: string;
      if (typeof DOMParser === 'function') {
        const doc = new DOMParser().parseFromString(htmlPreview, 'text/html');
        doc.querySelectorAll('meta[http-equiv], base, link, script, iframe, object, embed').forEach((el) => el.remove());
        const cspMeta = doc.createElement('meta');
        cspMeta.setAttribute('http-equiv', 'Content-Security-Policy');
        cspMeta.setAttribute(
          'content',
          "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:;"
        );
        doc.head.insertBefore(cspMeta, doc.head.firstChild);
        hardenedHtmlPreview = '<!DOCTYPE html>' + doc.documentElement.outerHTML;
      } else {
        hardenedHtmlPreview =
          '<!DOCTYPE html><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:; font-src data:;" />';
      }
      return (
        <>
          {showCode && codeView}
          <iframe
            key={refreshKey}
            srcDoc={hardenedHtmlPreview}
            style={showCode ? { ...styles.iframe, display: 'none' } : styles.iframe}
            sandbox=""
            title="App Preview"
          />
        </>
      );
    }

    if (isManifestFile) {
      return (
        <div style={styles.codePreviewCard}>
          <div style={styles.manifestSummary}>
            <div style={styles.manifestStat}>
              <span style={styles.manifestLabel}>Bundle</span>
              <strong>{String(manifest?.name ?? 'Imported app')}</strong>
            </div>
            <div style={styles.manifestStat}>
              <span style={styles.manifestLabel}>Entry</span>
              <strong>{String(manifest?.entry ?? manifest?.main ?? 'n/a')}</strong>
            </div>
            <div style={styles.manifestStat}>
              <span style={styles.manifestLabel}>Pages</span>
              <strong>{manifestPages.length}</strong>
            </div>
          </div>
          {codeView}
        </div>
      );
    }

    return codeView;
  };

  return (
    <div className="st-canvas">
      {/* Canvas area */}
      <div
        style={{
          ...styles.canvasArea,
          ...(isMobile ? { padding: 0 } : {}),
          ...(isExpandedPreview ? { zIndex: 1000, overflow: 'visible' } : {}),
        }}
      >
        {hasFiles ? (
          <StablePreviewSurface
            expanded={isExpandedPreview}
            isMobile={isMobile}
            label={selectedSurfaceLabel}
            frameStyle={
              isMobile
                ? { borderRadius: 0, border: 'none', boxShadow: 'none', width: '100%', transition: 'none' }
                : { width: DEVICE_WIDTHS.desktop, maxWidth: '100%' }
            }
            onClose={() => setIsExpandedPreview(false)}
            chrome={
              <div className="st-preview-chrome">
                <div className="st-preview-where">
                  <span className="st-preview-file" title={activeVFSFile ?? undefined}>
                    {activeVFSFile && activeVFSFile.includes('/') && (
                      <span className="dir">{activeVFSFile.slice(0, activeVFSFile.lastIndexOf('/') + 1)}</span>
                    )}
                    {selectedSurfaceLabel}
                  </span>
                  {isLive && !waitingForFirstPage && <span className="st-live">Running</span>}
                  {!showCode && entryScript && !handEditRefusal(entryScript, files.get(entryScript)) && (
                    <button type="button" className="st-btn st-btn-sm st-preview-script" title={`Edit ${entryScript}`}
                      onClick={() => { if (beginHandEdit(entryScript) === null) setActiveFilePath(entryScript); }}>
                      Edit {entryScript.split('/').pop()}
                    </button>
                  )}
                  {appMounted && !showCode && !stoppedBecause && brokenBy && (
                    <span className="st-preview-stopped" title={`${brokenBy.file}${brokenBy.line ? `:${brokenBy.line}` : ''}: ${brokenBy.message}`}>
                      {brokenBy.type === LOGIC_SYNTAX ? 'Does not compile' : 'Does not parse'}
                    </span>
                  )}
                  {stoppedBecause && !showCode && <span className="st-preview-stopped" title={stoppedBecause}>Stopped</span>}
                </div>
                <div style={styles.chromeRight}>
                {/* A phone draws the page at its own width, whichever is chosen: no switch there. */}
                {(isSoftNUIFile || isHtmlFile) && !showCode && !isMobile && <DeviceSwitch preset={devicePreset} onChange={setDevicePreset} />}
                {onShowFiles && <button type="button" className="st-btn st-btn-sm" onClick={onShowFiles}>Files</button>}
                {canSwitchView && <ViewSwitch mode={viewMode} onChange={setViewMode} />}
                {!canSwitchView && previewWebApp && (
                  <button type="button" className="st-btn st-btn-sm" onClick={previewWebApp}>Preview app</button>
                )}
                <div className="st-preview-tools" role="toolbar" aria-label="Preview controls">
                  {[
                    ...(!showCode
                      ? [
                          { id: 'refresh', icon: 'refresh' as const, label: 'Refresh preview' },
                          { id: 'resetdata', icon: 'database' as const, label: 'Reset preview data (reseed from the .xdb files)' },
                        ]
                      : []),
                    { id: 'newtab', icon: 'maximize' as const, label: showCode ? 'Expand view' : 'Expand preview' },
                  ].map((tool) => (
                    <button
                      key={tool.id}
                      type="button"
                      onClick={() => handleToolAction(tool.id)}
                      className="st-icon-btn"
                      title={tool.label}
                      aria-label={tool.label}
                    >
                      <Icon name={tool.icon} size={15} />
                    </button>
                  ))}
                </div>
                </div>
              </div>
            }
          >
            {/* The page at the chosen device's width, the header above it at the frame's: a
                tablet's or a phone's width is the page's, and the controls stay where they are. */}
            <div
              style={!isMobile && !isExpandedPreview && !showCode && devicePreset !== 'desktop' ? { ...styles.surfaceColumn, ...styles.deviceColumn, width: previewWidth } : styles.surfaceColumn}
              data-device={devicePreset}
              className={artifactsOnly ? 'st-artifact-page' : undefined}
            >
              {renderPreviewContent()}
              {waitingForFirstPage && <div role="status" className="st-preview-pending">
                <span aria-hidden="true"><Icon name="layout" size={19} /></span>
                Building the first preview…
              </div>}
            </div>
          </StablePreviewSurface>
        ) : (
          onShowFiles ? <div style={styles.emptyCanvas}>
            <p style={styles.emptyDesc}>Your preview will appear when the first page is ready.</p>
            <button type="button" className="st-btn st-btn-sm" onClick={onShowFiles}>Files</button>
          </div> : <div style={styles.emptyCanvas}>
            <div style={styles.emptyGraphic}>
              <div style={styles.emptyPhone}>
                <div style={styles.emptyPhoneScreen}>
                  <div style={styles.emptyBar} />
                  <div style={{ ...styles.emptyBar, width: '60%', opacity: 0.5 }} />
                  <div style={styles.emptyBlock} />
                  <div style={{ ...styles.emptyBar, width: '40%', opacity: 0.3, marginTop: 8 }} />
                </div>
              </div>
            </div>
            <h3 style={styles.emptyTitle}>No app yet</h3>
            <p style={styles.emptyDesc}>
              Use the AI chat or guided brief to describe your app. The AI will generate and modify
              all files for you.
            </p>
            <div style={styles.emptyActionRow}>
              <button
                onClick={() => useWorkspaceStore.getState().setLeftPanel('ai')}
                style={styles.emptyActionCard}
              >
                <span style={styles.emptyActionKicker}>Fastest start</span>
                <span style={styles.emptyActionTitle}>Open AI chat</span>
              </button>
              {onStartBrief && (
                <button onClick={onStartBrief} style={styles.emptyActionCard}>
                  <span style={styles.emptyActionKicker}>Guided</span>
                  <span style={styles.emptyActionTitle}>Run the brief wizard</span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>

    </div>
  );
};

const styles: Record<string, React.CSSProperties> = {
  canvasArea: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    overflow: 'auto',
    padding: 16,
    position: 'relative',
    zIndex: 1,
    minHeight: 0,
  },
  previewFrame: {
    borderRadius: 12,
    overflow: 'hidden',
    border: '1px solid var(--studio-border-strong)',
    boxShadow: 'var(--studio-shadow)',
    flex: 1,
    minHeight: 0,
    transition: 'width 0.3s ease',
    position: 'relative',
    display: 'flex',
    flexDirection: 'column',
    background: 'var(--studio-bg-elevated)',
  },
  expandedPreviewFrame: {
    position: 'fixed',
    inset: 0,
    zIndex: 999,
    width: '100%',
    maxWidth: 'none',
    height: '100%',
    flex: 'none',
    borderRadius: 0,
    border: 'none',
    boxShadow: 'none',
    background: 'var(--studio-bg-elevated)',
  },
  previewContentHost: {
    minWidth: 0,
    flex: 1,
    minHeight: 0,
    display: 'flex',
    overflow: 'hidden',
    // The app's paint stays in the preview: a `position: fixed` element of a
    // project's, or one with a large z-index, cannot be drawn over Studio.
    contain: 'paint',
    isolation: 'isolate',
    background: 'var(--studio-bg-elevated)',
  },
  capabilityNote: {
    padding: '6px 10px',
    fontSize: 12,
    lineHeight: 1.4,
    color: 'var(--studio-text-muted)',
    background: 'var(--studio-panel)',
    borderBottom: '1px solid var(--studio-border)',
  },
  themeBox: {
    minHeight: '100%',
  },
  rendererWrap: {
    minWidth: 0,
    position: 'relative',
    width: '100%',
    flex: 1,
    minHeight: 0,
    overflow: 'auto',
    background: 'var(--studio-bg-elevated)',
  },
  // A row of the expanded preview's own, above the page: drawn first though it comes last in
  // the markup. On a phone it keeps clear of the notch.
  expandedBar: {
    order: -1,
    flexShrink: 0,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 12,
    minHeight: 44,
    padding: 'max(4px, env(safe-area-inset-top)) max(8px, env(safe-area-inset-right)) 4px max(14px, env(safe-area-inset-left))',
    background: 'var(--studio-bg-elevated)',
    borderBottom: '1px solid var(--studio-border)',
  },
  expandedLabel: {
    minWidth: 0,
    fontFamily: 'var(--studio-mono)',
    fontSize: 13,
    fontWeight: 700,
    color: 'var(--studio-text)',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  expandedCloseBtn: {
    flexShrink: 0,
    minHeight: 36,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    padding: '0 12px 0 10px',
    border: '1px solid var(--studio-border)',
    background: 'var(--studio-panel)',
    color: 'var(--studio-text)',
    borderRadius: 10,
    cursor: 'pointer',
    fontFamily: 'inherit',
    fontSize: 13,
    fontWeight: 600,
  },
  expandedContent: {
    flex: 1,
    minHeight: 0,
    display: 'flex',
    background: 'var(--studio-bg-elevated)',
  },
  previewChrome: {
    // At least this tall: on a touch screen its buttons are a finger's height, which is more.
    minHeight: 42,
    display: 'flex',
    alignItems: 'center',
    // A little above and below, for when the bar's controls go onto a row of their own.
    padding: '3px 6px 3px 14px',
    background: 'var(--studio-bg-elevated)',
    borderBottom: '1px solid var(--studio-border)',
    flexShrink: 0,
  },
  iframe: {
    width: '100%',
    flex: 1,
    border: 'none',
    background: 'var(--studio-bg-elevated)',
    minHeight: 0,
  },
  codePreviewCard: {
    width: '100%',
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
    minHeight: 0,
    background: 'var(--studio-bg-elevated)',
  },
  chromeRight: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
  surfaceColumn: {
    flex: 1,
    minWidth: 0,
    minHeight: 0,
    display: 'flex',
    flexDirection: 'column',
  },
  deviceColumn: {
    flex: '0 1 auto',
    maxWidth: '100%',
    margin: '0 auto',
    borderLeft: '1px solid var(--studio-border)',
    borderRight: '1px solid var(--studio-border)',
  },
  manifestSummary: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
    gap: 10,
    padding: 16,
    borderBottom: '1px solid var(--studio-border)',
    flexShrink: 0,
  },
  manifestStat: {
    padding: 12,
    borderRadius: 14,
    background: 'var(--studio-inset)',
    border: '1px solid var(--studio-border)',
    fontFamily: 'var(--studio-mono)',
    fontSize: 12,
    color: 'var(--studio-text)',
    overflowWrap: 'anywhere',
  },
  manifestLabel: {
    display: 'block',
    fontSize: 10,
    color: 'var(--studio-text-muted)',
    marginBottom: 8,
  },
  previewContent: {
    width: '100%',
    flex: 1,
    minHeight: 0,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'auto',
  },
  previewPlaceholder: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
  },
  filePreview: {
    width: '100%',
    margin: 0,
    padding: 16,
    fontSize: 12,
    lineHeight: 1.6,
    fontFamily: 'var(--studio-mono)',
    whiteSpace: 'pre-wrap',
    wordBreak: 'break-word',
    overflow: 'auto',
  },
  emptyCanvas: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    textAlign: 'center',
    padding: 40,
  },
  emptyGraphic: {
    marginBottom: 24,
  },
  emptyPhone: {
    width: 120,
    height: 200,
    borderRadius: 16,
    border: '2px solid var(--studio-border-strong)',
    padding: 8,
    background: 'var(--studio-inset)',
    boxShadow: 'var(--studio-shadow)',
  },
  emptyPhoneScreen: {
    width: '100%',
    height: '100%',
    borderRadius: 10,
    background: 'var(--studio-surface)',
    padding: 12,
  },
  emptyBar: {
    width: '80%',
    height: 6,
    borderRadius: 3,
    background: 'var(--studio-surface-hover)',
    marginBottom: 6,
  },
  emptyBlock: {
    width: '100%',
    height: 40,
    borderRadius: 6,
    background: 'var(--studio-surface-hover)',
    marginTop: 8,
    marginBottom: 8,
  },
  emptyTitle: {
    fontFamily: 'var(--studio-display)',
    fontSize: 26,
    fontWeight: 800,
    letterSpacing: '-0.03em',
    color: 'var(--studio-text)',
    margin: 0,
  },
  emptyDesc: {
    fontSize: 14,
    color: 'var(--studio-text-muted)',
    lineHeight: 1.6,
    maxWidth: 360,
    marginTop: 10,
  },
  emptyActionRow: {
    display: 'flex',
    gap: 12,
    marginTop: 24,
    flexWrap: 'wrap',
    justifyContent: 'center',
  },
  emptyActionCard: {
    minWidth: 180,
    padding: '14px 16px',
    borderRadius: 16,
    background: 'var(--studio-inset)',
    border: '1px solid var(--studio-border)',
    textAlign: 'left' as const,
    boxShadow: 'var(--studio-shadow)',
    cursor: 'pointer',
    fontFamily: 'inherit',
    transition: 'border-color 0.15s, background 0.15s',
  },
  emptyActionKicker: {
    display: 'block',
    fontSize: 12,
    fontWeight: 500,
    color: 'var(--studio-text-dim)',
    marginBottom: 8,
  },
  emptyActionTitle: {
    display: 'block',
    fontFamily: 'var(--studio-display)',
    fontSize: 15,
    fontWeight: 700,
    letterSpacing: '-0.02em',
    color: 'var(--studio-text)',
  },
};
