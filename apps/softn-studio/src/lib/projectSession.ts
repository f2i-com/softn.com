import { useAIStore, useEditStore, useVFSStore, useWorkspaceStore } from '../stores';
import { DEFAULT_TOKEN_BUDGET } from '../stores/aiStore';
import { bundleNameFromUrl, resolveBundleUrl } from '@softn/bundle-format/url';
import { appSlug, remixFrom } from '@softn/bundle-format/links';
import { randomUUID } from '@softn/bundle-format/crypto';
import { editorHandoff, fetchSameOriginBundle, type EditorBundle } from '@softn/editor-shared/remoteOpen';
import {
  clearLegacySnapshots,
  deleteProjectRecord,
  hasProjectRecord,
  isGlobalSettingsKey,
  loadActiveProjectId,
  normalizeMode,
  loadGlobalSettings,
  loadProjectRecord,
  readProjectRecord,
  readProjectRecordAnswer,
  type ReadRecord,
  migrateLegacyProject,
  removeRecentProject,
  renameRecentProject,
  saveActiveProjectId,
  saveGlobalSettings,
  saveProjectRecord,
  saveRecentProject,
  sameProjectContent,
  decodeRecordFiles,
  type PersistedFile,
  type PersistedWorkspace,
  type ProjectRecord,
  type SaveFailureReason,
  type SaveResult,
} from './persistence';
import { boundJournal, persistJournal, readPersistedJournal } from './undoJournal';
import { noteRunFromAnotherTab } from './agent/keepAlive';
import { PROJECT_FIELDS, baseAfterMerge, describeParts, hasConflicts, hasParts, mergeProjectRecords, orderChat, type MergeOutcome, type MergeParts } from './projectMerge';
import { DEFAULT_MAX_OUTPUT_TOKENS, PREVIOUS_DEFAULT_MAX_OUTPUT_TOKENS } from './aiProvider';
import type { ChatMessage } from '../types/studio';

/**
 * The life of a project in this tab: which project the stores hold, whether
 * an async action still owns the right to replace it, how many changes it
 * has had, and whether the last of those reached storage.
 *
 * Three counters, each with one job.
 *
 * The workspace *generation* goes up every time something takes the
 * workspace: a new project, an import, a restore, an open from a link, an
 * open from the recent list. An async action claims a generation before its
 * first await and checks it is still the owner before it commits — after
 * every await, because a fetch that ignores its AbortSignal still resolves.
 * A result whose generation has been superseded is dropped without a word:
 * it is not an error that the person moved on.
 *
 * The *revision* goes up with every change to the project in the session.
 * Autosave writes the revision it read; if the revision is still the one it
 * last wrote there is nothing to write, which is what keeps a save from
 * running for every render of an unchanged project.
 *
 * The save *status* is what the bar shows: saved, saving, or failed with
 * the reason. It is a tiny external store so any component can read it.
 */

// --- Workspace generation ---------------------------------------------------

let generation = 0;
let pendingAbort: AbortController | null = null;

export function currentGeneration(): number {
  return generation;
}

/**
 * Take the workspace for an action that will replace the project. The
 * previous in-flight action, if any, has its signal aborted; whether or not
 * it honours that, its ownership check will fail at commit.
 */
export function claimWorkspace(): { generation: number; signal: AbortSignal } {
  generation += 1;
  pendingAbort?.abort();
  pendingAbort = new AbortController();
  return { generation, signal: pendingAbort.signal };
}

export function ownsWorkspace(claimed: number): boolean {
  return generation === claimed;
}

/** Nobody owns the workspace any more: the editor is going away. */
export function releaseWorkspace(): void {
  generation += 1;
  pendingAbort?.abort();
  pendingAbort = null;
}

// --- Revision ---------------------------------------------------------------

let revision = 0;
let hydrating = false;
let lastSaved: { projectId: string; revision: number } | null = null;

/**
 * What this tab last had from storage for the project in the stores, part by
 * part: the record it opened or last wrote, or, after a merged save, what it
 * holds of the merged record (lib/projectMerge.ts). A save that finds a newer
 * stored copy, written by another tab, is merged against it. Null for a
 * project not saved yet.
 */
let synced: ProjectRecord | null = null;
/** A merge kept some part back: storage no longer holds what `synced` says for it, so every save merges. */
let syncedPinned = false;
/**
 * What the last merged save could not write: the parts both tabs changed,
 * and the record it wrote, which holds the other tab's version of them.
 */
interface ReportedConflicts {
  parts: MergeParts;
  written: ProjectRecord;
}
let lastConflicts: ReportedConflicts | null = null;

/** Whether the stores still hold the project a save or a reading was of: while it was awaited another may have taken its place. */
function holdsProject(projectId: string): boolean {
  return useWorkspaceStore.getState().projectId === projectId;
}

function resetSynced(record: ProjectRecord | null): void {
  synced = record;
  syncedPinned = false;
  lastConflicts = null;
}

export function currentRevision(): number {
  return revision;
}

/** A change happened. Returns the new revision. No-op while a record is being applied to the stores. */
export function touchRevision(): number {
  if (!hydrating) revision += 1;
  return revision;
}

/** Whether the revision in the stores is the one last written for this project. */
export function isSavedAt(projectId: string, rev: number): boolean {
  return lastSaved !== null && lastSaved.projectId === projectId && lastSaved.revision === rev;
}

// --- Save status ------------------------------------------------------------

export type SaveStatus =
  | { state: 'idle' }
  | { state: 'saving'; revision: number }
  | { state: 'saved'; revision: number; at: number }
  /** `parts`: a merged save left out what both tabs changed, and these are they, in words; this tab's version of them can be kept. */
  | { state: 'failed'; revision: number; at: number; reason: SaveFailureReason; message: string; parts?: string };

let saveStatus: SaveStatus = { state: 'idle' };
const statusListeners = new Set<() => void>();

export function getSaveStatus(): SaveStatus {
  return saveStatus;
}

export function subscribeSaveStatus(listener: () => void): () => void {
  statusListeners.add(listener);
  return () => {
    statusListeners.delete(listener);
  };
}

function setSaveStatus(next: SaveStatus): void {
  saveStatus = next;
  for (const listener of statusListeners) listener();
}

// A project whose last save failed is in this tab's memory and nowhere else: the bar says so
// and offers the export, and closing or reloading the tab used to lose it without a word (the
// browser's question was asked only for a file being edited by hand, stores/editStore.ts).
// Asked here, where the save's result is known, and only while there is a project to lose.
if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('beforeunload', (event) => {
    if (saveStatus.state !== 'failed' || !hasProjectContent()) return;
    event.preventDefault();
    event.returnValue = '';
  });
}

// --- Sessions ---------------------------------------------------------------

function newProjectId(): string {
  return randomUUID();
}

/**
 * Start a fresh project in the stores, with its own id, keeping the
 * person's display preference and provider configuration. The previous
 * project is not touched in storage: it has its own record under its own
 * id. Returns the new id.
 */
