/**
 * SoftN Builder - Main Application
 */

import React, { lazy, Suspense, useState, useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { ProductBar } from '@softn/brand';
import { createStarterApp, type StarterApp, type StarterFile } from '@softn/editor-shared/webStarters';
import { StatusBar } from './components/StatusBar';
import { AssetView } from './components/files/AssetView';
import { Sheet } from './components/Sheet';
import { GameEditorDialog } from '../../shared/GameEditorDialog';
import { Toolbar } from './components/toolbar/Toolbar';
import { ExportDialog } from './components/toolbar/ExportDialog';
import { BuilderPublishDialog } from './components/toolbar/BuilderPublishDialog';
import { ShortcutsDialog } from './components/toolbar/ShortcutsDialog';
import { NewProjectDialog, type NewProjectConfig } from './components/toolbar/NewProjectDialog';
import { StartScreen } from './components/toolbar/StartScreen';
import { LogicEditor } from './components/editor/LogicEditor';
import { ExtraFileEditor } from './components/editor/ExtraFileEditor';
import { SourceView } from './components/editor/SourceView';
import { LivePreview } from './components/preview/LivePreview';
import { replaceQuestion, useDeviceCopyStore } from './stores/deviceCopyStore';
import { ensureUiRuntimeRegistered } from './utils/uiRuntimeLoader';
import { FileNavigator, FileTabs } from './components/files';
import { useCanvasStore } from './stores/canvasStore';
import { useProjectStore } from './stores/projectStore';
import { useFilesStore } from './stores/filesStore';
import { openBundleFile, readBundleFile, loadBundle, OpenDesigner, type LoadedBundle } from './utils/bundleLoader';
import { AuthoringWorkspace, type EditorLaunch } from '@softn/editor-shared/AuthoringWorkspace';
import {
  commitProjectSnapshot,
  forgetReplacedSession,
  openRemoteBundle,
  storedSession,
  workPutAside,
  prepareProjectSnapshot,
  prepareSessionSnapshot,
  noteOpenedFromLink,
  noteRestoreOffered,
  takeOpenedFromLink,
  SESSION_STORAGE_KEY,
  setAsideUnrestored,
  restoredFromStore,
  type ProjectSnapshot,
  type ViewMode,
} from './utils/openProject';
import { saveProject, saveToHost, sessionNotes, type SaveOutcome } from './utils/saveProject';
import { PRODUCT_URLS } from './utils/siteUrls';
import { forgetDesktopFile, isDesktop, openCompanionUrl, takeOpenedDesktopFile, type BundleFileHandle } from './utils/desktop';
import { ConfirmDialog } from './components/feedback/ConfirmDialog';
import { askConfirm, useConfirmStore } from './utils/confirm';
import { PwaUpdater } from './components/feedback/PwaUpdater';
import { flushSync } from 'react-dom';
import { toast, useNotificationStore } from './stores/notificationStore';
import { debug } from './utils/debug';
import { opensAtStart, useProjectStartup } from './hooks/useProjectStartup';
import { useAfterFirstPaint } from './hooks/useAfterFirstPaint';
import { startFromStudio } from './utils/studioVisit';
import { StudioOrigin } from './components/toolbar/StudioOrigin';
import { useUnsavedChanges } from './hooks/useUnsavedChanges';
import { useRecoveryCopy } from './hooks/useRecoveryCopy';
import { recoveryOf } from './utils/recoveryCopy';
import { SESSION_ASSETS_KEY, fetchAssetsApart, joinStoredSession } from './utils/storedAssets';
import { readLocalStorage } from './utils/safeStorage';
import { useExclusiveAction } from './hooks/useExclusiveAction';
import { useWorkspaceShortcuts } from './hooks/useWorkspaceShortcuts';
import { useActiveFileOnCanvas } from './hooks/useActiveFileOnCanvas';
import { PANEL_WIDTHS, SHEETS_BELOW, canvasWidthWith, useWorkspaceLayout, type PanelId } from './hooks/usePanelsThatFit';
import { flushCanvasToActiveFile, buildProjectBundle } from './utils/buildProjectBundle';
import { connectHostedEditor, isHostedEditor } from '@softn/editor-shared/hostedEditor';
import { useHostedSaveLabel } from '@softn/editor-shared/useHostedSaveLabel';
import { useCompilerOfflineNotice } from '@softn/editor-shared/useCompilerOfflineNotice';
import { pageInHand, viewsFor } from './utils/workspaceViews';
import { startNewProject } from './utils/newProject';
import { closeOpenProject } from './utils/closeProject';
import { CANVAS_BESIDE_PREVIEW, PREVIEW_PANE_MIN, keepLivePreviewChoice, livePreviewChoice, livePreviewWanted, runsBesideCode } from './utils/livePreviewChoice';
import { keepSavedPoint, markUnsaved } from './utils/savedPoint';
import { Glyph } from '../../shared/fileGlyphs';

// The data workspace (SQLite / XDB explorer + visual collections / FormLogic tables designer)
// loads the first time the Data view opens, not with the editor.
const DataWorkspace = lazy(() => import('./components/schema').then((m) => ({ default: m.DataWorkspace })));
// Visual `.ui` canvas and palette panels load only when editing a `.ui` project.
const Canvas = lazy(() => import('./components/canvas/Canvas').then((m) => ({ default: m.Canvas })));
const ComponentPalette = lazy(() => import('./components/panels/ComponentPalette').then((m) => ({ default: m.ComponentPalette })));
const PropertyPanel = lazy(() => import('./components/panels/PropertyPanel').then((m) => ({ default: m.PropertyPanel })));
const TreeView = lazy(() => import('./components/panels/TreeView').then((m) => ({ default: m.TreeView })));
const DataPanel = lazy(() => import('./components/panels/DataPanel').then((m) => ({ default: m.DataPanel })));

const styles: Record<string, React.CSSProperties> = {
  app: {
    height: '100dvh',
    display: 'flex',
    flexDirection: 'column',
    background: 'var(--ink)',
    color: 'var(--paper)',
  },
  // Everything but the status bar, the bar of panels and the dialogs: what goes inert behind a dialog or a sheet.
  shell: {
    flex: 1,
    minHeight: 0,
    display: 'flex',
    flexDirection: 'column',
  },
  main: {
    flex: 1,
    display: 'flex',
    overflow: 'hidden',
    minHeight: 0, // Important for flex scroll
    gap: 8,
    padding: 8,
    background: 'var(--ink)',
  },
  // On a phone the canvas has the screen to its edges: no frame, no gap.
  mainSheets: {
    flex: 1,
    display: 'flex',
    overflow: 'hidden',
    minHeight: 0,
    background: 'var(--ink)',
  },
  centerWithTabs: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
    minWidth: 0, // Allow flex shrinking
    border: '1px solid var(--line-soft)',
    borderRadius: 10,
    background: 'var(--ink-2)',
  },
  codeWithTabs: {
    flex: 1,
    minWidth: 0,
    height: '100%',
    display: 'flex',
    flexDirection: 'column',
  },
  centerTop: {
    flex: 1,
    overflow: 'auto',
    minHeight: 0, // Important for flex scroll
  },
  centerBottom: {
    height: 250,
    flexShrink: 0,
    borderTop: '1px solid var(--line-soft)',
    overflow: 'hidden',
    background: 'var(--ink-2)',
    display: 'flex',
    flexDirection: 'column',
  },
  rightPanelTop: {
    flex: 1,
    minHeight: 0,
    overflow: 'hidden',
  },
  // The hierarchy and the app's data, under Properties: each folds to its
  // heading, and together they never take more than this of the column.
  rightPanelBottom: {
    flexShrink: 0,
    maxHeight: '42%',
    overflow: 'auto',
  },
  designShell: {
    flex: 1,
    minHeight: 0,
    display: 'flex',
    flexDirection: 'column',
  },
  logicDockHeader: {
    height: 34,
    flexShrink: 0,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '0 10px',
    borderBottom: '1px solid var(--line-soft)',
    background: 'var(--ink)',
  },
  emptyFileState: {
    height: '100%',
    padding: 20,
    color: 'var(--dim)',
  },
  emptyFileTitle: {
    fontFamily: 'var(--display)',
    fontSize: 15,
    fontWeight: 700,
    letterSpacing: '-0.02em',
    color: 'var(--paper)',
    marginBottom: 4,
  },
  emptyFileHint: {
    fontSize: 13,
    color: 'var(--dim)',
  },
};

