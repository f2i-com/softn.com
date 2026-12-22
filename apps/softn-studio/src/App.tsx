import React, { lazy, useState, useCallback, useEffect, useRef } from 'react';
import { ProductBar, currentTheme, subscribeTheme } from '@softn/brand';
import { PRODUCT_URLS } from './lib/siteUrls';
import { useWorkspaceStore, useVFSStore, useAIStore } from './stores';
import { TopBar } from './components/toolbar/TopBar';
import { GameEditorHost } from './components/toolbar/GameEditor';
import { DesignerHost } from './components/toolbar/Designer';
import { LeftRail } from './components/layout/LeftRail';
import { VisualCanvas, writeCanvasViewMode } from './components/canvas/VisualCanvas';
import { createWebStarter, type WebStarter } from '@softn/editor-shared/webStarters';
import { BottomDrawer } from './components/layout/BottomDrawer';
import { StatusBar } from './components/layout/StatusBar';
import { Icon } from './components/common/Icon';
import { Dashboard, type DashboardOutcome, type RecentEntry } from './components/layout/Dashboard';
import { AIChat } from './components/ai/AIChat';
import { ProviderSetupDialog } from './components/ai/ProviderSetupDialog';
import { needsProviderSetup } from './components/ai/AIStatusPill';
import { PagesPanel } from './components/panels/PagesPanel';
import { HistoryPanel } from './components/panels/HistoryPanel';
import { FilesPanel } from './components/panels/FilesPanel';
import { MobileProjectMenu } from './components/mobile/MobileProjectMenu';
import { SaveStatusIndicator } from './components/common/SaveStatus';
import { ProjectNameControl } from './components/common/ProjectName';
import { exportCurrentProject } from './components/common/ProjectActions';
import { Deferred } from './components/Deferred';
import { openImportedInStores } from './lib/importedProject';
import { confirmLeaveDraft, saveHandEdit } from './lib/handEdit';
import { hasUnsavedDraft } from './stores/editStore';
import { beginReplacingProject } from './lib/replaceProject';
import { stopRunToLeave } from './lib/leaveRun';
import { describeReturn, readBuilderReturn, takeBuilderReturn, useBuilderReturnNotice, type BuilderReturn } from './lib/builderFlip';
import { withoutFlip } from './lib/flipHandoff';
import { useFileChosen } from './lib/shownFile';
import { useProjectCheck } from './lib/projectCheck';
import { openExampleInStores, type ExampleProject } from './examples';
import { abortAgentTurn } from './lib/agentOrchestrator';
import { buildFromBrief } from './lib/agent/buildFromBrief';
import { controlHostedRun, currentAgentProgress, reportAgentStatusToHost, startHostedPrompt, startRunFromBrief } from './lib/agent/hostedAgent';
import { isNarratorInline } from './lib/narratorInline';
import { messageAgentRun } from './lib/agent/runAgent';
import { rememberAppliedMigrations } from './lib/agent/appliedMigrations';
import { exportAsBundle, buildRunnableBundle } from './lib/exportBundle';
import { connectHostedEditor, hostedAiLabel, isHostedEditor } from '@softn/editor-shared/hostedEditor';
import {
  askStoreAgain,
  surveyProjectStore,
  loadProjectRecord,
  loadRecentProjects,
  recordFilesAsMap,
  removeRecentProject,
} from './lib/persistence';
import {
  hasZipSignature,
  normalizeProjectPath,
  readGameProject,
  readJsonProject,
  readProjectArchive,
  readProjectFile,
} from './lib/projectImport';
import {
  beginNewProjectSession,
  claimWorkspace,
  deleteProject,
  hasProjectContent,
  openProjectById,
  openRemoteBundle,
  ownsWorkspace,
  readOpenLink,
  releaseWorkspace,
  renameSavedProject,
  reopenUnansweredProject,
  restoreSession,
  startProjectAutosave,
  subscribeProjectClosed,
  type AutosaveController,
} from './lib/projectSession';

// Screens shown after something is chosen — a new app's brief, its blueprint,
// the settings — load the first time they open (about 50 KB), not with the
// dashboard. Studio's service worker installs them with everything else; each
// is drawn inside a Deferred, which says so if its file could not be fetched.
const BriefWizard = lazy(() => import('./components/brief/BriefWizard').then((m) => ({ default: m.BriefWizard })));
const SettingsPanel = lazy(() => import('./components/panels/SettingsPanel').then((m) => ({ default: m.SettingsPanel })));
const BlueprintReview = lazy(() => import('./components/blueprint/BlueprintReview').then((m) => ({ default: m.BlueprintReview })));
// The Data tab and its database editor (about 65 KB), the first time the tab opens.
const StudioDataWorkspace = lazy(() => import('./components/canvas/StudioDataWorkspace').then((m) => ({ default: m.StudioDataWorkspace })));

type View = 'dashboard' | 'brief' | 'editor';

/** What a phone shows: the panels take turns with the preview, one at a time. */
type MobilePanel = 'chat' | 'canvas' | 'files' | 'data' | 'pages' | 'history' | 'settings';