export function beginNewProjectSession(): string {
  const theme = useWorkspaceStore.getState().themePreview;
  const projectId = newProjectId();
  hydrating = true;
  try {
    useWorkspaceStore.getState().reset();
    useWorkspaceStore.setState({ projectId, themePreview: theme });
    useVFSStore.getState().reset();
    useAIStore.getState().resetSession();
    // Drafts of files edited by hand are of the project that is going away.
    useEditStore.getState().closeAll();
  } finally {
    hydrating = false;
  }
  revision = 0;
  lastSaved = null;
  resetSynced(null);
  setSaveStatus({ state: 'idle' });
  return projectId;
}

/** Start a successfully decoded import from a clean project session. */
export function resetProjectSessionForImport(): string {
  return beginNewProjectSession();
}

/** Whether the stores hold anything worth keeping. */
export function hasProjectContent(): boolean {
  const ws = useWorkspaceStore.getState();
  return Boolean(ws.projectId) && (useVFSStore.getState().files.size > 0 || ws.projectName.trim().length > 0);
}

/** The workspace fields that are the project, as a record holds them. */
function projectFields(): Pick<PersistedWorkspace, (typeof PROJECT_FIELDS)[number]> {
  const ws = useWorkspaceStore.getState();
  return {
    projectName: ws.projectName,
    brief: ws.brief ? (({ referenceImages: _referenceImages, ...rest }) => rest)(ws.brief) : null,
    blueprint: ws.blueprint,
    taskGraph: ws.taskGraph,
    blueprintApproved: ws.blueprintApproved,
    mode: ws.mode,
    // Absent when there is none, as in a record from before it was kept: the two compare as the same.
    ...(ws.remixOf ? { remixOf: ws.remixOf } : {}),
  };
}

/** The stores as a record at revision `rev`, or null when there is no project. */
export function collectProjectRecord(rev: number, now = Date.now()): ProjectRecord | null {
  const ws = useWorkspaceStore.getState();
  if (!ws.projectId) return null;
  const ai = useAIStore.getState();
  const files: PersistedFile[] = [];
  for (const file of useVFSStore.getState().files.values()) {
    files.push({
      path: file.path,
      mimeType: file.mimeType,
      lastModified: file.lastModified,
      lastModifiedBy: file.lastModifiedBy,
      version: file.version,
      content: file.content,
    });
  }
  return {
    projectId: ws.projectId,
    schemaVersion: 1,
    revision: rev,
    savedAt: now,
    workspace: {
      ...projectFields(),
      projectId: ws.projectId,
      leftPanel: ws.leftPanel,
      leftPanelExpanded: ws.leftPanelExpanded,
      // Kept for an older Studio (a cached service worker, say) opening
      // this record: its reader requires them. This one ignores them.
      rightSidebarOpen: true,
      bottomDrawerOpen: ws.bottomDrawerOpen,
      bottomTab: ws.bottomTab,
      advancedMode: false,
      activePageId: ws.activePageId,
      activeFilePath: ws.activeFilePath,
      selectedComponentId: null,
      devicePreset: ws.devicePreset,
      zoom: ws.zoom,
      themePreview: ws.themePreview,
      consoleOutput: ws.consoleOutput,
    },
    files,
    session: {
      messages: ai.messages,
      // The runs and tokens counted against the session's limits are this tab's, for as long as
      // the project is open in it: they are not the project's, and are not saved with it. They
      // were, so a project came back with yesterday's count, and one that had had its runs was
      // refused another "this session" on the day it was opened. The three fields stay, at zero,
      // for an older Studio (a cached service worker, say) opening this record: its reader
      // requires them.
      iterationsUsed: 0,
      tokensUsed: 0,
      filesChanged: 0,
    },
    undo: persistJournal(useVFSStore.getState().journal),
  };
}

/**
 * Put a record into the stores. Workspace, files and chat come from the
 * same record, so they are the same revision by construction. The theme
 * stays as it is: it follows the product bar, not the saved project.
 */
export function applyProjectRecord(record: ProjectRecord): void {
  const theme = useWorkspaceStore.getState().themePreview;
  const ws = record.workspace;
  hydrating = true;
  try {
    // Drafts of files edited by hand were of the project this one replaces.
    useEditStore.getState().closeAll();
    useWorkspaceStore.getState().reset();
    useWorkspaceStore.setState({
      projectName: ws.projectName,
      projectId: record.projectId,
      brief: ws.brief ? { ...ws.brief, referenceImages: [] } : null,
      blueprint: ws.blueprint,
      taskGraph: ws.taskGraph,
      blueprintApproved: ws.blueprintApproved,
      mode: normalizeMode(ws.mode),
      remixOf: appSlug(ws.remixOf),
      leftPanel: ws.leftPanel as never,
      leftPanelExpanded: ws.leftPanelExpanded,
      bottomDrawerOpen: ws.bottomDrawerOpen,
      bottomTab: ws.bottomTab as never,
      activePageId: ws.activePageId,
      activeFilePath: ws.activeFilePath,
      devicePreset: ws.devicePreset as never,
      zoom: ws.zoom,
      themePreview: theme,
      consoleOutput: ws.consoleOutput,
      errors: [],
    });
    useAIStore.setState({
      messages: record.session.messages,
      draftMessage: '',
      lastFailure: null,
      // Opening a project begins a session: what a record written by an older Studio counts
      // is not taken up (see collectProjectRecord).
      iterationsUsed: 0,
      tokensUsed: 0,
      filesChanged: 0,
      agentState: 'idle',
      currentStep: '',
    });
    useVFSStore.getState().reset();
    useVFSStore.getState().hydrateFiles(decodeRecordFiles(record));
    // A project saved before the journal existed has none: its steps' Undo is explained, not offered.
    useVFSStore.getState().hydrateJournal(readPersistedJournal(record.undo));
  } finally {
    hydrating = false;
  }
  revision = record.revision;
  lastSaved = { projectId: record.projectId, revision: record.revision };
  resetSynced(record);
  setSaveStatus({ state: 'saved', revision: record.revision, at: record.savedAt });
}

const byPath = (files: readonly PersistedFile[]) => new Map(files.map((file) => [file.path, file]));

/**
 * Bring into the stores what a merged save took from storage: the other tab's
 * changes. A part is brought in only when this tab still holds what the save
 * collected for it; one the person changed while the save was in flight is
 * left as it is, and the next save meets both changes. Answers what was
 * brought in. The undo data is always brought in. The session's counts of runs
 * and tokens are not: they are each tab's own.
 */
