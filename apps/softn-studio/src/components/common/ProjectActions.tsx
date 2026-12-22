import { isHostedEditor, requestHostedSave } from '@softn/editor-shared/hostedEditor';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useWorkspaceStore, useVFSStore } from '../../stores';
import { exportAsBundle, projectDownloadName } from '../../lib/exportBundle';
import { prepareHandoff, type HandoffDestination, type ReadyHandoff } from '../../lib/handoff';
import { builderOffered, flipNavigation, prepareBuilderVisit } from '../../lib/builderFlip';
import { unsavedNote } from '../../lib/handEdit';
import { useDownloadStore } from '../../stores/downloadStore';

/**
 * The project's three ways out — Run, Publish, Download .softn — as one hook,
 * so the desktop bar and the mobile menu are the same actions with the same
 * rules rather than two copies that drift. And its way across: Open in
 * Builder, which takes this tab to the visual editor with the project and
 * is offered only where that editor is beside this one (lib/builderFlip.ts).
 *
 * The vocabulary is shared across SoftN: *Preview* is the canvas, *Run* is
 * the bundle in the runtime, *Save project* is this browser's storage,
 * *Download .softn* is a file on disk, *Publish* is the directory.
 *
 * Run and Publish wait while the check holds an error: one the directory
 * would refuse the bundle for, a page that does not parse, logic that does
 * not compile (lib/projectCheck.ts). They used to wait for the first kind
 * only, and handed the runtime an app that could not start. Warnings never
 * hold them back. In an editor hosted by FormLogic, Publish is the way the
 * work goes back to the host, which reviews it there: it still waits only for
 * what the directory would refuse, so a person part way through an edit can
 * always hand their work back. Export never waits: a file on disk can be
 * looked at, and it is the way out when storage has failed or a bundle
 * cannot be staged. It builds from the files in memory and touches no
 * storage, so it works after every kind of save failure.
 */
export interface ProjectActions {
  projectName: string;
  hasFiles: boolean;
  fileCount: number;
  /** The check's findings at level `error`. */
  problemCount: number;
  /** The check holds an error (a refusal, a page that does not parse, logic that does not compile; hosted, a refusal only): Run and Publish wait. */
  refused: boolean;
  preparing: HandoffDestination | null;
  ready: ReadyHandoff | null;
  error: string | null;
  canRun: boolean;
  canPublish: boolean;
  canExport: boolean;
  /** Whether there is a Builder to open the project in: false inside FormLogic and where the two are not on one origin. */
  builderOffered: boolean;
  /** Not held back by the check: a page that does not parse may be what the person is going there to mend. */
  canOpenInBuilder: boolean;
  /** The project is being saved and staged, and this tab is about to leave for the Builder. */
  openingBuilder: boolean;
  run(): void;
  publish(): void;
  exportBundle(): void;
  openInBuilder(): void;
  dismissReady(): void;
  dismissError(): void;
  /** The title for a Run/Publish control in its current state. */
  describe(to: HandoffDestination, idle: string): string;
}

/** Build and download the in-memory project. Storage is not involved. */
export async function exportCurrentProject(): Promise<{ ok: true } | { ok: false; message: string }> {
  const files = useVFSStore.getState().files;
  const projectName = useWorkspaceStore.getState().projectName;
  const log = useWorkspaceStore.getState().addConsoleOutput;
  if (files.size === 0) return { ok: false, message: 'There are no files to download.' };
  // Asked before the file is made: saving a draft meanwhile does not put it in.
  const note = unsavedNote();
  useDownloadStore.getState().clear();
  try {
    await exportAsBundle(files, projectName);
    const name = projectDownloadName(projectName);
    useDownloadStore.getState().say({ name, note });
    log(`Downloaded ${name}, ${files.size} files.${note ? ` ${note}` : ''}`);
    return { ok: true };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    log(`The download failed: ${message}`);
    return { ok: false, message };
  }
}