const MOBILE_TABS: Array<{ id: MobilePanel; label: string; icon: Parameters<typeof Icon>[0]['name'] }> = [
  { id: 'chat', label: 'AI Chat', icon: 'ai' },
  { id: 'canvas', label: 'Preview', icon: 'eye' },
  { id: 'files', label: 'Files', icon: 'folder' },
  { id: 'data', label: 'Data', icon: 'database' },
  { id: 'pages', label: 'Pages', icon: 'pages' },
  { id: 'history', label: 'History', icon: 'clock' },
  { id: 'settings', label: 'Settings', icon: 'settings' },
];

/** The editor's work area: what the skip link goes to, and where focus lands when what had it is gone. */
const MAIN_ID = 'studio-main';

/**
 * The first thing Tab reaches in the editor: past the product bar, the top bar and the rail
 * to the work area (the canvas, on a phone the panel showing). Hidden until it has focus.
 */
function SkipToMain(): React.ReactElement {
  return (
    <a
      href={`#${MAIN_ID}`}
      className="st-skip-link"
      onClick={(event) => {
        // Focus moves; the address does not change.
        event.preventDefault();
        document.getElementById(MAIN_ID)?.focus();
      }}
    >
      Skip to the work area
    </a>
  );
}

const App: React.FC = () => {
  const inline = isNarratorInline();
  const [view, setView] = useState<View>('dashboard');
  const [startGame, setStartGame] = useState(false);
  const [isHydrated, setIsHydrated] = useState(false);
  const [openError, setOpenError] = useState('');
  // Each field on its own: taken as the whole store, every line of the log, every check and
  // every change of the dirty flag drew the whole editor again, preview and panels included.
  const leftPanel = useWorkspaceStore((s) => s.leftPanel);
  const leftPanelExpanded = useWorkspaceStore((s) => s.leftPanelExpanded);
  const projectName = useWorkspaceStore((s) => s.projectName);
  const blueprint = useWorkspaceStore((s) => s.blueprint);
  const blueprintApproved = useWorkspaceStore((s) => s.blueprintApproved);
  const isDataOpen = leftPanel === 'data' && leftPanelExpanded;
  const providerCount = useAIStore((s) => s.providers.length);
  const setupSkipped = useAIStore((s) => s.setupSkipped);
  const [isMobile, setIsMobile] = useState(false);
  const [mobilePanel, setMobilePanel] = useState<MobilePanel>('canvas');
  // On a phone the canvas and the panels take turns: a file or page chosen in Files or Pages is
  // shown, as choosing one on a desktop shows it beside the panel. A file that is showing and is
  // renamed or moved in Files was not chosen, and the panel stays (lib/shownFile.ts).
  useFileChosen(() => {
    if (!inline) setMobilePanel((panel) => (panel === 'files' || panel === 'pages' ? 'canvas' : panel));
  });
  const [recentProjects, setRecentProjects] = useState<RecentEntry[]>([]);
  /**
   * How many projects the recent list named when the page opened. The list
   * above is filled once project storage has answered; this is known at
   * once, so Home does not open on the provider step and then drop it.
   */
  const [listedAtOpen] = useState(() => loadRecentProjects().length);
  /** The project store did not answer when the list was last made: said on the dashboard, with Try again. */
  const [storeSilent, setStoreSilent] = useState(false);
  const autosaveRef = useRef<AutosaveController | null>(null);
  /** The `?open=` link read once on first mount; `undefined` until read. */
  const openLinkRef = useRef<ReturnType<typeof readOpenLink> | undefined>(undefined);
  const newGameRef = useRef(false);
  /** What the Builder sent this page back with, read once on first mount; null once taken, or when there is none. */
  const builderReturnRef = useRef<BuilderReturn | null | undefined>(undefined);

  // Responsive detection
  useEffect(() => {
    const check = () => setIsMobile(window.innerWidth < 768);
    check();
    window.addEventListener('resize', check);
    return () => window.removeEventListener('resize', check);
  }, []);

  // The theme is the one every SoftN app shares — chosen in the product bar
  // here or anywhere else, remembered under one key, and read by the script
  // that painted the ground before this code ran. Studio's own tokens follow
  // it rather than keeping a preference of their own.
  useEffect(() => {
    useWorkspaceStore.getState().setThemePreview(currentTheme());
    return subscribeTheme((next) => useWorkspaceStore.getState().setThemePreview(next));
  }, []);

  /**
   * The dashboard's list: the recent entries, each marked with whether a
   * record for it is in project storage, plus the project in memory if it
   * has content and is not listed yet — it is always reachable from here.
   * An entry with no record and not in memory is shown as "No saved copy":
   * the old list kept names whose only copy was overwritten long ago, and
   * saying so beats pretending.
   */
  const refreshRecent = useCallback(async () => {
    const list = loadRecentProjects();
    const survey = await surveyProjectStore();
    const saved = new Set(survey.summaries.map((summary) => summary.projectId));
    // Why an entry has no copy to open, when it is not that there is none (Dashboard.tsx).
    const why = (id: string): RecentEntry['why'] => (!survey.answered ? 'silent' : survey.newer.includes(id) ? 'newer' : undefined);
    const ws = useWorkspaceStore.getState();
    const activeId = ws.projectId && hasProjectContent() ? ws.projectId : null;
    const entries: RecentEntry[] = list.map((entry) => ({ ...entry, saved: saved.has(entry.id), active: entry.id === activeId, why: why(entry.id) }));
    if (activeId && !entries.some((entry) => entry.id === activeId)) {
      entries.unshift({
        id: activeId,
        name: ws.projectName || 'Untitled app',
        target: ws.blueprint?.target ?? 'web',
        lastModified: 'in memory',
        saved: saved.has(activeId),
        active: true,
      });
    }
    setRecentProjects(entries);
    setStoreSilent(!survey.answered);
  }, []);

  /**
   * Before the stores are given to another project, write this one. The
   * record is its own, under its own id, so nothing here can overwrite
   * another project — but a write that fails leaves the in-memory copy as
   * the only one, and replacing that silently is what the old single slot
   * did. So the person is asked, and told that Export bundle keeps it.
   * Resolves with whether to go on.
   */
  const checkpointBeforeReplace = useCallback(async (): Promise<boolean> => {
    // A file being edited by hand, with changes not saved, goes with the project: ask first.
    if (!confirmLeaveDraft()) return false;
    const autosave = autosaveRef.current;
    if (!autosave || !hasProjectContent()) return true;
    const result = await autosave.flush();
    if (result.ok) return true;
    const name = useWorkspaceStore.getState().projectName || 'The current project';
    return window.confirm(
      `${name} could not be saved to this browser: ${result.message}\n\nContinue anyway and leave it unsaved? Press Cancel to go back and use Export bundle first.`,
    );
  }, []);

  const handleNewProject = useCallback(async (template?: string) => {
    // A generation still running would finish against the project that replaces
    // this one and write its files there, so it is discarded: after the person
    // has been asked about a draft they have not saved (lib/replaceProject.ts).
    const generation = beginReplacingProject();
    if (generation === null) return;
    if (!(await checkpointBeforeReplace())) return;
    if (!ownsWorkspace(generation)) return;
    beginNewProjectSession();
    setStartGame(template === 'game');
    setView('brief');
  }, [checkpointBeforeReplace]);

  /** Both the bundled examples and web starters open a new, editable project. */
  const openFromCatalog = useCallback(async (item: ExampleProject | WebStarter) => {
    const generation = beginReplacingProject();
    if (generation === null) return;
    if (!(await checkpointBeforeReplace())) return;
    if (!ownsWorkspace(generation)) return;
    if ('files' in item) {
      openExampleInStores(item);
    } else {
      const files = await createWebStarter(item.id);
      if (!ownsWorkspace(generation)) return;
      openExampleInStores({ ...item, files }, 'starter');
      writeCanvasViewMode('preview');
      setMobilePanel('canvas');
    }
    setView('editor');
    void refreshRecent();
  }, [checkpointBeforeReplace, refreshRecent]);

  // A project deleted in another tab and closed here from the save bar: back to the list, which no longer has it.
  useEffect(() => subscribeProjectClosed(() => {
    setView('dashboard');
    void refreshRecent();
  }), [refreshRecent]);

  const handleBackToDashboard = useCallback(() => {
    // Home closes the editor on a file being edited by hand: a draft not saved is asked about.
    if (!confirmLeaveDraft()) return;
    // A run that is working is asked about too, and stopped as Stop stops it: Home used to
    // discard it without a word (lib/leaveRun.ts). The project stays the one in memory.
    if (!stopRunToLeave()) return;
    void (autosaveRef.current?.flush() ?? Promise.resolve()).then(() => refreshRecent());
    setView('dashboard');
  }, [refreshRecent]);

  /**
   * Import a bundle as a new project. `owner` is the workspace generation an
   * earlier step (the remote open) already claimed; without it this claims
   * one itself. Ownership is checked after every await and once more right
   * before the stores are touched, so a result that arrives after something
   * else took the workspace is dropped, and dropped quietly.
   */
  const handleImportProject = useCallback(async (file: File, owner?: number, openerName?: string): Promise<DashboardOutcome> => {
    // Asked before the run is stopped: the host opening an app, or a file dropped on Import,
    // must not cost the person a run when they answer that they would rather stay.
    const generation = beginReplacingProject(owner);
    if (generation === null) return { ok: false, message: 'The current project was kept open.' };
    try {
      if (!(await checkpointBeforeReplace())) return { ok: false, message: 'The current project was kept open.' };
      if (!ownsWorkspace(generation)) return { ok: true };
      const data = await readProjectFile(file);
      // A second selection (or starting a new project) owns the workspace now.
      // File.arrayBuffer cannot be aborted, so discard the older read here.
      if (!ownsWorkspace(generation)) return { ok: true };
      const decoder = new TextDecoder();

      const batch: Array<{ path: string; content: string | Uint8Array }> = [];
      /** Whether the bytes were a readable archive, regardless of what was in it. */
      let zipParsed = false;

      // Try as ZIP first. The shared reader verifies sizes and checksums before
      // allocating entry buffers, so a small archive cannot inflate without a
      // bound just because it was opened in Studio rather than the runtime.
      // Files the archive reader left out, and files named as text kept as bytes, said once the project is open.
      let leftOut: string[] = [];
      let notText: string[] = [];
      try {
        const entryList = readProjectArchive(data, (names) => { leftOut = names; }, (names) => { notText = names; });
        batch.push(...entryList);
        zipParsed = true;
      } catch (err) {
        // A damaged/unsafe archive is not a plain text project. Falling through
        // used to decode its bytes into a single gibberish file and, because the
        // VFS had already been reset, destroy the project the user had open.
        if (hasZipSignature(data) || /\.(softn|zip)$/i.test(file.name)) {
          throw err;
        }
      }

      // Fallback: load as single file — only when this was NOT a ZIP.
      //
      // A ZIP that parsed and held nothing used to fall through to here, so a
      // 22-byte empty archive became a "file" whose content was the raw archive
      // bytes, named after the bundle. The project opened with one unreadable
      // file in it and nothing said the bundle was empty.
      if (batch.length === 0 && zipParsed) {
        throw new Error(`${file.name} is a valid bundle but contains no files.`);
      } else if (batch.length === 0 && /\.game\.json$/i.test(file.name)) {
        // Parse and validate the complete scene before swapping projects. A
        // broken game must never fall through into a one-file text project.
        batch.push(...await readGameProject(data));
      } else if (batch.length === 0) {
        const text = decoder.decode(data);
        // Try as JSON project manifest. Unsafe paths and non-string file values
        // are ignored instead of becoming aliases or "[object Object]" files.
        batch.push(...readJsonProject(text));
        // Last resort: single file
        if (batch.length === 0) {
          const fallbackPath = normalizeProjectPath(file.name) ?? 'imported.txt';
          batch.push({ path: fallbackPath, content: text });
        }
      }

      // Commit only after the complete import has been decoded and validated,
      // so any failure above leaves the current project intact — and only if
      // nothing took the workspace while the decode ran.
      if (!ownsWorkspace(generation)) return { ok: true };
      openImportedInStores(file.name, batch, { name: openerName });
      for (const name of leftOut) {
        useWorkspaceStore.getState().addConsoleOutput(`${name} was left out: its name has two dots in a row, which SoftN takes for a way out of the bundle wherever it opens one. Add the file again under another name.`);
      }
      for (const name of notText) {
        useWorkspaceStore.getState().addConsoleOutput(`${name} is not UTF-8 text, so it is kept as it came, byte for byte, and exported unchanged; Agent cannot show or edit it as text. To change it here, save it as UTF-8 and add it again.`);
      }
      setView('editor');
      void refreshRecent();
      return { ok: true };
    } catch (err) {
      if (!ownsWorkspace(generation)) return { ok: true };
      const msg = err instanceof Error ? err.message : String(err);
      useWorkspaceStore.getState().addConsoleOutput(`Import failed: ${msg}`);
      return { ok: false, message: msg };
    }
  }, [checkpointBeforeReplace, refreshRecent]);

  const handleImportProjectRef = useRef(handleImportProject);
  handleImportProjectRef.current = handleImportProject;
  useEffect(() => {
    if (!isHostedEditor()) return;
    const disconnect = connectHostedEditor({
      progress: currentAgentProgress,
      message: messageAgentRun,
      prompt: isNarratorInline() ? startHostedPrompt : undefined,
      control: isNarratorInline() ? controlHostedRun : undefined,
      open: async (bytes, name, { brief }) => {
        // The host opens the app under its own name for it, which stays the project's name
        // here whatever the bundle's manifest calls the app.
        const result = await handleImportProjectRef.current(new File([new Uint8Array(bytes)], `${name}.zip`, { type: 'application/zip' }), undefined, name);
        if (!result.ok) throw new Error(result.message);
        // The host installed this project: every migration it came with has run on its database.
        rememberAppliedMigrations(useVFSStore.getState().files);
        // Every AI request goes to the host, which answers with its own AI and model: the
        // provider here only names that AI. Named by the host's label, what runs learn about it
        // (tool calls as text, replies not streamed) belongs to that AI, and is not carried to
        // another one the person chooses in FormLogic later.
        const hostAi = hostedAiLabel() ?? 'FormLogic default';
        useAIStore.setState({ providers: [{ id: 'formlogic', type: 'custom', name: 'FormLogic AI', apiKey: '', modelId: hostAi }], activeProviderId: 'formlogic', modelProfile: { architect: hostAi, builder: hostAi, repair: hostAi, vision: hostAi } });
        // The host brought the person here to have the agent carry out a request: start it
        // once the open is answered, so the host is not kept waiting for the whole run.
        if (brief) {
          setTimeout(() => { void startRunFromBrief(brief, !isNarratorInline()); }, 0);
        }
      },
      export: ({ saveHandDraft }) => {
        if (useAIStore.getState().agentState === 'building') throw new Error('Wait for the AI to finish, or stop generating before reviewing changes.');
        if (isNarratorInline() && hasUnsavedDraft()) {
          if (!saveHandDraft) throw new Error('Choose Save changes to include the file you are editing.');
          const saved = saveHandEdit();
          if (!saved.ok) throw new Error(saved.message);
        }
        return buildRunnableBundle(useVFSStore.getState().getSnapshot());
      },
    }, { agentRuns: true, projectZip: true });
    const stopReporting = reportAgentStatusToHost();
    return () => { stopReporting(); disconnect(); };
  }, []);

  /**
   * Boot, in one sequence so the order is the same every time:
   *
   *   1. restoreSession — the settings, then the record the active-project
   *      pointer names, else the migrated legacy snapshot, else nothing.
   *   2. then, and only then, the `?open=` link — as a *new* project. It
   *      never replaces what was restored; that project keeps its own
   *      record, and the current one is checkpointed before the import
   *      commits. Anything the person does meanwhile (new project, import,
   *      open from the list) takes the workspace and the link's result is
   *      dropped without a message.
   *
   * The link is read once and taken out of the address bar so a reload does
   * not import it over edited work; it is kept in a ref so StrictMode's
   * second run of this effect still has it. Unmounting releases the
   * workspace: an open still in flight is aborted and stays silent.
   */
  useEffect(() => {
    let cancelled = false;
    if (isHostedEditor()) { setIsHydrated(true); return () => { releaseWorkspace(); abortAgentTurn(); }; }
    if (builderReturnRef.current === undefined) builderReturnRef.current = readBuilderReturn(window.location.search);
    if (openLinkRef.current === undefined) {
      openLinkRef.current = readOpenLink(window.location.search, window.location.origin);
      const params = new URLSearchParams(window.location.search);
      // Opening an existing bundle or returning from Builder takes precedence.
      // Consume the shortcut once, so a refresh never restarts the wizard.
      const game = params.get('create') === 'game';
      newGameRef.current = game && !openLinkRef.current && !builderReturnRef.current;
      if (openLinkRef.current || game) {
        if (params.get('open') === 'handoff') params.delete('handoff');
        params.delete('open');
        if (game) params.delete('create');
        const rest = params.toString();
        window.history.replaceState({}, '', window.location.pathname + (rest ? `?${rest}` : '') + window.location.hash);
      }
    }
    void (async () => {
      const outcome = await restoreSession();
      if (cancelled) return;
      if (outcome.restored) setView('editor');
      if (newGameRef.current) {
        newGameRef.current = false;
        await handleNewProject('game');
        if (cancelled) return;
      }
      if (outcome.notice) useWorkspaceStore.getState().addConsoleOutput(outcome.notice);
      setIsHydrated(true);
      void refreshRecent();
    })();
    return () => {
      cancelled = true;
      releaseWorkspace();
      abortAgentTurn();
    };
  }, [handleNewProject, refreshRecent]);

  // Save project: one record per project, written after changes settle. The
  // controller reports through the save status the bars show. Leaving the
  // page flushes what is pending so the last checkpoint is not lost to the
  // debounce.
  useEffect(() => {
    if (!isHydrated || isHostedEditor()) return;
    // Live: another tab's save of this project is taken in when it is made (lib/projectSession.ts).
    const controller = startProjectAutosave({ live: true });
    autosaveRef.current = controller;
    const flush = () => void controller.flush();
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onVisibility);
      controller.stop();
      if (autosaveRef.current === controller) autosaveRef.current = null;
    };
  }, [isHydrated]);

  // The `?open=` link, once the autosave above is running: opened before it, a bundle that came
  // quickly was a change nothing heard of, and the project was gone after a reload.
  useEffect(() => {
    if (!isHydrated || isHostedEditor()) return;
    const link = openLinkRef.current;
    if (!link) return;
    openLinkRef.current = null;
    let left = false;
    const log = (message: string) => {
      if (left) return;
      useWorkspaceStore.getState().addConsoleOutput(message);
      setOpenError(message);
    };
    if ('error' in link) {
      log(link.error);
    } else {
      void openRemoteBundle(link.url, {
        importFile: async (file, generation) => {
          const outcome = await handleImportProjectRef.current(file, generation);
          if (!outcome.ok) throw new Error(outcome.message);
        },
        log,
      });
    }
    return () => {
      left = true;
    };
  }, [isHydrated]);

  /**
   * Coming back from the Builder (lib/builderFlip.ts). The address says which
   * project, and names what the Builder staged when it changed something. It
   * is taken once the project is restored and the autosave above is running,
   * so that what is brought in is a change it saves; the address keeps what
   * the Builder put there until the changes are saved, so a reload before
   * that takes them again.
   */
  useEffect(() => {
    if (!isHydrated || isHostedEditor()) return;
    const back = builderReturnRef.current;
    if (!back) return;
    builderReturnRef.current = null;
    void takeBuilderReturn(back, {
      openProject: (id) => openProjectById(id),
      importBundle: (bytes, name) => handleImportProjectRef.current(new File([new Uint8Array(bytes)], `${name}.softn`, { type: 'application/zip' })),
    }).then((outcome) => {
      const said = describeReturn(outcome);
      useWorkspaceStore.getState().addConsoleOutput(said);
      useBuilderReturnNotice.getState().say(outcome);
      // Brought in and not yet saved: left in the address for the reload that would need it.
      if (outcome.kind !== 'applied' || outcome.saved) window.history.replaceState(window.history.state, '', window.location.pathname + withoutFlip(window.location.search) + window.location.hash);
      if (hasProjectContent()) setView('editor');
      void refreshRecent();
    });
  }, [isHydrated, refreshRecent]);

  // The check: the validator when files or the blueprint change, the engine on the logic a
  // moment later (lib/projectCheck.ts).
  useProjectCheck(isHydrated);

  // --- Dashboard actions, each about one project id -------------------------

  const handleOpenRecent = useCallback(async (id: string): Promise<DashboardOutcome> => {
    const ws = useWorkspaceStore.getState();
    if (ws.projectId === id && hasProjectContent()) {
      // The copy in memory is the newest there is; nothing to read.
      claimWorkspace();
      setView('editor');
      return { ok: true };
    }
    // openProjectById claims the workspace itself; the claim made here is the same step earlier.
    if (beginReplacingProject() === null) return { ok: false, message: 'The current project was kept open.' };
    const outcome = await openProjectById(id, checkpointBeforeReplace);
    if (outcome.ok) {
      setView('editor');
      void refreshRecent();
    }
    return outcome;
  }, [checkpointBeforeReplace, refreshRecent]);

  /**
   * Try again, after the store did not answer: the list is made again and,
   * when the start could not open the project it was opening, that project
   * is opened now, unless something else has been opened since.
   */
  const handleRetryStore = useCallback(async () => {
    askStoreAgain();
    await refreshRecent();
    const reopened = await reopenUnansweredProject();
    if (!reopened?.ok) return;
    setView('editor');
    void refreshRecent();
  }, [refreshRecent]);

  const handleRemoveRecent = useCallback((id: string) => {
    removeRecentProject(id);
    void refreshRecent();
  }, [refreshRecent]);

  const handleDeleteProject = useCallback(async (id: string): Promise<DashboardOutcome> => {
    // The project in memory may have a run stopped, paused or waiting, kept for Continue
    // (Home no longer ends it): deleted, the project takes its runs with it.
    const inMemory = useWorkspaceStore.getState().projectId === id;
    const outcome = await deleteProject(id);
    if (outcome.ok && inMemory) abortAgentTurn();
    void refreshRecent();
    return outcome;
  }, [refreshRecent]);

  const handleRenameProject = useCallback(async (id: string, name: string): Promise<DashboardOutcome> => {
    const outcome = await renameSavedProject(id, name);
    void refreshRecent();
    return outcome;
  }, [refreshRecent]);

  const handleExportProject = useCallback(async (id: string): Promise<DashboardOutcome> => {
    const ws = useWorkspaceStore.getState();
    if (ws.projectId === id && hasProjectContent()) return exportCurrentProject();
    const record = await loadProjectRecord(id);
    if (!record) return { ok: false, message: 'there is no saved copy of it in this browser.' };
    try {
      await exportAsBundle(recordFilesAsMap(record), record.workspace.projectName);
      return { ok: true };
    } catch (err) {
      return { ok: false, message: err instanceof Error ? err.message : String(err) };
    }
  }, []);

  const renderLeftPanelContent = () => {
    switch (leftPanel) {
      case 'ai':
        return <AIChat />;
      case 'pages':
        return <PagesPanel />;
      case 'history':
        return <HistoryPanel />;
      case 'settings':
        return <Deferred><SettingsPanel /></Deferred>;
      case 'files':
        return <FilesPanel />;
      default:
        return null;
    }
  };

  // The same bar as the site, the runtime and Builder, over every view: the
  // way between them.
  const openNotice = openError && <div className="st-open-error" role="alert">
    <span>{openError}</span>
    <button className="st-btn st-btn-sm" onClick={() => setOpenError('')}>Dismiss</button>
  </div>;
  const bar = isHostedEditor() ? null : <><ProductBar current="studio" urls={PRODUCT_URLS} />{openNotice}</>;
  // The AI setup, over any view: every prompt to connect a provider opens it.
  const setupDialog = isHostedEditor() ? null : <ProviderSetupDialog />;

  // Nothing is decided until the stored project has been read: showing the
  // dashboard for a moment and then the editor would be a flash of the
  // wrong page.
  if (!isHydrated) {
    return (
      <div style={styles.root}>
        {bar}
        <div style={styles.fill} role="status" aria-live="polite">
          <span style={styles.booting}>Opening your project…</span>
        </div>
      </div>
    );
  }

  // Narrator owns the chat, project navigation and runner. Its artifact stays
  // mounted while files are browsed, preserving the running app and hand edits.
  if (inline) {
    const filesOpen = mobilePanel === 'files';
    return <main style={styles.root} aria-label="Project artifacts">
      {view === 'dashboard' ? <div role="status" style={styles.fill}>Opening your project…</div> : <>
        <div style={{ ...styles.mobilePanel, display: filesOpen ? 'none' : 'flex' }}>
          <VisualCanvas onShowFiles={() => setMobilePanel('files')} />
        </div>
        {filesOpen && <section className="st-panel-body" style={styles.mobilePanel} aria-label="Project files">
          <div><button type="button" className="st-btn st-btn-sm" onClick={() => setMobilePanel('canvas')}>Back to canvas</button></div>
          <FilesPanel onOpenFile={() => setMobilePanel('canvas')} />
        </section>}
      </>}
    </main>;
  }

  // Dashboard
  if (view === 'dashboard') {
    return (
      <div style={styles.root}>
        <SkipToMain />
        {bar}
        <main style={styles.fill} id={MAIN_ID} tabIndex={-1} aria-label="Agent home">
          <Dashboard
            onNewProject={handleNewProject}
            onImportProject={handleImportProject}
            onOpenRecent={handleOpenRecent}
            onRemoveRecent={handleRemoveRecent}
            onDeleteProject={handleDeleteProject}
            onExportProject={handleExportProject}
            onRenameProject={handleRenameProject}
            onOpenExample={(example) => void openFromCatalog(example)}
            onCreateStarter={isHostedEditor() ? undefined : openFromCatalog}
            recentProjects={recentProjects}
            storeSilent={storeSilent}
            onRetryStore={handleRetryStore}
            ai={isHostedEditor() ? undefined : {
              gate: needsProviderSetup({ hosted: false, providerCount, setupSkipped, projectCount: Math.max(recentProjects.length, listedAtOpen) }),
              onSkip: () => useAIStore.getState().setSetupSkipped(true),
            }}
          />
        </main>
        {setupDialog}
      </div>
    );
  }

  // Brief wizard (inline, full-page) — wrapped in theme vars
  if (view === 'brief') {
    // Opened from a plan's "Revise brief": the plan is there and not approved (a new app has
    // none yet). The way back from it is to that plan, not to the home page.
    const revising = Boolean(blueprint) && !blueprintApproved;
    return (
      <div style={styles.root}>
        <SkipToMain />
        {bar}
        <main style={styles.fill} id={MAIN_ID} tabIndex={-1} aria-label="Project brief">
          <Deferred><BriefWizard startGame={startGame} revising={revising} onBack={revising ? () => setView('editor') : handleBackToDashboard} onSubmit={() => setView('editor')} /></Deferred>
        </main>
        {setupDialog}
      </div>
    );
  }

  // Mobile editor.
  //
  // BlueprintReview is rendered here as well as in the desktop return below. It
  // used to appear only there, and this branch returns before reaching it — so
  // on a phone a generated blueprint was never put up for approval. The gate it
  // guards stayed shut with no way to open it: the plan could not be approved,
  // could not be sent back for revision, and could not even be read.
  //
  // The project menu on the right is the phone's Run, Publish and Export
  // bundle — the desktop TopBar's actions from the same hook. This header
  // used to end in a green dot that meant nothing, and a project on a phone
  // could not leave the device.
  if (isMobile) {
    return (
      <div style={styles.mobileRoot}>
        <SkipToMain />
        {openNotice}
        <GameEditorHost />
        <DesignerHost key="designer" />
        {/* A phone's editor is the work and its own controls. The site's bar is not drawn over
            it: on a phone that bar is two rows, 90 pixels of a screen the preview needs, and it
            leads away from a project that is open. It is one press away, on the home page the
            arrow below goes to; the theme it switches is in Settings, under General. */}
        {/* Compact mobile top bar */}
        <div style={styles.mobileTopBar}>
          <div style={styles.mobileTopLeft}>
            {!isHostedEditor() && <button
              onClick={handleBackToDashboard}
              style={styles.mobileBackBtn}
              title="Back to home"
              aria-label="Back to home"
            >
              <Icon name="chevron-left" size={20} />
            </button>}
            <ProjectNameControl name={projectName} fallback="SoftN Agent" hosted={isHostedEditor()} textStyle={styles.mobileProjectName} />
          </div>
          <div style={styles.mobileTopRight}>
            <SaveStatusIndicator compact />
            <MobileProjectMenu />
          </div>
        </div>

        <div style={styles.mobileContent} id={MAIN_ID} tabIndex={-1} aria-label="Work area">
          {mobilePanel === 'chat' && (
            <div style={styles.mobilePanel}>
              <AIChat onOpenSettings={() => setMobilePanel('settings')} />
            </div>
          )}
          {mobilePanel === 'canvas' && (
            <div style={styles.mobilePanel}>
              <VisualCanvas onStartBrief={handleNewProject} onShowChat={() => setMobilePanel('chat')} />
              {/* The log, under the preview as it is on a desktop: what the app and Studio said. */}
              <BottomDrawer />
            </div>
          )}
          {mobilePanel === 'files' && (
            <section style={styles.mobilePanel} className="st-panel-body" aria-label="Files">
              <FilesPanel />
            </section>
          )}
          {mobilePanel === 'data' && (
            <section style={styles.mobilePanel} aria-label="Data">
              <Deferred>
                <StudioDataWorkspace
                  onOpenFile={(path) => {
                    useWorkspaceStore.getState().setActiveFilePath(path);
                    setMobilePanel('canvas');
                  }}
                />
              </Deferred>
            </section>
          )}
          {mobilePanel === 'pages' && (
            <section style={styles.mobilePanel} className="st-panel-body" aria-label="Pages">
              <PagesPanel />
            </section>
          )}
          {mobilePanel === 'history' && (
            <section style={styles.mobilePanel} className="st-panel-body" aria-label="History">
              <HistoryPanel />
            </section>
          )}
          {mobilePanel === 'settings' && (
            <div style={styles.mobilePanel}>
              <Deferred><SettingsPanel /></Deferred>
            </div>
          )}
        </div>
        {/* Every panel the desktop's rail has, so a phone can reach every file, and undo any
            change from History: the bar used to offer the chat, the preview and the settings. */}
        {/* The class is what tells the notices' dock that these tabs are under it (styles/studio.css, .st-pwa-dock). */}
        <div className="st-mobile-nav" style={styles.mobileNav} role="group" aria-label="Panels">
          {MOBILE_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setMobilePanel(tab.id)}
              aria-pressed={mobilePanel === tab.id}
              style={{
                ...styles.mobileNavBtn,
                ...(mobilePanel === tab.id ? styles.mobileNavBtnActive : {}),
              }}
            >
              <Icon
                name={tab.icon}
                size={20}
                color={mobilePanel === tab.id ? 'var(--studio-accent)' : 'var(--studio-text-dim)'}
              />
              <span style={styles.mobileNavLabel}>{tab.label}</span>
            </button>
          ))}
        </div>

        {!blueprintApproved && blueprint && view === 'editor' && (
          <Deferred>
            <BlueprintReview
              onApprove={() => {
                useWorkspaceStore.getState().setMode('design');
                // The agent builds the app to the brief; the chat is where that shows.
                if (buildFromBrief()) setMobilePanel('chat');
              }}
              onReviseBrief={() => setView('brief')}
            />
          </Deferred>
        )}
        {setupDialog}
      </div>
    );
  }

  // Desktop editor
  return (
    <div style={styles.root}>
      <SkipToMain />
      <GameEditorHost />
      <DesignerHost key="designer" />
      {bar}
      <TopBar onBackToDashboard={handleBackToDashboard} />
      <div style={styles.main}>
        <LeftRail>{renderLeftPanelContent()}</LeftRail>
        <div style={styles.centerColumn} id={MAIN_ID} tabIndex={-1} aria-label="Work area">
          {isDataOpen && (
            <div style={{ flex: 1, minHeight: 0, display: 'flex', overflow: 'hidden' }}>
              <Deferred>
                <StudioDataWorkspace
                  onOpenFile={(path) => {
                    useWorkspaceStore.getState().setActiveFilePath(path);
                    useWorkspaceStore.getState().setLeftPanel('files');
                  }}
                />
              </Deferred>
            </div>
          )}
          <div style={{ flex: 1, minHeight: 0, display: isDataOpen ? 'none' : 'flex', flexDirection: 'column' }}>
            <VisualCanvas onStartBrief={handleNewProject} />
            <BottomDrawer />
          </div>
        </div>
      </div>
      <StatusBar />
      {!blueprintApproved && blueprint && view === 'editor' && (
        <Deferred>
          <BlueprintReview
            onApprove={() => {
              useWorkspaceStore.getState().setMode('design');
              buildFromBrief();
            }}
            onReviseBrief={() => setView('brief')}
          />
        </Deferred>
      )}
      {setupDialog}
    </div>
  );
};