function bringIn(collected: ProjectRecord, merge: MergeOutcome): MergeParts {
  const merged = merge.record;
  const applied: MergeParts = { files: [], fields: [], messages: [] };
  hydrating = true;
  try {
    const vfs = useVFSStore.getState();
    const wroteFiles = byPath(collected.files);
    const mergedFiles = byPath(merged.files);
    const changes: Parameters<typeof vfs.takeInFiles>[0] = [];
    for (const path of merge.taken.files) {
      if (vfs.files.get(path)?.content !== wroteFiles.get(path)?.content) continue;
      const file = mergedFiles.get(path);
      changes.push({ path, content: file?.content, lastModifiedBy: file?.lastModifiedBy });
      applied.files.push(path);
    }
    vfs.takeInFiles(changes);

    const now = projectFields();
    const patch: Record<string, unknown> = {};
    for (const field of merge.taken.fields) {
      if (JSON.stringify(now[field]) !== JSON.stringify(collected.workspace[field])) continue;
      const value = merged.workspace[field];
      if (field === 'brief') {
        // The reference images are not saved: this tab's stay with the brief.
        patch.brief = value ? { ...(value as object), referenceImages: useWorkspaceStore.getState().brief?.referenceImages ?? [] } : null;
      } else {
        patch[field] = field === 'mode' ? normalizeMode(String(value)) : field === 'remixOf' ? appSlug(value) : value;
      }
      applied.fields.push(field);
    }
    if (applied.fields.length > 0) useWorkspaceStore.setState(patch);

    const ai = useAIStore.getState();
    const wroteMessages = new Map(collected.session.messages.map((m) => [m.id, m]));
    const mergedMessages = new Map(merged.session.messages.map((m) => [m.id, m]));
    let messages = ai.messages;
    const added: ChatMessage[] = [];
    for (const id of merge.taken.messages) {
      const index = messages.findIndex((m) => m.id === id);
      if ((index < 0 ? undefined : messages[index]) !== wroteMessages.get(id)) continue;
      const message = mergedMessages.get(id);
      // An agent run the other tab saved while it still had it open is that tab's to drive: the
      // timeline here says so, in place of offering to continue it (agent/keepAlive.ts).
      if (message?.run) {
        const status = message.run.status;
        noteRunFromAnotherTab(message.run.id, status === 'running' || status === 'waiting' ? 'working' : status === 'paused' ? 'paused' : 'ended');
      }
      messages = [...messages];
      // Gone from the merge and not here either (one of the other tab's, left out of a merged chat
      // at the most it keeps): there is nothing to take out. Taken out at place -1, this tab's
      // newest message went instead.
      if (!message) {
        if (index >= 0) messages.splice(index, 1);
      } else if (index >= 0) messages[index] = message;
      else added.push(message);
      applied.messages.push(id);
    }
    // A message new here goes where the merged record has it, among this tab's own (orderChat).
    // It was put by its time alone, so one said after a clock was put back went among the
    // oldest, where the cap below cut it, and this tab's next save took it out of storage.
    if (added.length > 0) {
      const keep = new Map([...messages, ...added].map((m) => [m.id, m]));
      messages = orderChat([messages, merged.session.messages], keep);
    }
    // The session's counts stay this tab's own: what another tab spent is that tab's session.
    useAIStore.setState({ messages: messages.length > 200 ? messages.slice(-200) : messages });

    // Undo data: the other tab's new entries are added and the ones it used up go. One both
    // have stays as this tab has it.
    if (merge.taken.journal.length > 0) {
      const taken = new Set(merge.taken.journal);
      const theirs = readPersistedJournal({ version: 1, entries: (merged.undo?.entries ?? []).filter((entry) => taken.has(entry.id)) });
      const journal = useVFSStore.getState().journal;
      const have = new Set(journal.map((entry) => entry.id));
      const kept = new Set((merged.undo?.entries ?? []).map((entry) => entry.id));
      const next = [...journal.filter((entry) => !taken.has(entry.id) || kept.has(entry.id)), ...theirs.filter((entry) => !have.has(entry.id))];
      useVFSStore.setState({ journal: boundJournal(next.sort((a, b) => a.at - b.at)) });
    }
  } finally {
    hydrating = false;
  }
  return applied;
}

/** The person's provider settings into the AI store. */
function applyGlobalSettings(): void {
  const settings = loadGlobalSettings();
  if (!settings) return;
  useAIStore.setState({
    providers: settings.providers,
    activeProviderId: settings.activeProviderId,
    modelProfile: settings.modelProfile,
  });
  // Through the setters, so a value written by an older Studio with wider
  // bounds lands clamped rather than as written. Absent means the default.
  const ai = useAIStore.getState();
  ai.setMaxIterations(settings.maxIterations);
  // Settings saved before the agent loop (no agentSettings) carry the
  // single-shot budget of 50,000 tokens, which an agent run spends in a few
  // steps. They are raised to the agent default once; a budget chosen since
  // is kept as chosen.
  ai.setTokenBudget(settings.agentSettings === undefined ? Math.max(settings.tokenBudget, DEFAULT_TOKEN_BUDGET) : settings.tokenBudget);
  if (settings.requestTimeoutMs !== undefined) ai.setRequestTimeoutMs(settings.requestTimeoutMs);
  // Every Studio saved the output cap whether or not it was changed, so a
  // saved 16,384 is almost always the old default, which a reasoning model
  // can spend thinking. It is read as the current default.
  if (settings.maxOutputTokens !== undefined) {
    ai.setMaxOutputTokens(settings.maxOutputTokens === PREVIOUS_DEFAULT_MAX_OUTPUT_TOKENS ? DEFAULT_MAX_OUTPUT_TOKENS : settings.maxOutputTokens);
  }
  if (settings.agentSettings !== undefined) ai.updateAgentSettings(settings.agentSettings);
  if (settings.toolProtocols !== undefined) useAIStore.setState({ toolProtocols: stripHostedToolProtocols(settings.toolProtocols) });
  if (settings.streamModes !== undefined) useAIStore.setState({ streamModes: settings.streamModes });
}

function stripHostedToolProtocols(protocols: Record<string, 'native' | 'text'>): Record<string, 'native' | 'text'> {
  return Object.fromEntries(Object.entries(protocols).filter(([key]) => !key.startsWith('formlogic:')));
}

/** The AI store's settings part to its own key. Returns the write's result. */
export function persistGlobalSettings(): SaveResult {
  const ai = useAIStore.getState();
  return saveGlobalSettings({
    providers: ai.providers,
    activeProviderId: ai.activeProviderId,
    modelProfile: ai.modelProfile,
    maxIterations: ai.maxIterations,
    tokenBudget: ai.tokenBudget,
    requestTimeoutMs: ai.requestTimeoutMs,
    maxOutputTokens: ai.maxOutputTokens,
    agentSettings: ai.agentSettings,
    toolProtocols: stripHostedToolProtocols(ai.toolProtocols),
    streamModes: ai.streamModes,
  });
}

// --- Autosave ---------------------------------------------------------------

export interface AutosaveController {
  /** Save now if anything changed since the last save. Resolves with that save's result. */
  flush(): Promise<SaveResult>;
  stop(): void;
}

export interface AutosaveOptions {
  /** Quiet time after the last change before a save. */
  debounceMs?: number;
  /** The longest a change may wait while more keep arriving. */
  maxWaitMs?: number;
  save?: typeof saveProjectRecord;
  now?: () => number;
  /**
   * Take in what another tab saves to this project as soon as it is saved,
   * rather than at this tab's next save (see {@link startProjectAutosave}).
   * Studio's editor turns it on.
   */
  live?: boolean;
}

const NOTHING_TO_SAVE: SaveResult = { ok: true };

/** The project another tab said it deleted, while this tab has it open (see performDeletionCheck). */
let toldDeleted: string | null = null;

/** Where a tab says it has saved a project, for the other tabs of this origin. */
const SAVES_CHANNEL = 'softn-studio-project-saves';

/** What a tab says when it has saved: which project, and the revision it wrote. */
interface SavedNotice {
  projectId: string;
  revision: number;
}