/** The panels a phone opens as sheets, in the order of the bar they are opened from. */
type SheetName = 'components' | 'properties' | 'hierarchy' | 'files' | 'logic';

/** An app with more in its pages than this is told by its files and by running it, not by boxes on a canvas. */
const CANVAS_TELLS_UP_TO = 100_000;

/**
 * Where an opened project starts. On a phone there is room for one thing, and an app is seen
 * before its source is. A large game on the canvas is a page of empty boxes: its code opens.
 */
const firstView = ({ origin, project, files, view }: ProjectSnapshot): ViewMode => {
  if (origin !== 'bundle' || files.kind !== 'bundle') return view;
  const web = project.projectFormat === 'web';
  const large = !web && [...files.uiFiles.values()].reduce((size, file) => size + (file.originalSource?.length ?? 0), 0) > CANVAS_TELLS_UP_TO;
  if (!web && !large) return view;
  return window.innerWidth < SHEETS_BELOW ? 'preview' : web ? view : 'code';
};

/**
 * The logic dock starts open where the window is tall enough to leave the
 * canvas the better part of it: at 900 pixels tall it took 250 of the 720
 * the canvas had, in an editor a person opens to lay a page out.
 */
const LOGIC_OPEN_FROM = 960;

/** How long Close project can be taken back. */
const UNDO_CLOSE_MS = 10_000;

const noProject = (): void => undefined;

/** A save stores the project in this browser too, whatever was said of the copy before. */
function noteKept(outcome: Extract<SaveOutcome, { kind: 'saved' }>): void {
  if (outcome.sessionStored && !outcome.projectChanged && !outcome.stale) {
    useDeviceCopyStore.setState({ copy: outcome.sessionAssets === 'left-out' ? 'partly' : 'saved' });
  }
}

const INERT = { inert: '' } as unknown as React.HTMLAttributes<HTMLElement>;

const DOCK: { name: SheetName; label: string; icon: React.ReactNode }[] = [
  { name: 'components', label: 'Components', icon: <path d="M2.5 2.5h4.5v4.5H2.5zM9 2.5h4.5v4.5H9zM2.5 9h4.5v4.5H2.5zM11.25 9v4.5M9 11.25h4.5" /> },
  { name: 'properties', label: 'Properties', icon: <path d="M2 4.5h7M12 4.5h2M2 11.5h2M7 11.5h7M10.5 3v3M5.5 10v3" /> },
  { name: 'hierarchy', label: 'Hierarchy', icon: <path d="M2.5 3h6M5.5 8h8M5.5 13h8M3.5 3v10" /> },
  { name: 'files', label: 'Files', icon: <path d="M14 12.5a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1h3.5L8 4.5h5a1 1 0 0 1 1 1z" /> },
  { name: 'logic', label: 'Logic', icon: <path d="M5.5 4 2 8l3.5 4M10.5 4 14 8l-3.5 4" /> },
];

/** The window's width, kept as it changes: what the pane beside the canvas is fitted by. */
function useWindowWidth(): number {
  const [width, setWidth] = useState(() => window.innerWidth);
  useEffect(() => {
    const check = () => setWidth(window.innerWidth);
    check();
    window.addEventListener('resize', check);
    return () => window.removeEventListener('resize', check);
  }, []);
  return width;
}

/**
 * What opening a project warned of, where the person can read it: the toast
 * shows the warnings behind "Show all". They went to the console alone, and
 * "Opened with 39 warning(s)" said nothing anybody could act on.
 */
function sayOpenedWithWarnings(warnings: readonly string[]): void {
  if (warnings.length === 0) return;
  console.warn('[App] Opened with warnings:', warnings);
  toast.warning(`Opened with ${warnings.length} ${warnings.length === 1 ? 'warning' : 'warnings'}`, [...warnings]);
}

function hasGameFiles(files: Iterable<{ path: string }>) {
  const paths = new Set(Array.from(files, file => file.path));
  return paths.has('scene.json') && paths.has('sdk.js') && paths.has('game.js') !== paths.has('game.ts');
}