export function useProjectActions(): ProjectActions {
  const { projectId, projectName, errors } = useWorkspaceStore();
  const { files } = useVFSStore();
  const hasFiles = files.size > 0;
  const problemCount = errors.filter((e) => e.level === 'error').length;
  const blocking = isHostedEditor()
    ? errors.filter((e) => e.level === 'error' && e.type === 'bundle-refused').length
    : problemCount;
  const refused = blocking > 0;
  const scope = useMemo(() => ({ projectId, projectName, files }), [projectId, projectName, files]);
  const activeScope = useRef<typeof scope | null>(scope);
  const pending = useRef<object | null>(null);
  const [state, setState] = useState<{
    scope: typeof scope;
    preparing: HandoffDestination | null;
    ready: ReadyHandoff | null;
    error: string | null;
  }>({ scope, preparing: null, ready: null, error: null });

  // A staged bundle belongs to the exact files/name it was built from. Reset
  // before paint so an edit never leaves a clickable link to an older copy.
  useLayoutEffect(() => {
    activeScope.current = scope;
    pending.current = null;
    setState({ scope, preparing: null, ready: null, error: null });
    return () => {
      activeScope.current = null;
      pending.current = null;
    };
  }, [scope]);

  const { preparing, ready, error } = state.scope === scope
    ? state
    : { preparing: null, ready: null, error: null };

  /**
   * Stage the bundle for the runtime or the publish page, then offer the
   * link. The editor stays where it is: the opening is the person's own
   * click on that link, in a new tab or — if they choose — this one. See
   * lib/handoff.ts for why it is not a window.open here.
   */
  const handOff = useCallback(
    async (to: HandoffDestination) => {
      // Hosted in FormLogic (audit SN-04): only an acknowledged draft counts as
      // handled; a closed channel keeps the project here and is reported.
      const hosted = requestHostedSave();
      if (hosted.handled) {
        const result = await hosted.completion;
        useWorkspaceStore.getState().addConsoleOutput(result.ok
          ? 'Your changes are back in FormLogic.'
          : (result.error ?? 'FormLogic could not take the draft. Your project is still here.'));
        return;
      }
      if (hosted.reason === 'disconnected') {
        useWorkspaceStore.getState().addConsoleOutput('FormLogic is not connected. Your project stays in Agent; try again in a moment.');
        return;
      }
      if (!hasFiles || refused || pending.current || activeScope.current !== scope) return;
      const request = {};
      pending.current = request;
      const isCurrent = () => {
        const workspace = useWorkspaceStore.getState();
        return pending.current === request && activeScope.current === scope
          && workspace.projectId === scope.projectId && workspace.projectName === scope.projectName
          && useVFSStore.getState().files === scope.files;
      };
      const log = useWorkspaceStore.getState().addConsoleOutput;
      setState({ scope, preparing: to, ready: null, error: null });
      try {
        const outcome = await prepareHandoff(to, files, projectName);
        if (!isCurrent()) return;
        if (!outcome.ok) {
          setState({ scope, preparing: null, ready: null, error: outcome.message });
          log(outcome.message);
          return;
        }
        setState({ scope, preparing: null, ready: outcome.ready, error: null });
        log(to === 'runtime' ? 'The app is ready for Runtime. Open it from the link in the bar.' : 'The app is ready for the publish page. Open it from the link in the bar.');
      } catch (err: unknown) {
        if (!isCurrent()) return;
        const message = `The app could not be made ready: ${err instanceof Error ? err.message : String(err)}`;
        setState({ scope, preparing: null, ready: null, error: message });
        log(message);
      } finally {
        if (pending.current === request) pending.current = null;
      }
    },
    [files, hasFiles, projectName, refused, scope],
  );

  /**
   * Save the project, stage it for the Builder and take this tab there. A
   * person who would rather stay (a draft not saved, a run they will not
   * stop) is left where they are; anything else that keeps the project here
   * is said where Run's failures are.
   */
  const [openingBuilder, setOpeningBuilder] = useState(false);
  const leaving = useRef(false);
  const openInBuilder = useCallback(async () => {
    if (!hasFiles || leaving.current) return;
    leaving.current = true;
    setOpeningBuilder(true);
    const log = useWorkspaceStore.getState().addConsoleOutput;
    const stay = (message?: string) => {
      leaving.current = false;
      setOpeningBuilder(false);
      if (message === undefined) return;
      setState((current) => ({ ...current, ready: null, error: message }));
      log(message);
    };
    try {
      const visit = await prepareBuilderVisit();
      if (visit.ok) flipNavigation.go(visit.url);
      else stay(visit.stayed ? undefined : visit.message);
    } catch (err: unknown) {
      stay(`Could not open the project in Builder: ${err instanceof Error ? err.message : String(err)}`);
    }
  }, [hasFiles]);
  // The browser's Back from the Builder can show this page as it was left, mid-way out: it is here again.
  useEffect(() => {
    const shown = (event: PageTransitionEvent) => {
      if (!event.persisted) return;
      leaving.current = false;
      setOpeningBuilder(false);
    };
    window.addEventListener('pageshow', shown);
    return () => window.removeEventListener('pageshow', shown);
  }, []);

  const describe = useCallback(
    (to: HandoffDestination, idle: string) => (preparing === to
      ? 'Getting the app ready…'
      : refused
        ? `Fix ${blocking === 1 ? 'the error' : `the ${blocking} errors`} in the problem list first`
        : hasFiles ? idle : 'No files'),
    [blocking, hasFiles, preparing, refused],
  );

  return {
    projectName,
    hasFiles,
    fileCount: files.size,
    problemCount,
    refused,
    preparing,
    ready,
    error,
    canRun: hasFiles && !refused && preparing === null,
    canPublish: hasFiles && !refused && preparing === null,
    canExport: hasFiles,
    builderOffered: builderOffered(),
    canOpenInBuilder: hasFiles && !openingBuilder,
    openingBuilder,
    openInBuilder: () => void openInBuilder(),
    run: () => void handOff('runtime'),
    publish: () => void handOff('publish'),
    exportBundle: async () => {
      const outcome = await exportCurrentProject();
      setState((current) => ({ ...current, error: outcome.ok ? null : `The .softn file could not be made: ${outcome.message}` }));
    },
    dismissReady: () => setState((current) => ({ ...current, ready: null })),
    dismissError: () => setState((current) => ({ ...current, error: null })),
    describe,
  };
}