/** What a tab says when it has deleted a project from the list. */
interface DeletedNotice {
  projectId: string;
  deleted: true;
}

function readNotice(data: unknown): SavedNotice | DeletedNotice | null {
  const notice = data as Partial<SavedNotice & { deleted: unknown }> | null;
  if (!notice || typeof notice.projectId !== 'string') return null;
  if (notice.deleted === true) return { projectId: notice.projectId, deleted: true };
  return typeof notice.revision === 'number' ? { projectId: notice.projectId, revision: notice.revision } : null;
}

/** The channel of the live autosave, while there is one. */
let liveChannel: BroadcastChannel | null = null;

/** Tell the other tabs that this one has saved `projectId` at `revision`. */
function announceSaved(projectId: string, revision: number): void {
  try {
    liveChannel?.postMessage({ projectId, revision } satisfies SavedNotice);
  } catch {
    // A closed channel: the other tabs take the save in at their own next save, as before.
  }
}

/**
 * Tell the other tabs that `projectId` was deleted here: one that has it open
 * says so at once (see {@link startProjectAutosave}). On the live channel when
 * there is one, else on a channel opened for the one notice.
 */
function announceDeleted(projectId: string): void {
  const notice: DeletedNotice = { projectId, deleted: true };
  try {
    if (liveChannel) {
      liveChannel.postMessage(notice);
    } else if (typeof BroadcastChannel !== 'undefined') {
      const channel = new BroadcastChannel(SAVES_CHANNEL);
      channel.postMessage(notice);
      channel.close();
    }
  } catch {
    // Not told: a tab that has it open learns of it at its next save, which storage refuses.
  }
}

/** Said in a tab that has the project open when another tab deletes it. */
export const DELETED_IN_ANOTHER_TAB = 'Deleted in another tab. Keep it to save it here again, or close it.';

/**
 * A line for the log that is not a change to save. Said on taking in
 * another tab's save, a change would make a save of this tab's own, which
 * the other tab would hear and answer in turn.
 */
function noteQuietly(line: string): void {
  hydrating = true;
  try {
    useWorkspaceStore.getState().addConsoleOutput(line);
  } finally {
    hydrating = false;
  }
}

/**
 * After a merge, saved or only read: bring the other tab's parts in, move
 * the base on, and count the revision from what storage now holds.
 */
function settleMerge(collected: ProjectRecord, base: ProjectRecord, merged: MergeOutcome, rev: number): void {
  const applied = bringIn(collected, merged);
  const next = baseAfterMerge(base, collected, merged.record, applied);
  synced = next.base;
  syncedPinned = next.pinned;
  lastConflicts = hasConflicts(merged.conflicts) ? { parts: merged.conflicts, written: merged.record } : null;
  // Above what either tab wrote, and still counting what changed here meanwhile.
  revision = merged.record.revision + (revision - rev);
  lastSaved = { projectId: collected.projectId, revision: merged.record.revision };
  const brought = describeParts(applied);
  if (brought) noteQuietly(`Brought in what another tab saved: ${brought}.`);
}

/** Saved, or saved with the parts both tabs changed left out: said in the bar. */
function reportSaved(rev: number, at: number, failedAt: number): void {
  if (lastConflicts) {
    const parts = describeParts(lastConflicts.parts);
    setSaveStatus({
      state: 'failed',
      revision: rev,
      at: failedAt,
      reason: 'conflict',
      parts,
      message: `${parts} changed in another tab as well as in this one, so this tab’s version was not saved over the other tab’s. The rest of this tab’s changes are saved. Keep this tab’s version, or reload to continue from the saved copy.`,
    });
  } else {
    setSaveStatus({ state: 'saved', revision: rev, at });
  }
}

/**
 * The workspace fields that are the project. Validation errors are derived
 * from the files and re-derived on every restore; the dirty flag and the
 * theme are session state. None of those is a reason to write the record,
 * and counting them was one write per open for nothing.
 */
type WorkspaceSnapshot = ReturnType<typeof useWorkspaceStore.getState>;
const NON_PROJECT_WORKSPACE_KEYS = new Set<keyof WorkspaceSnapshot>(['errors', 'isDirty', 'themePreview']);

function workspaceProjectChanged(state: WorkspaceSnapshot, previous: WorkspaceSnapshot): boolean {
  for (const key of Object.keys(state) as Array<keyof WorkspaceSnapshot>) {
    if (typeof state[key] === 'function' || NON_PROJECT_WORKSPACE_KEYS.has(key)) continue;
    if (!Object.is(state[key], previous[key])) return true;
  }
  return false;
}

/**
 * The id of a project opened from the legacy keys that could not be
 * migrated at start. Once a later save of it has committed and read back
 * equal, the legacy keys have a verified replacement and are removed.
 */
let legacyPendingId: string | null = null;

/**
 * Watch the stores and write the project record after changes settle.
 *
 * Every store change bumps the revision and arms a short timer; more
 * changes push the timer back, up to `maxWaitMs`, so a streaming AI turn
 * does not put off the checkpoint for good. A save writes the revision it
 * read; a second flush with the same revision writes nothing. A failure
 * is reported through the save status and stays there until a later save
 * succeeds — the project is still in memory and still exportable, and the
 * bar says so. The AI store's settings part goes to its own key on its
 * own; the project record never carries it.
 *
 * Live, every save is announced to the other tabs of this origin, and a save
 * another tab announces for this project is taken in at once: a tab used to
 * learn of it only at its own next save, so an idle tab showed an old copy
 * for as long as nobody touched it. Taking in is the same merge as a save. A
 * tab with work of its own not saved yet saves it, merged, once; a tab with
 * none only reads, brings in what the other tab changed and writes nothing,
 * so hearing of a save does not make a save, and two tabs cannot set each
 * other off. (One thing counts as work not saved yet though the tab is not
 * touched: its version of a part a conflict kept out of storage, once the
 * other tab has put its own back as it was. That is saved, once.) Nothing
 * this tab holds and has not saved is put over: a part changed in both is a
 * conflict, said in the bar, as at any save. A tab in the middle of an agent
 * run takes saves in the same way; a file it brings in gets a new version,
 * so the agent's next write to it is refused until the agent has read it
 * again (executeTool.ts).
 */