function App() {
  useCompilerOfflineNotice('builder', toast.success);
  useUnsavedChanges();
  const hostSaveLabel = useHostedSaveLabel();
  const [view, setView] = useState<ViewMode>('design');
  // What the work area shows: the open project; the choices, when nothing has
  // been opened or made yet; or that a project is on its way. The project the
  // stores hold is a blank one until then, and used to be shown as if it were
  // somebody's. An edit makes it theirs, however it was made.
  const [place, setPlace] = useState<'project' | 'choices' | 'opening'>(() => isHostedEditor() ? 'project' : opensAtStart() ? 'opening' : 'choices');
  const edited = useProjectStore((state) => state.isDirty);
  const shown = edited ? 'project' : place;
  const projectShown = shown === 'project';
  // Work of the last visit that is still kept, and is not what is open: a link was followed over it, or it was put aside for another project.
  const earlier = useMemo(() => {
    if (shown !== 'choices') return null;
    const stored = storedSession();
    return stored ? { name: stored.name, back: (): string | null => stored.raw } : workPutAside();
  }, [shown]);
  // And it stays theirs once it is saved.
  useEffect(() => {
    if (edited) setPlace('project');
  }, [edited]);
  // The choice pressed is gone once its project is here: the focus goes on to the work area, not to the page's top.
  useEffect(() => {
    if (projectShown && document.activeElement === document.body) document.getElementById('builder-workspace')?.focus({ preventScroll: true });
  }, [projectShown]);
  // The project is kept in this browser as it is worked on, for the next visit to go on with. A
  // draft edited inside FormLogic is kept there, and has no copy here.
  useRecoveryCopy(view, !isHostedEditor(), projectShown);
  // The canvas keeps the room a page needs, and the panels share what is over:
  // all three beside it in a wide window, one of them at a time in a narrow
  // one, and on a phone none, each a sheet opened over the canvas
  // (hooks/usePanelsThatFit.ts).
  const { mode: layoutMode, open: panelOpen, setOpen: setPanelOpen } = useWorkspaceLayout();
  // A web project has one sidebar. The canvas's three-panel fitting rules apply to .ui projects.
  const [webFilesOpen, setWebFilesOpen] = useState(true);
  const sheets = layoutMode === 'sheets';
  const [sheet, setSheet] = useState<SheetName | null>(null);
  const webFilesButton = useRef<HTMLButtonElement>(null);
  const closeSheet = useCallback(() => {
    setSheet(null);
    // This button is inside the inert workspace. Restore it after the dialog has closed.
    if (webFilesButton.current) requestAnimationFrame(() => webFilesButton.current?.focus());
  }, []);
  // A window that has widened has its panels beside the canvas again.
  useEffect(() => {
    if (!sheets) setSheet(null);
  }, [sheets]);
  const windowWidth = useWindowWidth();
  // From the empty page's own sentence: the panel opens with the focus in
  // its search, which is where a component is looked for. Not on a phone,
  // where the focus would bring the keyboard up over the list.
  const showComponents = useCallback(() => {
    if (sheets) {
      setSheet('components');
      return;
    }
    setPanelOpen('components', true);
    requestAnimationFrame(() => document.querySelector<HTMLElement>('[aria-label="Search components"]')?.focus());
  }, [sheets, setPanelOpen]);
  const [dockLogic, setDockLogic] = useState(() => window.innerHeight >= LOGIC_OPEN_FROM);
  // The app running beside the canvas, in Design (components/preview/LivePreview.tsx).
  const [besidePreview, setBesidePreview] = useState(false);
  // And beside a web project's code, where it is shown until it is put away.
  const [webPreview, setWebPreview] = useState(livePreviewChoice);
  const painted = useAfterFirstPaint();
  const [foldHierarchy, setFoldHierarchy] = useState(false);
  const [foldData, setFoldData] = useState(true);
  const [showExportDialog, setShowExportDialog] = useState(false);
  const [exportInitialAction, setExportInitialAction] = useState<'run' | null>(null);
  const [showPublishDialog, setShowPublishDialog] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [showNewProjectDialog, setShowNewProjectDialog] = useState(false);
  const gameEnabled = !isHostedEditor() && !isDesktop();
  const gameName = useProjectStore(state => state.name);
  const hasGame = useFilesStore(state => hasGameFiles(state.logicFiles.values()));
  const [gameOpen, setGameOpen] = useState(false);
  const [designer, setDesigner] = useState<EditorLaunch>();

  const fileHandleRef = useRef<BundleFileHandle | null>(null);
  /** The file Save writes, or none: the toolbar says when it is behind. */
  const keepHandle = useCallback((handle: BundleFileHandle | null) => {
    fileHandleRef.current = handle;
    useDeviceCopyStore.setState({ file: handle?.name ?? null });
  }, []);
  /**
   * The remote open in flight, if any. Aborted by every action that replaces
   * the workspace, and on unmount; the generation check in openRemoteBundle
   * is what holds even when a fetch ignores the signal.
   */
  const remoteOpenRef = useRef<AbortController | null>(null);
  /** The part of the page that goes inert behind the export dialog. */
  const shellRef = useRef<HTMLDivElement | null>(null);

  /** The project last closed, while it can be had back. */
  const closed = useRef<{ notice: string | undefined; timer: ReturnType<typeof setTimeout> } | null>(null);
  /** It cannot any more: another project has its place, or the time is up. */
  const dropClosed = useCallback(() => {
    if (!closed.current) return;
    clearTimeout(closed.current.timer);
    if (closed.current.notice) useNotificationStore.getState().removeNotification(closed.current.notice);
    closed.current = null;
  }, []);
  useEffect(() => dropClosed, [dropClosed]);
  /** A project is in the workspace, and is what the work area shows. */
  const showProject = useCallback((next: ViewMode) => {
    dropClosed();
    setPlace('project');
    setView(next);
  }, [dropClosed]);

  const openShortcuts = useCallback(() => setShowShortcuts(true), []);
  const creatingFromGeneration = useRef(0);
  const handleCreateNewProject = useCallback((config: NewProjectConfig, starterFiles?: StarterFile[]) => {
    if (useProjectStore.getState().workspaceGeneration !== creatingFromGeneration.current) {
      throw new Error('The open project changed. Close this dialog and choose New again.');
    }
    startNewProject(config, starterFiles);
    keepHandle(null);
    forgetDesktopFile();
    remoteOpenRef.current?.abort();
    forgetReplacedSession();
    // An app that runs already is shown running: beside its code where there is room, alone where there is not.
    showProject(starterFiles && !runsBesideCode(window.innerWidth) ? 'preview' : 'design');
    setShowNewProjectDialog(false);
    toast.success(`Created ${config.name}`);
  }, [showProject, keepHandle]);

  /** One of the finished apps on the start screen, as a project of its own. */
  const startApp = async (starter: StarterApp) => {
    creatingFromGeneration.current = useProjectStore.getState().workspaceGeneration;
    try {
      const files = await createStarterApp(starter.id);
      handleCreateNewProject({
        name: starter.name, description: starter.description, theme: 'system', template: 'blank',
        format: 'web', language: 'javascript', pythonPackages: [],
      }, files);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };
  /** A SoftN page with something on it, opened on the canvas. */
  const startByDragging = () => {
    creatingFromGeneration.current = useProjectStore.getState().workspaceGeneration;
    handleCreateNewProject({ name: 'Untitled App', description: '', theme: 'system', template: 'dashboard', language: 'javascript', pythonPackages: [] });
    // What is dragged is in Components, which a narrower window has at its rail.
    if (!sheets) setPanelOpen('components', true);
  };

  const createGame = (snapshot: ProjectSnapshot) => {
    if (useProjectStore.getState().workspaceGeneration !== creatingFromGeneration.current) {
      throw new Error('The open project changed. Close this dialog and choose New again.');
    }
    commitProjectSnapshot(snapshot);
    remoteOpenRef.current?.abort();
    keepHandle(null);
    forgetDesktopFile();
    forgetReplacedSession();
    showProject('design');
    setShowNewProjectDialog(false);
    setGameOpen(true);
  };
  const startGame = async () => {
    creatingFromGeneration.current = useProjectStore.getState().workspaceGeneration;
    try {
      const { newGameSnapshot } = await import('./utils/gameProject');
      createGame(newGameSnapshot('Maple Shrine', 'grove', 'js'));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    }
  };

  const prepareGame = async () => {
    const { workspaceGeneration } = useProjectStore.getState();
    const { prepareGameEdit } = await import('./utils/gameProject');
    if (workspaceGeneration !== useProjectStore.getState().workspaceGeneration) {
      throw new Error('The open project changed. Close this dialog and reopen Game Studio.');
    }
    return prepareGameEdit(snapshot => {
      commitProjectSnapshot(snapshot);
      markUnsaved();
      setView('preview');
    });
  };

  const handleClose = useCallback(async () => {
    const { name, isDirty, workspaceGeneration } = useProjectStore.getState();
    if (isDirty) {
      const { message, ...words } = replaceQuestion(name, 'close');
      if (!(await askConfirm(message, { ...words, danger: true }))) return;
      // The answer is for the project it was asked about.
      if (useProjectStore.getState().workspaceGeneration !== workspaceGeneration) return;
    }
    remoteOpenRef.current?.abort();
    dropClosed();
    const handle = fileHandleRef.current;
    const reopen = closeOpenProject();
    keepHandle(null);
    // In one drawing with the stores' change: the empty project is not shown for a moment between.
    flushSync(() => {
      setSheet(null);
      setPlace('choices');
    });
    const notices = useNotificationStore.getState();
    notices.addNotification({
      type: 'info', message: `Closed ${name}`, duration: UNDO_CLOSE_MS,
      action: {
        label: 'Undo',
        onClick: () => {
          // Not over a project opened since: its opening took this notice away.
          if (!closed.current) return;
          keepHandle(handle);
          reopen(() => flushSync(() => showProject(view)));
        },
      },
    });
    closed.current = {
      notice: useNotificationStore.getState().notifications.at(-1)?.id,
      timer: setTimeout(() => {
        closed.current = null;
        // On the desktop its file could still be written until now, for Undo to give back.
        forgetDesktopFile();
      }, UNDO_CLOSE_MS),
    };
  }, [view, dropClosed, showProject, keepHandle]);

  const handleNew = useCallback(async () => {
    const { name, isDirty } = useProjectStore.getState();
    if (isDirty) {
      const { message, ...words } = replaceQuestion(name, 'replace');
      if (!(await askConfirm(message, { ...words, danger: true }))) return;
    }
    creatingFromGeneration.current = useProjectStore.getState().workspaceGeneration;
    setShowNewProjectDialog(true);
  }, []);

  /**
   * Put a validated candidate in the workspace, replacing whatever is there.
   * The file picker, a `?open=` link and the session restore all end here.
   * Asking about unsaved work is the caller's. Everything the candidate
   * needs was decoded and checked before this is called (utils/openProject.ts);
   * the commit itself puts every store back if any step fails.
   */
  const applySnapshot = useCallback((snapshot: ProjectSnapshot) => {
    remoteOpenRef.current?.abort();
    keepHandle(null);
    commitProjectSnapshot(snapshot);
    showProject(firstView(snapshot));

    sayOpenedWithWarnings(snapshot.warnings);
    toast.success(snapshot.origin === 'session' ? `Here is ${snapshot.project.name}, as you left it` : `Opened ${snapshot.project.name}`);
    debug(`[App] Opened: ${snapshot.label}`);
  }, [showProject, keepHandle]);

  const openWith = useCallback(async (choose: () => Promise<LoadedBundle | null>) => {
    try {
      // The picker first, then the question: a cancelled picker asks nothing.
      const bundle = await choose();
      if (!bundle) return;
      // Decoded and checked before the question, so a bundle that cannot be
      // opened never costs the current project a confirmation.
      const snapshot = prepareProjectSnapshot(bundle);
      if (useProjectStore.getState().isDirty) {
        const { name, workspaceGeneration: generation } = useProjectStore.getState();
        const { message, ...words } = replaceQuestion(name, 'replace');
        if (!(await askConfirm(message, { ...words, danger: true }))) return;
        // The answer is for the project it was asked about.
        if (useProjectStore.getState().workspaceGeneration !== generation) return;
      }
      // On the desktop the file it came from becomes the one Save writes,
      // and the one before it cannot be written, before its code can run.
      if (bundle.sourceHandle) await takeOpenedDesktopFile(bundle.sourceHandle);
      applySnapshot(snapshot);
      keepHandle(bundle.sourceHandle ?? null);
      if (!isHostedEditor() && !isDesktop() && snapshot.project.projectFormat === 'web' && snapshot.files.kind === 'bundle') {
        if (hasGameFiles(snapshot.files.logicFiles.values())) setGameOpen(true);
      }
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return;
      if (e instanceof OpenDesigner && !isHostedEditor()) {
        setDesigner({ project: e.project, retained: e.retained });
        return;
      }
      console.error('[App] Failed to open file:', e);
      toast.error(`Failed to open file: ${e instanceof Error ? e.message : 'Unknown error'}`);
    }
  }, [applySnapshot, keepHandle]);
  const handleOpen = useCallback(() => openWith(openBundleFile), [openWith]);
  const handleDrop = useCallback((file: File) => openWith(async () => loadBundle(await readBundleFile(file))), [openWith]);

  /**
   * What the page does first: a `?open=` link, or the offer to restore the
   * last locally saved session. One decision, made once, in
   * utils/openProject.ts (startupAction): the link wins, and the session
   * stays stored for a plain launch.
   *
   * The remote open is bound to the workspace generation it started in and
   * aborted by anything that replaces the workspace, so a slow response
   * cannot land on a project opened or edited in the meantime.
   */
  const applySnapshotRef = useRef(applySnapshot);
  applySnapshotRef.current = applySnapshot;
  useEffect(() => connectHostedEditor({
    open: async (bytes, _name, { preview }) => {
      const snapshot = prepareProjectSnapshot(await loadBundle(bytes));
      applySnapshotRef.current(preview ? { ...snapshot, view: 'preview' } : snapshot);
    },
    export: buildProjectBundle,
  }, { projectZip: true }), []);
  /** Go on with the session kept in this browser. False, with what the person is told, when it cannot be. */
  const restoreSession = (raw: string): boolean => {
    const assetsRaw = readLocalStorage(SESSION_ASSETS_KEY);
    let snapshot: ProjectSnapshot;
    try {
      // (inside the catch too: a session this Builder cannot read must not stop it starting)
      snapshot = prepareSessionSnapshot(joinStoredSession(raw, assetsRaw).raw);
    } catch (e) {
      // Kept, with the reason, not deleted: it may be the only copy.
      console.error('[App] The saved session could not be restored:', e);
      toast.error(`The saved session could not be restored. ${setAsideUnrestored(raw, e, assetsRaw)}`);
      return false;
    }
    try {
      applySnapshotRef.current(snapshot);
      restoredFromStore(raw);
      if (recoveryOf(raw)) markUnsaved();
      return true;
    } catch (e) {
      console.error('[App] Failed to restore session:', e);
      toast.error(`Could not restore the session: ${e instanceof Error ? e.message : String(e)}. ${setAsideUnrestored(raw, e, assetsRaw)}`);
      return false;
    }
  };
  // The project the page starts with is in no file and has nothing to lose:
  // an edit undone in it leaves it as clean as it was. Opening or restoring
  // a project holds it against what that project was kept as instead.
  useEffect(() => {
    const project = useProjectStore.getState();
    if (project.revision === 0 && !project.isDirty && project.isAsKept === null) keepSavedPoint();
  }, []);
  useProjectStartup(function start(action): void | (() => void) {
    if (action.kind === 'nothing') {
      setPlace('choices');
      return;
    }
    if (action.kind === 'from-studio') {
      // A project Studio handed over, a reload of the tab that was on one, or a stored session one
      // left (utils/studioVisit.ts). While that is found out, whatever session the store holds is
      // not to be written over: said as it is for a session that is being offered back.
      if (readLocalStorage(SESSION_STORAGE_KEY) !== null) noteRestoreOffered();
      void startFromStudio(action, { apply: (snapshot) => applySnapshotRef.current(snapshot) }).then((arrival) => {
        if (arrival.kind === 'designer') {
          setDesigner({ project: arrival.project, retained: arrival.retained });
          setPlace('choices');
        }
        if (arrival.kind !== 'none' && arrival.kind !== 'failed') return;
        // Nothing of Studio's to open after all (the line over the toolbar says why, when there
        // is a why): the start any other page makes, with its own word about the stored session.
        takeOpenedFromLink();
        start(action.otherwise);
      });
      return;
    }
    if (action.kind === 'refused-link') {
      // A link wins over the restore offer, so a stored session was not offered: as after "Not now",
      // it is set aside before the empty project's first change is written over it.
      noteRestoreOffered();
      toast.error(action.message);
      setPlace('choices');
      return;
    }

    if (action.kind === 'restore-prompt') {
      // The last session is gone on with, with nothing asked. Close project ends it.
      if (!restoreSession(action.raw)) setPlace('choices');
      return;
    }

    const controller = new AbortController();
    remoteOpenRef.current = controller;
    const { url } = action;
    // Said before the link is loaded: one that fails or is declined leaves an empty project, whose
    // first change, like one made while it loads, must not write over the session it found.
    noteOpenedFromLink();
    void openRemoteBundle(url, controller.signal, { remixOf: action.remixOf }).then((outcome) => {
      if (remoteOpenRef.current === controller) remoteOpenRef.current = null;
      if (outcome.kind === 'opened') {
        keepHandle(null);
        // A starter linked from the site opens on its running preview (`&view=preview`).
        showProject(action.view ?? firstView(outcome.snapshot));
        sayOpenedWithWarnings(outcome.snapshot.warnings);
        toast.success(`Opened ${outcome.snapshot.project.name}`);
        return;
      }
      // superseded: quiet — the workspace moved on; declined: the person said no.
      if (outcome.kind === 'superseded') return;
      setPlace((now) => now === 'opening' ? 'choices' : now);
      if (outcome.kind === 'failed') {
        const e = outcome.error;
        if (e instanceof OpenDesigner && !controller.signal.aborted && !isHostedEditor()) {
          setDesigner({ project: e.project, retained: e.retained });
          return;
        }
        toast.error(`Could not open ${'handoffId' in url ? 'the game' : url.pathname}: ${e instanceof Error ? e.message : String(e)}`);
      }
    });
    return () => controller.abort();
  });

  const saveCurrentProject = useCallback(async () => {
    // Hosted in FormLogic (audit SN-04): saved once FormLogic says it took the draft (utils/saveProject.ts).
    const hosted = await saveToHost();
    if (hosted.kind === 'saved') {
      toast.success('Your changes are back in FormLogic.');
      return;
    }
    if (hosted.kind === 'failed') {
      toast.error(hosted.error);
      return;
    }
    if (hosted.kind === 'disconnected') {
      toast.error('FormLogic is not connected. Your changes stay in the editor; try again in a moment.');
      return;
    }
    const outcome = await saveProject({ view, existingHandle: fileHandleRef.current });
    if (outcome.kind === 'cancelled') return;
    if (outcome.kind === 'failed') {
      console.error('[App] Failed to save:', outcome.error);
      toast.error(`Save failed: ${outcome.error instanceof Error ? outcome.error.message : 'Unknown error'}`);
      return;
    }
    // The handle is this project's; a project opened meanwhile must not
    // inherit it and overwrite the file with its own next save.
    if (!outcome.projectChanged) keepHandle(outcome.handle);
    noteKept(outcome);
    const where = outcome.handle ? `Saved in ${outcome.handle.name}` : 'The .softn file is downloaded';
    if (outcome.projectChanged) {
      toast.warning(`${where}: the project that was open before this one.`);
    } else if (outcome.stale) {
      toast.warning(`${where}, without the changes you made meanwhile. Save again to have them in it.`);
    } else {
      toast.success(where);
    }
    if (outcome.sessionAssets === 'left-out' && !outcome.projectChanged) {
      toast.info('The file has all of it. The copy on this device is without its pictures and other files: this browser’s storage is full.');
    }
    for (const note of sessionNotes(outcome)) toast.info(note);
    // A newer copy of the work is already kept, or another project's unsaved work was left where it is: nothing
    // went wrong, and nothing more is said.
    if (!outcome.sessionStored && !outcome.projectChanged && !outcome.sessionSuperseded && !outcome.sessionHeld) {
      // The file is written; only the local recovery copy is missing.
      console.warn('[App] Could not store session for restore:', outcome.sessionError);
      toast.info('The file has all of it. There is no copy on this device: this browser’s storage is full or blocked.');
    }
    debug('[App] Bundle saved to file');
  }, [view, keepHandle]);

  // Export, by the rule a save goes by. Whether it is the project's save or
  // a copy of it depends on where the project is kept, which is known here:
  // the file it was opened from or last saved to, or FormLogic.
  const exportCurrentProject = useCallback(async () => {
    const outcome = await saveProject({ as: 'export', view, existingHandle: fileHandleRef.current, hosted: isHostedEditor() });
    // An export that was the project's save, written by the desktop to a
    // place of its own, is where the next Save goes. As for a save: not for
    // a project opened while it was being written.
    if (outcome.kind === 'saved' && !outcome.copy && !outcome.projectChanged) keepHandle(outcome.handle);
    if (outcome.kind === 'saved') noteKept(outcome);
    return outcome;
  }, [view, keepHandle]);

  const { run: handleSave, isPending: isSaving } = useExclusiveAction(saveCurrentProject);
  const changeView = useCallback((next: ViewMode) => {
    flushCanvasToActiveFile();
    setSheet(null);
    setView(next);
  }, []);
  const confirmOpen = useConfirmStore((state) => state.queue.length > 0);
  const modalOpen = gameOpen || !!designer || showExportDialog || showPublishDialog || showNewProjectDialog || showShortcuts || confirmOpen;

  const handleDownload = useCallback(() => {
    setShowExportDialog(true);
  }, []);

  // The page behind an open dialog is inert while it is open: `inert`
  // removes it from Tab order and the accessibility tree where supported,
  // aria-hidden covers the rest. The dialog itself is a sibling, outside.
  // A layout effect, not a passive one: the dialog's cleanup refocuses the
  // button that opened it, and React runs that cleanup before a passive
  // effect here would have cleared `inert` — so the focus request landed on
  // an element still inside an inert subtree and was dropped on the body.
  // A sheet is a dialog in this: the page under it is out of reach too.
  const behindSomething = modalOpen || sheet !== null;
  useLayoutEffect(() => {
    const shell = shellRef.current;
    if (!shell) return;
    shell.toggleAttribute('inert', behindSomething);
    if (behindSomething) shell.setAttribute('aria-hidden', 'true');
    else shell.removeAttribute('aria-hidden');
  }, [behindSomething]);

  // Sync active file with canvas when file selection changes
  const projectFormat = useProjectStore((state) => state.projectFormat);
  const webProject = projectFormat === 'web';
  const filesOpen = webProject ? webFilesOpen : panelOpen.files;
  const showFiles = useCallback((open: boolean) => {
    if (webProject) setWebFilesOpen(open);
    else setPanelOpen('files', open);
  }, [webProject, setPanelOpen]);
  useEffect(() => {
    if (projectFormat !== 'web') {
      void ensureUiRuntimeRegistered().catch(() => toast.error('Classic components are unavailable. Reconnect and reopen the app to load them.'));
    }
  }, [projectFormat]);
  const activeFileId = useFilesStore((state) => state.activeFileId);
  const fileNodes = useFilesStore((state) => state.nodes);
  const activeNode = activeFileId ? fileNodes.get(activeFileId) : null;
  const activeFileType = activeNode?.fileType ?? null;

  const pageHeld = useCanvasStore((state) => state.pageId !== null);
  const somethingSelected = useCanvasStore((state) => state.selectedIds.length > 0);

  useWorkspaceShortcuts({
    // The editor is offered at every width now; nothing is held back as "narrow".
    blocked: behindSomething, narrow: false, open: handleOpen, create: handleNew,
    shortcuts: () => setShowShortcuts(true),
    // Saving and the views are the open project's, and on the start screen there is none.
    save: projectShown ? handleSave : noProject,
    download: projectShown ? handleDownload : noProject,
    changeView: projectShown ? changeView : noProject,
    canvas: projectShown && pageInHand(view, activeFileType, pageHeld),
  });
  const isLogicFileActive = activeFileType === 'logic';
  const activeExtraPath = useProjectStore((state) => state.activeExtraPath);
  const isAssetFileActive = activeExtraPath === null && activeFileType === 'asset';
  const hasActiveFile = !!activeNode || activeExtraPath !== null;
  const pageOpen = activeExtraPath === null && hasActiveFile && !isLogicFileActive && !isAssetFileActive;

  // For v2 web container projects (which do not use the Components/Properties
  // panels), open the Files panel automatically on desktop so frontend and
  // backend files are immediately accessible.
  useEffect(() => {
    if (projectFormat === 'web' && !sheets) {
      setPanelOpen('files', true);
    }
  }, [projectFormat, sheets, setPanelOpen]);

  // Auto-switch view to 'design' when the active file type doesn't support the current view
  useEffect(() => {
    if (!viewsFor(activeFileType, projectFormat).includes(view)) {
      setView('design');
    }
  }, [activeFileType, projectFormat, view]);

  // The page being left is put into its file, and the one opened onto the canvas.
  useActiveFileOnCanvas();

  // The app running beside the canvas has a pane of its own in the canvas's
  // column, and is drawn only where the canvas keeps a phone's width beside
  // it. Asked for where it does not fit, the panels that are in its way are
  // put away, Files first; a panel opened again later takes the room back.
  // The code of a page has the same place as a web project's: Files, the text, the app beside it.
  const inCode = webProject || view === 'code';
  const editorWidth = windowWidth - (filesOpen ? PANEL_WIDTHS.files : PANEL_WIDTHS.rail) - 24;
  const columnWidth = sheets
    ? 0
    : inCode
      ? editorWidth
      : canvasWidthWith(windowWidth, panelOpen);
  const previewFits = columnWidth >= CANVAS_BESIDE_PREVIEW + PREVIEW_PANE_MIN;
  const canPreviewBeside = inCode ? (hasActiveFile && !isAssetFileActive) : pageOpen;
  const previewWanted = inCode ? livePreviewWanted(webPreview, windowWidth) : besidePreview;
  const previewBeside = previewWanted && previewFits && canPreviewBeside && !sheets;
  const togglePreviewBeside = useCallback(() => {
    if (!previewBeside) flushCanvasToActiveFile();
    if (inCode) {
      setWebPreview(!previewBeside);
      keepLivePreviewChoice(!previewBeside);
      if (!previewBeside && !previewFits) showFiles(false);
      return;
    }
    if (previewBeside) {
      setBesidePreview(false);
      return;
    }
    setBesidePreview(true);
    const open = { ...panelOpen };
    for (const panel of ['files', 'components', 'properties'] as const) {
      if (canvasWidthWith(window.innerWidth, open) >= CANVAS_BESIDE_PREVIEW + PREVIEW_PANE_MIN) break;
      if (!open[panel]) continue;
      open[panel] = false;
      setPanelOpen(panel, false);
    }
  }, [previewBeside, inCode, previewFits, panelOpen, setPanelOpen, showFiles]);

  /** A panel beside the canvas, or the rail it is put away to. */
  const sidePanel = (panel: PanelId, name: string, width: number, body: React.ReactNode, mark = false) =>
    (panel === 'files' ? filesOpen : panelOpen[panel]) ? (
      <div data-panel={name} className="bl-panel" style={{ width, minWidth: width }}>
        {body}
      </div>
    ) : (
      // The rail is the panel's place in the row, so F6 still finds it there.
      <button type="button" data-panel={name} className="bl-rail" style={{ width: PANEL_WIDTHS.rail }} onClick={() => panel === 'files' ? showFiles(true) : setPanelOpen(panel, true)} aria-label={`Show ${name.toLowerCase()} panel`}>
        <span>{name}</span>
        {mark && <i aria-hidden="true" title="Something is selected" />}
      </button>
    );

  const logicHeader = (onHide: () => void) => (
    <div style={styles.logicDockHeader}>
      <span className="wb-panel-title">Logic</span>
      <button className="wb-tool" onClick={onHide} aria-label="Hide logic panel">
        Hide
      </button>
    </div>
  );

  const besidePane = previewBeside && (
    <div data-panel="Preview">
      {painted ? <LivePreview beside active={!gameOpen} /> : <p className="bl-wait" role="status">Starting the preview…</p>}
    </div>
  );

  /** What is done to the whole canvas or code, at the end of its row of tabs. */
  const previewToggle = canPreviewBeside && !sheets && (
    <div className="bl-tabrow-tools">
      <button
        type="button"
        className="wb-tool"
        aria-pressed={previewBeside}
        onClick={togglePreviewBeside}
        data-action="preview-beside"
        title={previewBeside ? 'Hide the running app' : 'Show the running app beside your work'}
      >
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.35" aria-hidden="true">
          <rect x="1.75" y="3" width="12.5" height="10" rx="1.4" /><path d="M8.5 3v10" />
        </svg>
        Live preview
      </button>
    </div>
  );

  const filesPanel = filesOpen ? (
    <div data-panel="Files" style={{ display: 'contents' }}>
      <FileNavigator onToggleDock={() => showFiles(false)} />
    </div>
  ) : (
    sidePanel('files', 'Files', PANEL_WIDTHS.files, null)
  );

  const middle = (
    <>
      <div className="bl-tabrow">
        <FileTabs />
        {webProject && sheets && (
          <div className="bl-tabrow-tools">
            <button ref={webFilesButton} type="button" className="wb-tool" onClick={() => setSheet('files')} data-sheet-button="files" aria-haspopup="dialog">
              <Glyph name="folder" />
              Files
            </button>
          </div>
        )}
        {previewToggle}
      </div>
      {!hasActiveFile ? (
        <div data-panel="Canvas" style={styles.centerTop}>
          <div style={styles.emptyFileState}>
            <div style={styles.emptyFileTitle}>No file is open</div>
            <div style={styles.emptyFileHint}>
              Choose a file in Files to start editing.
            </div>
          </div>
        </div>
      ) : activeExtraPath !== null ? (
        projectFormat === 'web' ? (
          <div className="bl-split">
            <div data-panel="Canvas">
              <ExtraFileEditor path={activeExtraPath} />
            </div>
            {besidePane}
          </div>
        ) : (
          <div data-panel="Canvas" style={styles.centerTop}>
            <ExtraFileEditor path={activeExtraPath} />
          </div>
        )
      ) : isAssetFileActive ? (
        <div data-panel="Canvas" style={styles.centerTop}>
          <AssetView />
        </div>
      ) : isLogicFileActive ? (
        projectFormat === 'web' ? (
          <div className="bl-split">
            <div data-panel="Canvas">
              <LogicEditor />
            </div>
            {besidePane}
          </div>
        ) : (
          <div data-panel="Canvas" style={styles.centerTop}>
            <LogicEditor />
          </div>
        )
      ) : (
        <div className="bl-split">
          <div data-panel="Canvas">
            {projectFormat === 'web' ? (
              <SourceView />
            ) : (
              <Suspense fallback={null}>
                <Canvas onShowComponents={sheets || !panelOpen.components ? showComponents : undefined} byTouch={sheets} />
              </Suspense>
            )}
          </div>
          {besidePane}
        </div>
      )}
      {projectFormat !== 'web' && pageOpen && !sheets && dockLogic && (
        <div data-panel="Logic" style={styles.centerBottom}>
          {logicHeader(() => setDockLogic(false))}
          <div style={{ flex: 1, minHeight: 0 }}>
            <LogicEditor />
          </div>
        </div>
      )}
      {projectFormat !== 'web' && pageOpen && !sheets && !dockLogic && (
        // The dock put away: its heading, as the sections under Properties fold to theirs.
        <button type="button" className="bl-section-head" style={{ borderTop: '1px solid var(--line-soft)', position: 'static', flexShrink: 0 }} onClick={() => setDockLogic(true)} aria-expanded={false} data-action="show-logic">
          <span>Logic</span>
          <span className="bl-section-count">State, computed values and functions</span>
          <span className="bl-section-chevron" aria-hidden="true">›</span>
        </button>
      )}
    </>
  );

  const renderMainContent = () => {
    switch (view) {
      case 'design':
        if (sheets) {
          return (
            <div style={styles.mainSheets}>
              <div style={{ ...styles.centerWithTabs, border: 'none', borderRadius: 0 }}>{middle}</div>
            </div>
          );
        }
        return (
          <div style={styles.designShell}>
            <div style={styles.main}>
              {/* Each part of the workspace is a panel F6 goes to (utils/panelFocus.ts). */}
              {filesPanel}

              {projectFormat !== 'web' && sidePanel('components', 'Components', PANEL_WIDTHS.components, <Suspense fallback={null}><ComponentPalette onToggleDock={() => setPanelOpen('components', false)} /></Suspense>)}

              <div style={styles.centerWithTabs}>{middle}</div>

              {projectFormat !== 'web' && (panelOpen.properties ? (
                <div className="bl-panel" style={{ width: PANEL_WIDTHS.properties, minWidth: PANEL_WIDTHS.properties }}>
                  <Suspense fallback={null}>
                    <div data-panel="Properties" style={styles.rightPanelTop}>
                      <PropertyPanel onToggleDock={() => setPanelOpen('properties', false)} />
                    </div>
                    <div data-panel="Hierarchy" style={styles.rightPanelBottom}>
                      <TreeView collapsed={foldHierarchy} onToggle={() => setFoldHierarchy((folded) => !folded)} />
                      <DataPanel collapsed={foldData} onToggle={() => setFoldData((folded) => !folded)} />
                    </div>
                  </Suspense>
                </div>
              ) : (
                sidePanel('properties', 'Properties', PANEL_WIDTHS.properties, null, somethingSelected)
              ))}
            </div>
          </div>
        );

      case 'preview':
        return (
          <div style={sheets ? styles.mainSheets : styles.main}>
            <div data-panel="Preview" style={{ flex: 1, height: '100%', minWidth: 0, overflow: 'hidden' }}>
              <LivePreview active={!gameOpen} />
            </div>
          </div>
        );

      case 'code':
        return (
          <div style={sheets ? styles.mainSheets : styles.main}>
            {!sheets && filesPanel}
            <div style={sheets ? styles.codeWithTabs : styles.centerWithTabs}>
              <div className="bl-tabrow">
                <FileTabs />
                {previewToggle}
              </div>
              <div className="bl-split">
                <div data-panel="Code">
                  {!hasActiveFile ? (
                    <div style={styles.emptyFileState}>
                      <div style={styles.emptyFileTitle}>No file is open</div>
                      <div style={styles.emptyFileHint}>{sheets ? 'Go to Design and choose a file in Files.' : 'Choose a file in Files to start editing.'}</div>
                    </div>
                  ) : activeExtraPath !== null ? (
                    <ExtraFileEditor path={activeExtraPath} />
                  ) : isLogicFileActive ? (
                    <LogicEditor />
                  ) : (
                    <SourceView />
                  )}
                </div>
                {besidePane}
              </div>
            </div>
          </div>
        );

      case 'data':
        return (
          <div style={sheets ? styles.mainSheets : styles.main}>
            <div data-panel="Data" style={{ flex: 1, minWidth: 0 }}>
              <Suspense fallback={<div role="status" style={{ padding: 24, color: 'var(--dim)' }}>Opening the data explorer…</div>}>
                <DataWorkspace hosted={isHostedEditor()} onSave={() => void saveCurrentProject()} saveLabel={hostSaveLabel ?? 'Return to FormLogic'} />
              </Suspense>
            </div>
          </div>
        );

      default:
        return null;
    }
  };

  const openSheet = () => {
    switch (sheet) {
      case 'components':
        return <Suspense fallback={null}><ComponentPalette onToggleDock={closeSheet} onAdded={closeSheet} /></Suspense>;
      case 'properties':
        return <Suspense fallback={null}><PropertyPanel onToggleDock={closeSheet} /></Suspense>;
      case 'hierarchy':
        return <Suspense fallback={null}><TreeView onClose={closeSheet} /></Suspense>;
      case 'files':
        return <FileNavigator onToggleDock={closeSheet} onFileOpened={closeSheet} />;
      case 'logic':
        return (
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            {logicHeader(closeSheet)}
            <div style={{ flex: 1, minHeight: 0 }}>
              <LogicEditor />
            </div>
          </div>
        );
      default:
        return null;
    }
  };

  return (
    <div style={styles.app}>
      <div className="bl-stage">
        {/* Everything behind a dialog or a sheet goes inert while it is open,
            so Tab and a screen reader cannot reach the page under it. */}
        <div ref={shellRef} className="bl-shell" style={styles.shell}>
          <a
            className="bl-skip-link"
            href="#builder-workspace"
            onClick={(event) => {
              event.preventDefault();
              document.getElementById('builder-workspace')?.focus();
            }}
          >
            Skip to the work area
          </a>
          {/* The same bar as the site, the runtime and Studio: the way between them. */}
          {!isHostedEditor() && <ProductBar current="builder" urls={PRODUCT_URLS} onNavigate={isDesktop() ? (href) => {
            void openCompanionUrl(href).catch(() => toast.error('Could not open the Softn website.'));
          } : undefined} />}
          {/* A project opened from Studio says so, with the way back (drawn for no other project). */}
          <StudioOrigin view={view} />
          {/* Not over the start screen, whose choices are the ways to a project. */}
          {projectShown && <Toolbar
            view={view}
            onViewChange={changeView}
            onSave={handleSave}
            isSaving={isSaving}
            onGame={gameEnabled && hasGame ? () => setGameOpen(true) : undefined}
            onNew={handleNew}
            onOpen={handleOpen}
            onClose={!isHostedEditor() ? handleClose : undefined}
            onShortcuts={openShortcuts}
            onDownload={handleDownload}
            onRun={() => {
              setExportInitialAction('run');
              setShowExportDialog(true);
            }}
            onPublish={!isHostedEditor() ? () => setShowPublishDialog(true) : undefined}
            activeFileType={activeFileType}
          />}

          <main id="builder-workspace" style={styles.shell} tabIndex={-1} aria-label="Builder work area">
            {shown === 'choices' ? (
              <StartScreen
                onApp={startApp}
                onDrag={startByDragging}
                onGame={gameEnabled ? startGame : undefined}
                onOpen={handleOpen}
                // The desktop shell opens a file by its own dialog, which is what lets Save write it.
                onDropFile={isDesktop() ? undefined : handleDrop}
                onBlank={() => {
                  forgetDesktopFile();
                  showProject('design');
                }}
                onMore={handleNew}
                earlier={earlier && {
                  name: earlier.name,
                  onContinue: () => {
                    const raw = earlier.back();
                    if (raw === null) toast.error(`${earlier.name} could not be opened from here. It is under Recovery in the Download window.`);
                    else {
                      const files = fetchAssetsApart(raw, readLocalStorage(SESSION_ASSETS_KEY));
                      if (files) void files.then(() => restoreSession(raw));
                      else restoreSession(raw);
                    }
                  },
                }}
              />
            ) : shown === 'opening' ? (
              <p className="bl-wait" role="status">Opening your project…</p>
            ) : renderMainContent()}
          </main>
        </div>

        {/* A panel of a phone's editor, over the canvas (components/Sheet.tsx). */}
        {sheet !== null && (
          // A sheet of its own for each panel: going from one to the next from the bar
          // moves the focus into the new one, and gives it back to the button pressed.
          <Sheet key={sheet} title={DOCK.find((entry) => entry.name === sheet)!.label} onClose={closeSheet} tall={sheet === 'logic'}>
            {openSheet()}
          </Sheet>
        )}
      </div>

      {/* Outside the part that goes inert: a message is shown here, and is
          still to be read while a dialog is open (components/StatusBar.tsx). */}
      <StatusBar onShortcuts={openShortcuts} modalOpen={modalOpen} project={projectShown} canvas={view === 'design'} />

      {/* The panels of a phone's editor: the bar stays under an open sheet,
          so the next panel is one press away. */}
      {sheets && projectShown && view === 'design' && !webProject && (
        <nav className="bl-dock" aria-label="Panels" {...(modalOpen ? INERT : {})}>
          {DOCK.map(({ name, label, icon }) => (
            <button
              key={name}
              type="button"
              aria-pressed={sheet === name}
              disabled={name === 'logic' && !pageOpen}
              onClick={() => setSheet((open) => (open === name ? null : name))}
              data-sheet-button={name}
            >
              <svg width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                {icon}
              </svg>
              <span>{label}</span>
            </button>
          ))}
        </nav>
      )}

      <ExportDialog
        isOpen={showExportDialog}
        onClose={() => {
          setShowExportDialog(false);
          setExportInitialAction(null);
        }}
        exportProject={exportCurrentProject}
        initialAction={exportInitialAction}
        onInitialActionHandled={() => setExportInitialAction(null)}
      />
      <BuilderPublishDialog
        isOpen={showPublishDialog}
        onClose={() => setShowPublishDialog(false)}
      />
      <ShortcutsDialog isOpen={showShortcuts} onClose={() => setShowShortcuts(false)} />
      {designer && <AuthoringWorkspace {...designer} app="builder" close={() => setDesigner(undefined)} />}
      {gameOpen && <GameEditorDialog host="builder" name={gameName} prepare={prepareGame} close={() => setGameOpen(false)} />}
      <NewProjectDialog
        onGame={gameEnabled ? createGame : undefined}
        onDesigner={launch => { setShowNewProjectDialog(false); setDesigner(launch); }}
        isOpen={showNewProjectDialog}
        onClose={() => setShowNewProjectDialog(false)}
        onCreate={handleCreateNewProject}
      />
      <ConfirmDialog />
      <PwaUpdater />
    </div>
  );
}

export default App;