const styles: Record<string, React.CSSProperties> = {
  root: {
    display: 'flex',
    flexDirection: 'column',
    height: '100vh',
    overflow: 'hidden',
    background: 'var(--studio-bg)',
    color: 'var(--studio-text)',
  },
  main: {
    display: 'flex',
    flex: 1,
    minHeight: 0,
    overflow: 'hidden',
  },
  /** The space under the product bar, for a view that fills the window itself. */
  fill: {
    flex: 1,
    minHeight: 0,
    display: 'flex',
    flexDirection: 'column',
  },
  centerColumn: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    minHeight: 0,
    overflow: 'hidden',
  },
  booting: {
    margin: 'auto',
    fontFamily: 'var(--studio-mono)',
    fontSize: 12,
    color: 'var(--studio-text-muted)',
  },

  // Mobile
  mobileRoot: {
    display: 'flex',
    flexDirection: 'column',
    height: '100vh',
    overflow: 'hidden',
    background: 'var(--studio-bg)',
    color: 'var(--studio-text)',
  },
  mobileTopBar: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    // Room for buttons a finger can press (44px), which the bar's own 44 left none around.
    height: 52,
    padding: '0 8px 0 4px',
    gap: 8,
    borderBottom: '1px solid var(--studio-border)',
    background: 'var(--studio-bg-elevated)',
    flexShrink: 0,
  },
  mobileTopLeft: {
    display: 'flex',
    alignItems: 'center',
    gap: 2,
    minWidth: 0,
    overflow: 'hidden',
  },
  mobileBackBtn: {
    width: 44,
    height: 44,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    border: 'none',
    background: 'transparent',
    color: 'var(--studio-text-muted)',
    borderRadius: 8,
    cursor: 'pointer',
    flexShrink: 0,
    fontFamily: 'inherit',
  },
  mobileProjectName: {
    fontSize: 13,
    fontWeight: 600,
    color: 'var(--studio-text)',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  mobileTopRight: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
    maxWidth: '55%',
  },
  mobileContent: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    minHeight: 0,
    overflow: 'hidden',
  },
  mobilePanel: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    minHeight: 0,
    overflow: 'hidden',
  },
  mobileNav: {
    display: 'flex',
    borderTop: '1px solid var(--studio-border)',
    background: 'var(--studio-bg-elevated)',
    flexShrink: 0,
    paddingBottom: 'env(safe-area-inset-bottom, 0px)',
  },
  mobileNavBtn: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: 3,
    padding: '10px 0 8px',
    border: 'none',
    background: 'transparent',
    color: 'var(--studio-text-dim)',
    cursor: 'pointer',
    position: 'relative',
    fontFamily: 'inherit',
    transition: 'color 0.15s',
  },
  mobileNavBtnActive: {
    color: 'var(--studio-accent)',
    background: 'var(--studio-accent-soft)',
  },
  mobileNavLabel: {
    fontSize: 10,
    fontWeight: 600,
    letterSpacing: '0.2px',
  },
};

export default App;