export function startProjectAutosave(options: AutosaveOptions = {}): AutosaveController {
  const debounceMs = options.debounceMs ?? 800;
  const maxWaitMs = options.maxWaitMs ?? 5000;
  const save = options.save ?? saveProjectRecord;
  const now = options.now ?? (() => Date.now());

  let timer: ReturnType<typeof setTimeout> | null = null;
  let firstChangeAt: number | null = null;
  let chain: Promise<SaveResult> = Promise.resolve(NOTHING_TO_SAVE);
  let stopped = false;
  let channel: BroadcastChannel | null = null;
  try {
    if (options.live && typeof BroadcastChannel !== 'undefined') channel = new BroadcastChannel(SAVES_CHANNEL);
  } catch {
    // Firefox throws here with site data refused, which is no reason to lose the page:
    // with no storage to save to, there is no other tab's save to hear of.
  }
  // Not a reason for a process to stay up (Node, in tests); a browser has no unref.
  (channel as { unref?: () => void } | null)?.unref?.();
  if (channel) liveChannel = channel;

  async function performSave(): Promise<SaveResult> {
    if (stopped || !hasProjectContent()) return NOTHING_TO_SAVE;
    const rev = revision;
    const record = collectProjectRecord(rev, now());
    if (!record) return NOTHING_TO_SAVE;
    if (isSavedAt(record.projectId, rev)) return NOTHING_TO_SAVE;
    setSaveStatus({ state: 'saving', revision: rev });
    // The revision of this project this tab last read or wrote: when storage holds a later one,
    // another tab saved since, and the save is merged with it part by part (projectMerge.ts).
    // After a merge that kept a part back, storage is not what this tab last had whatever its
    // revision, and every save is merged.
    const seen = lastSaved !== null && lastSaved.projectId === record.projectId ? lastSaved.revision : undefined;
    const lastSeen = seen !== undefined && syncedPinned ? -1 : seen;
    const base = synced !== null && synced.projectId === record.projectId ? synced : null;
    let merge: MergeOutcome | null = null;
    const reconcile = base
      ? (stored: ProjectRecord) => {
          merge = mergeProjectRecords(base, record, stored, Math.max(rev, stored.revision + 1));
          return merge.record;
        }
      : undefined;
    const result = await save(record, lastSeen, reconcile);
    if (stopped) return result;
    const merged = merge as MergeOutcome | null;
    const written = merged ? merged.record : record;
    // Another project took this one's place while its save was on its way (the open project
    // deleted from the list starts a new session without waiting for one). The save stands and
    // the other tabs are told of it. What it took from storage is not brought in, and its
    // result is not said in the bar: the stores and the bar are that other project's now.
    if (!holdsProject(record.projectId)) {
      if (result.ok && channel) announceSaved(record.projectId, written.revision);
      return result;
    }
    if (result.ok) {
      if (merged && base) {
        settleMerge(record, base, merged, rev);
      } else {
        resetSynced(record);
        lastSaved = { projectId: record.projectId, revision: rev };
      }
      if (channel) announceSaved(record.projectId, written.revision);
      saveActiveProjectId(record.projectId);
      // As it was written: after a merge the name may be the one another tab gave it.
      saveRecentProject({
        id: record.projectId,
        name: written.workspace.projectName || 'Untitled app',
        target: written.workspace.blueprint?.target ?? 'web',
        lastModified: new Date(record.savedAt).toLocaleString(),
      });
      reportSaved(rev, record.savedAt, now());
      if (legacyPendingId === record.projectId) {
        // The legacy snapshot's replacement has committed; read it back before
        // the old keys go, as the start-up migration would have.
        const readBack = await loadProjectRecord(record.projectId);
        if (readBack && sameProjectContent(written, readBack)) {
          clearLegacySnapshots();
          legacyPendingId = null;
        }
      }
      // Changes arrived while the write was in flight: they are the next save.
      if (revision !== written.revision) schedule();
    } else {
      // Refused because storage no longer has the project: in the words of the other tab's notice when there was one.
      const message = result.reason === 'deleted' && toldDeleted === record.projectId ? DELETED_IN_ANOTHER_TAB : result.message;
      setSaveStatus({ state: 'failed', revision: rev, at: now(), reason: result.reason, message });
    }
    return result;
  }

  /** Another tab saved this project: take it in now (see above). */
  async function performPickUp(): Promise<SaveResult> {
    if (stopped || !hasProjectContent()) return NOTHING_TO_SAVE;
    const rev = revision;
    const record = collectProjectRecord(rev, now());
    if (!record) return NOTHING_TO_SAVE;
    // Work here not saved yet: a save, which merges with what the other tab saved and writes once.
    if (!isSavedAt(record.projectId, rev)) return performSave();
    const base = synced !== null && synced.projectId === record.projectId ? synced : null;
    if (!base || lastSaved === null) return NOTHING_TO_SAVE;
    const read = await readProjectRecord(record.projectId);
    if (stopped || !holdsProject(record.projectId)) return NOTHING_TO_SAVE;
    // Changed here while it was read: that is work to save, and the save merges.
    if (revision !== rev) return performSave();
    // A copy that does not read whole is not merged (saveProjectRecord says why at the next save).
    if (!read || read.leftOut.length > 0 || read.record.revision <= lastSaved.revision) return NOTHING_TO_SAVE;
    const stored = read.record;
    const merged = mergeProjectRecords(base, record, stored, stored.revision);
    // Nothing here differs from the base but what a conflict kept back. While the other tab's
    // version of such a part stands, the merge is what storage holds and there is nothing to
    // write. Once the other tab has put its own back as it was, the merge takes this tab's
    // version, which storage does not hold: that is work to save. Settled unwritten it was
    // called "Saved", and the next save this tab heard of put the stored copy over it here.
    if (hasParts(merged.kept)) {
      touchRevision();
      return performSave();
    }
    settleMerge(record, base, merged, rev);
    reportSaved(revision, stored.savedAt, now());
    if (revision !== stored.revision) schedule();
    return NOTHING_TO_SAVE;
  }

  function pickUp(): void {
    chain = chain.then(performPickUp, performPickUp);
  }

  /**
   * Another tab deleted this project from the list. It is said in the bar at
   * once, with what can be done: keep it (saved again) or close it. Nothing
   * is written, and the saves that follow are refused while storage has no
   * copy (persistence.ts, DELETED_ELSEWHERE): the deletion is not undone
   * unless the person says so, and nothing this tab holds is lost unless the
   * person says so. Said only of a project storage has had from this tab, and
   * only when storage indeed no longer holds it.
   */
  async function performDeletionCheck(projectId: string): Promise<SaveResult> {
    const held = () => !stopped && holdsProject(projectId) && lastSaved !== null && lastSaved.projectId === projectId;
    if (!held()) return NOTHING_TO_SAVE;
    const there = await hasProjectRecord(projectId);
    if (!held() || there !== false) return NOTHING_TO_SAVE;
    toldDeleted = projectId;
    setSaveStatus({ state: 'failed', revision, at: now(), reason: 'deleted', message: DELETED_IN_ANOTHER_TAB });
    return NOTHING_TO_SAVE;
  }

  /** "Keep it", after another tab deleted the project: written again, whole, as a first save is. */
  function keepDeleted(): Promise<SaveResult> {
    const step = (): SaveResult | Promise<SaveResult> => {
      if (stopped || !hasProjectContent() || saveStatus.state !== 'failed' || saveStatus.reason !== 'deleted') return NOTHING_TO_SAVE;
      lastSaved = null;
      resetSynced(null);
      toldDeleted = null;
      return performSave();
    };
    chain = chain.then(step, step);
    return chain;
  }

  /**
   * "Keep this tab's version", in its turn. The choice changes what this tab is taken to have
   * had from storage, and a save on its way put that back as the save had found it when it
   * landed: pressed during a save, the button did nothing.
   */
  function keep(reported: ReportedConflicts): Promise<SaveResult> {
    const step = (): SaveResult | Promise<SaveResult> => (!stopped && takeAsSeen(reported) ? performSave() : NOTHING_TO_SAVE);
    chain = chain.then(step, step);
    return chain;
  }

  if (channel) {
    channel.onmessage = (event: MessageEvent) => {
      const notice = readNotice(event.data);
      if (!notice || stopped || notice.projectId !== useWorkspaceStore.getState().projectId) return;
      if ('deleted' in notice) {
        const check = () => performDeletionCheck(notice.projectId);
        chain = chain.then(check, check);
        return;
      }
      // Already here: this tab wrote that revision or one after it, or took it in.
      if (lastSaved !== null && lastSaved.projectId === notice.projectId && notice.revision <= lastSaved.revision) return;
      pickUp();
    };
  }

  function run(): Promise<SaveResult> {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    firstChangeAt = null;
    chain = chain.then(performSave, performSave);
    return chain;
  }

  function schedule(): void {
    if (stopped) return;
    const t = now();
    if (firstChangeAt === null) firstChangeAt = t;
    const remaining = Math.max(0, maxWaitMs - (t - firstChangeAt));
    const delay = Math.min(debounceMs, remaining);
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      void run();
    }, delay);
  }

  function onProjectChange(): void {
    if (hydrating) return;
    touchRevision();
    schedule();
  }

  const controller: RunningAutosave = {
    flush: () => run(),
    keep,
    keepDeleted,
    stop: () => {
      stopped = true;
      if (timer !== null) clearTimeout(timer);
      timer = null;
      for (const unsubscribe of unsubscribers) unsubscribe();
      if (running === controller) running = null;
      if (channel) {
        channel.close();
        if (liveChannel === channel) liveChannel = null;
      }
    },
  };
  running = controller;

  // Another tab's change to the provider settings, taken in as it is made.
  // Each tab writes its whole list whenever a setting of its own changes, so
  // a key removed in one tab (a leaked one) was written back by the next
  // setting another tab saved, an agent run's among them. What is taken in
  // is not written back: it is what the store holds.
  let takingSettings = false;
  const onStorage = (event: StorageEvent): void => {
    if (!isGlobalSettingsKey(event.key)) return;
    takingSettings = true;
    try {
      applyGlobalSettings();
    } finally {
      takingSettings = false;
    }
  };
  const listening = typeof window !== 'undefined' && typeof window.addEventListener === 'function';
  if (listening) window.addEventListener('storage', onStorage);

  const unsubscribers = [
    () => {
      if (listening) window.removeEventListener('storage', onStorage);
    },
    useWorkspaceStore.subscribe((state, previous) => {
      if (workspaceProjectChanged(state, previous)) onProjectChange();
    }),
    useVFSStore.subscribe(onProjectChange),
    useAIStore.subscribe((state, previous) => {
      if (
        state.providers !== previous.providers ||
        state.activeProviderId !== previous.activeProviderId ||
        state.modelProfile !== previous.modelProfile ||
        state.maxIterations !== previous.maxIterations ||
        state.tokenBudget !== previous.tokenBudget ||
        state.requestTimeoutMs !== previous.requestTimeoutMs ||
        state.maxOutputTokens !== previous.maxOutputTokens ||
        state.agentSettings !== previous.agentSettings ||
        state.toolProtocols !== previous.toolProtocols ||
        state.streamModes !== previous.streamModes
      ) {
        const written = takingSettings ? null : persistGlobalSettings();
        if (written && !written.ok) {
          useWorkspaceStore.getState().addConsoleOutput(`Provider settings were not saved: ${written.message}`);
        }
      }
      // The chat is the project's. The session's counts are not (collectProjectRecord).
      if (state.messages !== previous.messages) onProjectChange();
    }),
  ];

  return controller;
}

/** The autosave that is running, for what has to save now from outside it. */
interface RunningAutosave extends AutosaveController {
  keep(reported: ReportedConflicts): Promise<SaveResult>;
  keepDeleted(): Promise<SaveResult>;
}
let running: RunningAutosave | null = null;

/** What a save made for an agent run came to (see {@link saveForRun}). */
export interface RunSave {
  /**
   * Why nothing was saved: storage full, refused or not answering, or the
   * project deleted in another tab. Null when the save went through, and
   * where nothing autosaves (a hosted editor).
   */
  failed: { reason: SaveFailureReason; message: string } | null;
  /**
   * The files a save could not write because another tab changed them too:
   * storage kept the other tab's version, and this tab's is in memory only.
   * Empty when nothing conflicts.
   */
  conflicts: string[];
}

/**
 * Save now, where this tab autosaves the project, and answer what came of
 * it. For an agent run, whose summary is to say what it changed, and which
 * is not to end as finished over work that is in this tab's memory only
 * (lib/agent/runAgent.ts). The save's result used to be dropped here, so a
 * run whose every save failed (storage full, storage blocked) ended
 * "Finished" with nothing stored.
 */
export async function saveForRun(completedMessageId?: string): Promise<RunSave> {
  if (!running) return { failed: null, conflicts: [] };
  const result = await running.flush();
  if (completedMessageId && lastConflicts?.parts.messages.includes(completedMessageId)) {
    return { failed: { reason: 'conflict', message: 'Another tab saved a different version of this chat message.' }, conflicts: lastConflicts.parts.files };
  }
  return { failed: result.ok ? null : { reason: result.reason, message: result.message }, conflicts: lastConflicts?.parts.files ?? [] };
}

/**
 * After a merged save left out what both tabs changed: the person chose this
 * tab's version of those parts. Each is taken to be made on top of the other
 * tab's version the save met, so the next save writes it over that one;
 * anything the other tab changed elsewhere is still merged as before. A part
 * the other tab has changed again since is a conflict again, and is said so:
 * the choice was about the version that was reported.
 */
export function keepThisTabsVersion(): Promise<SaveResult> {
  const reported = lastConflicts;
  if (!reported || !running) return Promise.resolve(NOTHING_TO_SAVE);
  // Pressed twice, the choice is still made once, of the version that was reported.
  lastConflicts = null;
  return running.keep(reported);
}

/**
 * After another tab deleted the project open here (the bar says so): the
 * person chose to keep it. It is saved again, whole, under its own id, and
 * goes back on the list.
 */
export function keepDeletedProject(): Promise<SaveResult> {
  if (!running) return Promise.resolve(NOTHING_TO_SAVE);
  return running.keepDeleted();
}

const closedListeners = new Set<() => void>();

/** Told when {@link closeDeletedProject} has closed the project: the editor goes back to the list. */
export function subscribeProjectClosed(listener: () => void): () => void {
  closedListeners.add(listener);
  return () => {
    closedListeners.delete(listener);
  };
}

/**
 * After another tab deleted the project open here: the person chose to let it
 * go. The stores are cleared, as when the open project is deleted in this tab,
 * and nothing is written. The caller has already asked about a draft and
 * stopped a run (lib/replaceProject.ts, beginReplacingProject).
 */
export function closeDeletedProject(): void {
  if (saveStatus.state !== 'failed' || saveStatus.reason !== 'deleted') return;
  claimWorkspace();
  beginNewProjectSession();
  for (const listener of closedListeners) listener();
}

/**
 * Take the other tab's version of the parts in `reported` to be what this tab
 * last had from storage, so that the next save writes this tab's over them.
 * False when the stores no longer hold that project. A file is taken with
 * every spelling of its path: where the two tabs' files differ in capitals
 * alone, the other tab's is under a path this tab does not have.
 */
function takeAsSeen(reported: ReportedConflicts): boolean {
  const base = synced;
  const { parts, written } = reported;
  if (!base || base.projectId !== written.projectId || !holdsProject(base.projectId)) return false;
  const folded = new Set(parts.files.map((path) => path.toLowerCase()));
  const chosen = (file: PersistedFile) => folded.has(file.path.toLowerCase());
  const files = [...base.files.filter((file) => !chosen(file)), ...written.files.filter(chosen)];
  const workspace: PersistedWorkspace = { ...base.workspace };
  for (const field of parts.fields) (workspace as unknown as Record<string, unknown>)[field] = written.workspace[field];
  const theirMessages = new Map(written.session.messages.map((m) => [m.id, m]));
  const messages = base.session.messages.filter((m) => !parts.messages.includes(m.id));
  for (const id of parts.messages) {
    const message = theirMessages.get(id);
    if (message) messages.push(message);
  }
  synced = { ...base, workspace, files, session: { ...base.session, messages } };
  lastConflicts = null;
  touchRevision();
  return true;
}

// --- Rename ------------------------------------------------------------------

/** The longest name a project is given. */
export const PROJECT_NAME_LIMIT = 80;

/** A name as it is kept, or why it cannot be one. */
function checkName(name: string): { name: string } | { error: string } {
  const trimmed = name.replace(/\s+/g, ' ').trim();
  if (!trimmed) return { error: 'A project needs a name.' };
  if (trimmed.length > PROJECT_NAME_LIMIT) return { error: `A name is at most ${PROJECT_NAME_LIMIT} characters.` };
  return { name: trimmed };
}

/**
 * Rename the project open in this tab. The name was set by the brief and
 * nothing else; now it is changed here like any field of the project: saved
 * with it, merged with another tab's changes as one of the project's fields
 * (projectMerge.ts), and taken in by the other tab. Answers why it was not
 * renamed, or null.
 */
export function renameProject(name: string): string | null {
  const checked = checkName(name);
  if ('error' in checked) return checked.error;
  const ws = useWorkspaceStore.getState();
  if (!ws.projectId) return 'There is no project open.';
  if (checked.name !== ws.projectName) ws.setProjectName(checked.name);
  return null;
}

/**
 * Rename a saved project from the list, open in this tab or not. One that is
 * not is renamed in its record: the copy that was read, or the one a tab
 * that has it open saved in between, and never an older copy over a newer.
 * The tabs that have it open are told, as of any save.
 */
export async function renameSavedProject(projectId: string, name: string): Promise<OpenOutcome> {
  const checked = checkName(name);
  if ('error' in checked) return { ok: false, message: checked.error };
  if (useWorkspaceStore.getState().projectId === projectId && hasProjectContent()) {
    const refused = renameProject(checked.name);
    if (refused) return { ok: false, message: refused };
    // Its save renames the entry too, after the list asking has been drawn again.
    renameRecentProject(projectId, checked.name);
    return { ok: true };
  }
  const read = await readProjectRecord(projectId);
  if (!read) return { ok: false, message: 'There is no saved copy of that project in this browser.' };
  // Written back whole, a record read with parts left out would lose them: it is opened first.
  if (read.leftOut.length > 0) return { ok: false, message: 'Its saved copy could not be read whole. Open it, then rename it.' };
  const rename = (from: ProjectRecord): ProjectRecord => ({ ...from, revision: from.revision + 1, savedAt: Date.now(), workspace: { ...from.workspace, projectName: checked.name } });
  let renamed = rename(read.record);
  // A tab that has it open may save between the reading and this write (a run saves at every
  // step). The name is then put on the copy that tab saved, inside the write's own look at
  // storage; refusing said the project had changed "in another tab after it was opened here",
  // of a project that is not open here.
  const result = await saveProjectRecord(renamed, read.record.revision, (stored) => (renamed = rename(stored)));
  // Deleted in another tab between the reading and the write: not put back by a rename.
  if (!result.ok) return { ok: false, message: result.reason === 'deleted' ? 'That project was deleted in another tab.' : result.message };
  renameRecentProject(projectId, checked.name);
  announceSaved(projectId, renamed.revision);
  return { ok: true };
}

// --- Restore and open -------------------------------------------------------

export type RestoreOutcome = { restored: boolean; notice: string | null };

/**
 * The project the start was to open and could not, because the store did not
 * answer in time, with the workspace generation that start held. The
 * dashboard says the store did not answer and offers Try again; pressed once
 * the store answers, that refreshed the list and nothing else, so the project
 * the start had been opening stayed closed until it was found in the list.
 */
let unanswered: { projectId: string; generation: number } | null = null;

/**
 * What the tab starts with.
 *
 * Precedence, in one place so it is the same on every start: the settings
 * key first (the person's providers, whatever project opens); then the
 * record the active-project pointer names; failing that, the legacy
 * single-slot snapshot, migrated; failing that, nothing — the dashboard.
 * A `?open=` link is handled by the caller *after* this returns, and it
 * opens as a new project: it never replaces what was restored, and what was
 * restored keeps its own record. A restore that is superseded while its
 * read is in flight (a StrictMode remount, an import started at once)
 * applies nothing.
 */
export async function restoreSession(now = Date.now()): Promise<RestoreOutcome> {
  const claim = claimWorkspace();
  unanswered = null;
  applyGlobalSettings();
  const activeId = loadActiveProjectId();
  if (activeId) {
    const { answered, read } = await readProjectRecordAnswer(activeId);
    if (!ownsWorkspace(claim.generation)) return { restored: false, notice: null };
    if (read) {
      applyProjectRecord(read.record);
      return { restored: true, notice: announceLeftOut(read) };
    }
    if (!answered) unanswered = { projectId: activeId, generation: claim.generation };
  }
  const migration = await migrateLegacyProject(now);
  if (!ownsWorkspace(claim.generation)) return { restored: false, notice: null };
  if (migration.status === 'none') {
    applyGlobalSettings();
    return { restored: false, notice: null };
  }
  applyGlobalSettings();
  applyProjectRecord(migration.record);
  if (migration.status === 'migrated') {
    saveActiveProjectId(migration.record.projectId);
    saveRecentProject({
      id: migration.record.projectId,
      name: migration.record.workspace.projectName,
      target: migration.record.workspace.blueprint?.target ?? 'web',
      lastModified: new Date(now).toLocaleString(),
    });
    // The old list keyed this project by its name; that entry now points nowhere.
    removeRecentProject(migration.record.workspace.projectName);
    return { restored: true, notice: null };
  }
  // Kept: the project is open from the legacy keys, which stay until a later
  // save of it commits and reads back. The saved status is honest about
  // where it stands.
  lastSaved = null;
  resetSynced(null);
  legacyPendingId = migration.record.projectId;
  setSaveStatus({
    state: 'failed',
    revision: migration.record.revision,
    at: now,
    reason: migration.result.ok ? 'error' : migration.result.reason,
    message: `Your project was opened from the older save, but could not be moved to the new store: ${migration.result.ok ? '' : migration.result.message}`,
  });
  return {
    restored: true,
    notice: 'This project was opened from an older save that could not be moved to project storage. Download the .softn file to keep a copy.',
  };
}

export type OpenOutcome = { ok: true } | { ok: false; message: string };

/**
 * Open the project the start could not ask the store for, now that it may
 * answer. Null when there is none, or when something has taken the workspace
 * since the start (a new app, an example, an import, a project opened from
 * the list): that is the project being worked on now, and it is not replaced.
 * While the store still does not answer, the project is kept for the next try.
 */
export async function reopenUnansweredProject(): Promise<OpenOutcome | null> {
  const pending = unanswered;
  if (!pending || !ownsWorkspace(pending.generation) || hasProjectContent() || loadActiveProjectId() !== pending.projectId) {
    unanswered = null;
    return null;
  }
  const claim = claimWorkspace();
  unanswered = { projectId: pending.projectId, generation: claim.generation };
  const { answered, read } = await readProjectRecordAnswer(pending.projectId);
  if (!ownsWorkspace(claim.generation)) return null;
  if (!answered) return { ok: false, message: 'This browser’s storage still did not answer.' };
  unanswered = null;
  if (!read) return { ok: false, message: 'There is no saved copy of that project in this browser.' };
  applyProjectRecord(read.record);
  const notice = announceLeftOut(read);
  if (notice) useWorkspaceStore.getState().addConsoleOutput(notice);
  return { ok: true };
}

/**
 * A project that opened with parts of its save left out (persistence.ts,
 * readStoredRecord) says so where the person is looking: the sentence is
 * answered for the log, and put in the chat. Null when the record read whole.
 * The message is a change to the project, so the next autosave writes a record
 * that reads whole in place of the one that did not.
 */
function announceLeftOut(read: ReadRecord): string | null {
  if (read.leftOut.length === 0) return null;
  const name = read.record.workspace.projectName.trim() || 'This project';
  const files = read.record.files.length;
  const notice = `${name} was opened from a save that could not be read whole. Its ${files} file${files === 1 ? ' is' : 's are'} here; left out: ${read.leftOut.join(', ')}. Download the .softn file to keep a copy.`;
  useAIStore.getState().addMessage({ id: newProjectId(), role: 'assistant', content: notice, timestamp: Date.now() });
  return notice;
}

/**
 * Claim the workspace before checkpointing the current project. A slow save
 * must not let an older Open click replace a newer import or new project.
 */
export async function openProjectById(projectId: string, checkpoint?: () => Promise<boolean>): Promise<OpenOutcome> {
  const claim = claimWorkspace();
  if (checkpoint) {
    const proceed = await checkpoint();
    if (!ownsWorkspace(claim.generation)) return { ok: false, message: 'Superseded by a later action.' };
    if (!proceed) return { ok: false, message: 'The current project was kept open.' };
  }
  const read = await readProjectRecord(projectId);
  if (!ownsWorkspace(claim.generation)) return { ok: false, message: 'Superseded by a later action.' };
  if (!read) return { ok: false, message: 'There is no saved copy of that project in this browser.' };
  applyProjectRecord(read.record);
  saveActiveProjectId(projectId);
  const notice = announceLeftOut(read);
  if (notice) useWorkspaceStore.getState().addConsoleOutput(notice);
  return { ok: true };
}

/**
 * Delete one project's record and its recent entry. If it is the project in
 * the stores, the stores are cleared too, so autosave does not put it back.
 * A tab that has it open is told, and keeps it or closes it as the person
 * there chooses. The provider settings are not in scope and are not touched.
 */
export async function deleteProject(projectId: string): Promise<OpenOutcome> {
  const deleted = await deleteProjectRecord(projectId);
  if (!deleted.ok) return { ok: false, message: deleted.message };
  announceDeleted(projectId);
  removeRecentProject(projectId);
  if (loadActiveProjectId() === projectId) saveActiveProjectId(null);
  if (useWorkspaceStore.getState().projectId === projectId) {
    claimWorkspace();
    beginNewProjectSession();
  }
  return { ok: true };
}

// --- Remote open ------------------------------------------------------------

/**
 * The `?open=` link, checked: same origin as this page and a .softn path.
 * Null when there is no such parameter. With it, the listed app that
 * `&remix=` says the copy is of.
 */
export function readOpenLink(search: string, origin: string): { url: EditorBundle; remixOf?: string } | { error: string } | null {
  const remix = remixFrom(search);
  const copyOf = remix ? { remixOf: remix } : {};
  const local = editorHandoff(search, 'studio');
  if (local) return { url: local, ...copyOf };
  const params = new URLSearchParams(search);
  const open = params.get('open');
  if (!open) return null;
  try {
    new URL(open, origin);
  } catch {
    return { error: 'The open link is not a valid address.' };
  }
  // The rule (http(s), this origin, no credentials, a .softn) is the bundle
  // contract's; the runtime and the directory apply the same one.
  try {
    return { url: resolveBundleUrl(open, origin), ...copyOf };
  } catch {
    return { error: 'Only a .softn served by this site can be opened from a link.' };
  }
}

/** The bundle's name from its address, from the bundle contract (the directory's `<slug>/bundle.softn` is understood). */
export { bundleNameFromUrl };

export interface RemoteOpenDeps {
  fetch?: typeof fetch;
  /** Import the fetched bundle as the owner of `generation`; must re-check ownership before it commits. */
  importFile: (file: File, generation: number) => Promise<void>;
  log: (line: string) => void;
  /** The app the link says this is a copy of. A hand-off that names one is heard first. */
  remixOf?: string;
}

/**
 * Fetch a bundle from a same-origin link and import it as a new project.
 *
 * The generation is claimed before the fetch starts, so anything that takes
 * the workspace while the response is on its way — a new project, an
 * import, an open from the recent list, the editor unmounting — supersedes
 * it. The check is repeated after each await and the import repeats it
 * before commit, because the fetch may ignore its signal. A superseded
 * result, and any error from one, is dropped without a message: the person
 * has moved on, and a stale "could not open" would be about a project they
 * are no longer looking at.
 */
export async function openRemoteBundle(url: EditorBundle, deps: RemoteOpenDeps): Promise<void> {
  const claim = claimWorkspace();
  try {
    // Redirect-origin check, bounded read, body cancelled when superseded:
    // the shared fetch (@softn/editor-shared) does what Builder's does too.
    const fetched = await fetchSameOriginBundle(url, { fetch: deps.fetch, signal: claim.signal, superseded: () => !ownsWorkspace(claim.generation) });
    if (fetched.kind === 'superseded') return;
    const name = 'handoffId' in url ? fetched.name || 'Game' : bundleNameFromUrl(url);
    await deps.importFile(new File([fetched.bytes], `${name}.softn`), claim.generation);
    if (!ownsWorkspace(claim.generation)) return;
    const remixOf = fetched.remixOf ?? deps.remixOf;
    if (remixOf) useWorkspaceStore.getState().setRemixOf(remixOf);
  } catch (error) {
    if (!ownsWorkspace(claim.generation)) return;
    deps.log(`Could not open ${'handoffId' in url ? 'the game' : url.pathname}: ${error instanceof Error ? error.message : String(error)}`);
  }
}
