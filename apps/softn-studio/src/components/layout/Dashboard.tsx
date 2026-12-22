import React, { useRef, useState, useCallback, useEffect, useLayoutEffect, useMemo } from 'react';
import { MakeBox } from '@softn/brand';
import type { Idea } from '@softn/bundle-format/links';
import { STARTER_APPS, type StarterApp } from '@softn/editor-shared/webStarters';
import { AuthoringWorkspace, DesignerChoices, type EditorLaunch } from '@softn/editor-shared/AuthoringWorkspace';
import { isHostedEditor } from '@softn/editor-shared/hostedEditor';
import { Icon } from '../common/Icon';
import { RenameField } from '../common/ProjectName';
import { WorksOffline } from '../common/WorksOffline';
import { EXAMPLES, type ExampleProject } from '../../examples';
import { useInstalled } from '../../lib/installed';
import { supportsWebApps } from '../../lib/newProject';
import { AILine } from '../ai/AILine';
import { useAIReadiness } from '../ai/AIStatusPill';
import { ProviderSetup } from '../ai/ProviderSetup';
import { useAIStore } from '../../stores';
import groveImage from '../brief/grove.jpg';

/** A recent-list entry with what the dashboard knows about its copy. */
export interface RecentEntry {
  id: string;
  name: string;
  target: string;
  lastModified: string;
  /** A record for this id exists in project storage. */
  saved: boolean;
  /** This is the project currently in memory, saved or not. */
  active: boolean;
  /**
   * Why there is no copy to open, when it is not simply that there is none: the store did
   * not answer in time (`silent`), or the record was written by a newer Studio (`newer`).
   */
  why?: 'silent' | 'newer';
}

export type DashboardOutcome = { ok: true } | { ok: false; message: string };

interface DashboardProps {
  /** What the box holds. It is kept by the page, so that it is still there on the way back from the brief. */
  idea: Idea;
  onIdea: (idea: Idea) => void;
  /** The idea came in the page's address and has not been shown yet. */
  ideaArrived?: boolean;
  /** It has been. */
  onIdeaShown?: () => void;
  /** Make a new project from the idea and have the AI build it. Rejects when its files could not be had. */
  onBuild: (idea: Idea) => Promise<void>;
  /** Open the brief with the idea in it. */
  onMore: (idea: Idea) => void;
  onImportProject?: (file: File) => Promise<DashboardOutcome>;
  /** Open a recent project by id. The in-memory project opens without a read. */
  onOpenRecent?: (id: string) => Promise<DashboardOutcome>;
  /** Take an entry off the list. Nothing else is touched. */
  onRemoveRecent?: (id: string) => void;
  /** Delete a project's saved copy. Explicit, scoped to that id, and offered a download first. */
  onDeleteProject?: (id: string) => Promise<DashboardOutcome>;
  /** Download a saved project as a .softn without opening it. */
  onExportProject?: (id: string) => Promise<DashboardOutcome>;
  /** Give a project a new name: one saved here, open or not. */
  onRenameProject?: (id: string, name: string) => Promise<DashboardOutcome>;
  /** Open one of the bundled examples as a new project. */
  onOpenExample?: (example: ExampleProject) => Promise<void> | void;
  /** Open a copy of a finished app as a new project. Absent in a hosted editor, as are the game and the designers. */
  onOpenStarter?: (app: StarterApp) => Promise<void>;
  /** Open the ready-made 3D game as a new project. */
  onOpenGame?: () => Promise<void>;
  recentProjects?: RecentEntry[];
  /** This browser's storage did not answer in time: said above the list, with a way to ask again. */
  storeSilent?: boolean;
  onRetryStore?: () => void | Promise<void>;
  /** The examples offered; the bundled ones unless a test says otherwise. */
  examples?: readonly ExampleProject[];
}

const TARGET_LABEL: Record<string, string> = { web: 'Web app', desktop: 'Desktop app', dual: 'Web and desktop' };

/** How many recent projects are listed before the rest are asked for. */
const RECENT_SHOWN = 5;

/** Something that works, as the page shows it: a picture, its name, and what it is. */
interface Card {
  id: string;
  name: string;
  kind: string;
  tag: string;
  description: string;
  picture: string;
  game?: boolean;
  open: () => Promise<void> | void;
  /** The same thing written in more than one language: each opens its own. */
  versions?: Array<{ id: string; tag: string; open: () => Promise<void> | void }>;
}

/** How many of them are shown before the rest are asked for. */
const CARDS_SHOWN = 4;

/** The words of a text that say what it is about: not the short ones, nor those any sentence has. */
const words = (text: string): Set<string> => new Set((text.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? [])
  .filter((word) => !/^(?:with|that|this|them|they|then|than|from|into|each|when|where|which|your|have|some|make|made|want|what|like|write|down|keep|place|show|many|much|before|after|small|back)$/.test(word)));

/** The card with the most words in common with the idea (for a game, the game), and whether there are any. */
function nearestCard(cards: readonly Card[], idea: Idea): { card: Card; close: boolean } | null {
  const wanted = words(idea.text);
  const shared = (card: Card) => [...words(`${card.name} ${card.kind} ${card.description}`)].filter((word) => wanted.has(word)).length;
  const game = idea.kind === 'game';
  const fitting = cards.filter((card) => Boolean(card.game) === game);
  const [card] = [...(fitting.length > 0 ? fitting : cards)].sort((a, b) => shared(b) - shared(a));
  return card ? { card, close: Boolean(game && card.game) || shared(card) > 0 } : null;
}

/**
 * How each row of the recent list is named to assistive technology: by its project's name,
 * and, where two rows share a name (a bundle exported and imported again is a second project
 * of the same name), by when it was saved as well, and then by its place among them. Two rows
 * both called "Open Tea Log" could not be told apart without looking.
 */
function distinctRowNames(entries: readonly RecentEntry[]): Map<string, string> {
  const key = (name: string) => name.trim().toLowerCase();
  const byName = new Map<string, RecentEntry[]>();
  for (const entry of entries) byName.set(key(entry.name), [...(byName.get(key(entry.name)) ?? []), entry]);
  const names = new Map<string, string>();
  for (const entry of entries) {
    const same = byName.get(key(entry.name)) ?? [];
    if (same.length < 2) continue;
    const sameTime = same.filter((other) => other.lastModified === entry.lastModified);
    const when = entry.lastModified === 'in memory' ? 'in memory' : `saved ${entry.lastModified}`;
    names.set(entry.id, sameTime.length < 2 ? `${entry.name} (${when})` : `${entry.name} (${when}, ${sameTime.indexOf(entry) + 1} of ${sameTime.length})`);
  }
  return names;
}

/**
 * Agent's start page: the box to say what you want to make, the person's own
 * projects when there are any, and finished things to start from.
 *
 * Without an AI the box still takes the idea. Pressing Build it, or arriving
 * with an idea in the address, then shows the idea with the two ways on from
 * there: connect an AI, or change something that works. The build begins when
 * the person saves the connection with "Save and build", never by itself. An
 * idea in the address where there is an AI is shown the same way, with the
 * button that names it: the same box with the same words and the same button
 * looked as though the first press had done nothing.
 *
 * Recent projects are a list of real buttons: the row opens the project, and
 * rename, download, remove and delete are labelled buttons beside it. Removing
 * and deleting mean different things and say so: removing takes the entry off
 * this list; deleting takes the saved copy out of this browser, asks first,
 * and offers a download before it does. An entry with no saved copy says so.
 *
 * Failures of the async actions land in a live region so they are read
 * out, not just painted.
 */
export const Dashboard: React.FC<DashboardProps> = ({
  idea,
  onIdea,
  ideaArrived = false,
  onIdeaShown,
  onBuild,
  onMore,
  onImportProject,
  onOpenRecent,
  onRemoveRecent,
  onDeleteProject,
  onExportProject,
  onRenameProject,
  onOpenExample,
  onOpenStarter,
  onOpenGame,
  recentProjects = [],
  storeSilent = false,
  onRetryStore,
  examples = EXAMPLES,
}) => {
  const [isDragOver, setIsDragOver] = useState(false);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  /** The store is being asked again: it may take as long to answer as it did not answer before. */
  const [askingStore, setAskingStore] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'error' | 'info'; text: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const importRequest = useRef(0);
  const [importing, setImporting] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [building, setBuilding] = useState(false);
  const [buildError, setBuildError] = useState('');
  const [openingCard, setOpeningCard] = useState<string | null>(null);
  /** Why a card did not open. */
  const [cardError, setCardError] = useState('');
  const [allCards, setAllCards] = useState(false);
  /** The idea is written and the page is about building it: which AI, and the press that starts it. */
  const [asking, setAsking] = useState(false);
  const [designer, setDesigner] = useState<EditorLaunch>();
  const [draftRevision, setDraftRevision] = useState(0);
  const designerTrigger = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (!designer) {
      designerTrigger.current?.focus();
      designerTrigger.current = null;
    }
  }, [designer]);

  useEffect(() => () => { importRequest.current++; }, []);

  const handleFile = useCallback(async (file: File) => {
    if (!/\.(softn|zip|json)$/i.test(file.name)) {
      setNotice({ kind: 'error', text: 'Choose a .softn file, a .zip archive or a .json project file.' });
      return;
    }
    if (!onImportProject) return;
    const request = ++importRequest.current;
    setImporting(true);
    setNotice({ kind: 'info', text: `Opening ${file.name}…` });
    try {
      const outcome = await onImportProject(file);
      if (request !== importRequest.current) return;
      setNotice(outcome.ok ? null : { kind: 'error', text: `Could not open ${file.name}: ${outcome.message}` });
    } catch (err) {
      if (request !== importRequest.current) return;
      setNotice({ kind: 'error', text: `Could not open ${file.name}: ${err instanceof Error ? err.message : String(err)}` });
    } finally {
      if (request === importRequest.current) setImporting(false);
    }
  }, [onImportProject]);

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    const file = e.dataTransfer.files[0];
    if (file) handleFile(file);
  }, [handleFile]);

  const handleOpen = useCallback(async (project: RecentEntry) => {
    if (!onOpenRecent || busyId) return;
    setNotice(null);
    setBusyId(project.id);
    try {
      const outcome = await onOpenRecent(project.id);
      if (!outcome.ok) setNotice({ kind: 'error', text: `Could not open ${project.name}: ${outcome.message}` });
    } catch (err) {
      setNotice({ kind: 'error', text: `Could not open ${project.name}: ${err instanceof Error ? err.message : String(err)}` });
    } finally {
      setBusyId(null);
    }
  }, [onOpenRecent, busyId]);

  const handleExport = useCallback(async (project: RecentEntry) => {
    if (!onExportProject) return;
    setNotice(null);
    try {
      const outcome = await onExportProject(project.id);
      setNotice(outcome.ok ? { kind: 'info', text: `Downloaded ${project.name} as a .softn file.` } : { kind: 'error', text: `Could not download ${project.name}: ${outcome.message}` });
    } catch (err) {
      setNotice({ kind: 'error', text: `Could not download ${project.name}: ${err instanceof Error ? err.message : String(err)}` });
    }
  }, [onExportProject]);

  /**
   * Where the keyboard goes when the control it was on leaves the page: a rename that is kept or
   * cancelled, a delete that is confirmed. It fell to the page, and the next Tab started from the
   * top. Applied after the render that removes the control, and only when nothing else has taken
   * the focus meanwhile (a click elsewhere keeps it where it went).
   */
  const pendingFocus = useRef<{ row: string; control: 'open' | 'rename' | 'delete' } | { selector: string } | 'start' | null>(null);

  const handleDelete = useCallback(async (project: RecentEntry) => {
    if (!onDeleteProject) return;
    setNotice(null);
    setBusyId(project.id);
    // The row the keyboard goes to once this one is gone: the next, else the one before, else
    // the box a new app starts in.
    const at = recentProjects.findIndex((entry) => entry.id === project.id);
    const neighbour = recentProjects[at + 1] ?? recentProjects[at - 1];
    try {
      const outcome = await onDeleteProject(project.id);
      setNotice(outcome.ok ? { kind: 'info', text: `Deleted ${project.name} from this browser.` } : { kind: 'error', text: `Could not delete ${project.name}: ${outcome.message}` });
      pendingFocus.current = !outcome.ok ? { row: project.id, control: 'delete' } : neighbour ? { row: neighbour.id, control: 'open' } : 'start';
    } catch (err) {
      setNotice({ kind: 'error', text: `Could not delete ${project.name}: ${err instanceof Error ? err.message : String(err)}` });
      pendingFocus.current = { row: project.id, control: 'delete' };
    } finally {
      setBusyId(null);
      setConfirmingId(null);
    }
  }, [onDeleteProject, recentProjects]);

  const homeRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLTextAreaElement>(null);
  // pendingFocus, after the render that took the focused control away.
  useEffect(() => {
    const target = pendingFocus.current;
    if (!target) return;
    pendingFocus.current = null;
    // Left on nothing, or in Safari on what is around the button that was pressed.
    const active = document.activeElement;
    if (active?.isConnected && !active.contains(homeRef.current)) return;
    if (target === 'start') {
      const field = boxRef.current;
      field?.focus({ preventScroll: true });
      field?.setSelectionRange(field.value.length, field.value.length);
      return;
    }
    const element = 'selector' in target
      ? homeRef.current?.querySelector<HTMLElement>(target.selector)
      : Array.from(homeRef.current?.querySelectorAll<HTMLElement>('[data-row]') ?? []).find((node) => node.dataset.row === target.row && node.dataset.control === target.control);
    element?.focus();
  });
  const rowNames = useMemo(() => distinctRowNames(recentProjects), [recentProjects]);

  const readiness = useAIReadiness();
  const providers = useAIStore((state) => state.providers);
  const canBuild = isHostedEditor() || readiness.state === 'ready';
  const step = asking && idea.text.trim() !== '';
  // An idea that came in the address was written somewhere else already: what is next is to
  // build it, or to connect the AI that will. Neither happens until the person presses for it.
  useLayoutEffect(() => {
    if (!ideaArrived) return;
    onIdeaShown?.();
    setAsking(true);
  }, [ideaArrived, onIdeaShown]);
  // What was pressed went with the box: the keyboard goes on from the top of what is there instead.
  useEffect(() => {
    if (step) document.getElementById(canBuild ? 'st-step-build' : 'st-step-heading')?.focus({ preventScroll: true });
  // As the page is first shown: an AI connected on it has its own way on.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);
  const install = useInstalled((state) => state.install);

  const cards = useMemo<Card[]>(() => [
    ...(onOpenStarter ? STARTER_APPS.map((app) => ({ ...app, open: () => onOpenStarter(app) })) : []),
    ...(onOpenGame ? [{
      id: 'game', name: 'Maple Shrine', kind: 'Coins to collect as a fox', tag: '3D game', game: true,
      description: 'Walk a fox round a small island and collect five coins.', picture: groveImage, open: onOpenGame,
    }] : []),
    ...(onOpenExample ? [...new Set(examples.map((example) => example.card.name))].map((name) => {
      const same = examples.filter((example) => example.card.name === name);
      const versions = same.map((example) => ({ id: example.id, tag: example.card.tag, open: () => onOpenExample(example) }));
      return { ...same[0].card, ...versions[0], description: same[0].description, versions: versions.length > 1 ? versions : undefined };
    }) : []),
  ], [examples, onOpenExample, onOpenGame, onOpenStarter]);
  const shownCards = allCards ? cards : cards.slice(0, CARDS_SHOWN);
  const nearest = step && !canBuild ? nearestCard(cards, idea) : null;

  async function openCard(name: string, { id, open }: Pick<Card, 'id' | 'open'>) {
    if (openingCard) return;
    setCardError('');
    setOpeningCard(id);
    try {
      await open();
    } catch (error) {
      setCardError(`Could not open ${name}. ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setOpeningCard(null);
    }
  }

  async function build(wanted: Idea) {
    setBuildError('');
    setBuilding(true);
    try {
      await onBuild(wanted);
    } catch (error) {
      setBuildError(`Could not start. ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setBuilding(false);
    }
  }

  const pressBuild = (wanted: Idea) => {
    if (canBuild) { void build(wanted); return; }
    setAsking(true);
    homeRef.current?.scrollTo?.({ top: 0 });
  };

  const cardNotice = (
    <div aria-live="polite" role={cardError ? 'alert' : 'status'}>
      {cardError && <p className="st-notice" data-kind="error">{cardError}</p>}
    </div>
  );
  const drawCard = (card: Card) => {
    const opening = openingCard !== null && (openingCard === card.id || Boolean(card.versions?.some(({ id }) => id === openingCard)));
    return <>
      <button type="button" className="st-card" data-card={card.id} title={card.description}
        aria-busy={opening || undefined} onClick={() => void openCard(card.name, card)}>
        <img src={card.picture} alt="" width={620} height={465} loading="lazy" />
        <span className="st-card-name">{card.name}</span>{' '}
        <span className="st-card-kind">{opening ? 'Opening…' : card.versions ? card.kind : `${card.kind} · ${card.tag}`}</span>
      </button>
      {card.versions && (
        <span className="st-card-versions" role="group" aria-label={`${card.name}, written in`}>
          {card.versions.map((version) => (
            <button key={version.id} type="button" className="st-link-btn" onClick={() => void openCard(card.name, version)}>{version.tag}</button>
          ))}
        </span>
      )}
    </>;
  };

  const openFile = onImportProject && (
    <button type="button" className="st-btn st-btn-sm" onClick={() => fileInputRef.current?.click()} aria-busy={importing || undefined}
      title="A .softn file, a .zip archive or a .json project file, .game.json from Game Studio among them. You can also drop it anywhere on this page.">
      <Icon name="upload" size={15} />
      {importing ? 'Opening…' : 'Open a file'}
    </button>
  );

  // New designer projects go through the same validation and workspace
  // checkpoint as a dropped bundle. Leave the dialog open on import failure.
  const designers = onOpenStarter && onImportProject && <>
    <details className="st-older">
      <summary>Older formats: Flash and .NET</summary>
      <DesignerChoices refresh={draftRevision} start={launch => {
        designerTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        setDesigner(launch);
      }} />
    </details>
    {designer && <AuthoringWorkspace app="studio" {...designer}
      close={() => {
        setDesigner(undefined);
        setDraftRevision(revision => revision + 1);
      }}
      apply={async bytes => {
        const file = new File([new Uint8Array(bytes)], designer.project.name + '.softn', { type: 'application/zip' });
        const result = await onImportProject(file);
        if (!result.ok) throw new Error(result.message);
        setDesigner(undefined);
      }} />}
  </>;

  const hasRecent = recentProjects.length > 0 || storeSilent;
  const shown = showAll ? recentProjects : recentProjects.slice(0, RECENT_SHOWN);

  return (
    <div className="st-home" ref={homeRef} data-drag={isDragOver || undefined}
      onDrop={onImportProject && handleDrop}
      onDragOver={onImportProject && ((e) => { if (!e.dataTransfer.types.includes('Files')) return; e.preventDefault(); setIsDragOver(true); })}
      onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setIsDragOver(false); }}>
      <div className="st-home-inner">
        {step ? (
          <div className="st-step">
            <h1 id="st-step-heading" className="st-step-label" tabIndex={-1}>{idea.kind === 'game' ? 'The 3D game you want to make' : 'What you want to make'}</h1>
            <p className="st-step-idea">{idea.text.trim()}</p>
            <button type="button" className="st-link-btn" onClick={() => { setAsking(false); pendingFocus.current = 'start'; }}>Change it</button>
            {nearest && (
              <p className="st-step-jump">No AI? <button type="button" className="st-link-btn" onClick={() => {
                const heading = document.getElementById('st-step-similar');
                heading?.scrollIntoView({ block: 'start' });
                heading?.focus({ preventScroll: true });
              }}>{nearest.close ? 'Start from a similar example' : 'Start from an example'}</button></p>
            )}
            {canBuild ? (
              <div className="st-step-build">
                <button id="st-step-build" type="button" className="st-btn st-btn-primary" aria-busy={building || undefined}
                  onClick={() => { if (!building) void build({ ...idea, text: idea.text.trim() }); }}>
                  {building ? 'Starting…' : readiness.state === 'ready' && !isHostedEditor() ? `Build it with ${readiness.name}` : 'Build it'}
                </button>
                {!isHostedEditor() && <AILine />}
                {buildError && <p className="st-notice" data-kind="error" role="alert">{buildError}</p>}
              </div>
            ) : <div className="st-step-ways">
              <section aria-labelledby="st-step-connect">
                <h2 id="st-step-connect" className="st-section-title">{readiness.state === 'no-model' ? `Choose a model for ${readiness.name} to build this` : 'Connect an AI to build this'}</h2>
                <p className="st-step-note">Agent works with an AI you already use: one on your computer, or your own account. Your idea is sent to it only when you press “Save and build”.</p>
                <ProviderSetup
                  key={readiness.state === 'no-model' ? readiness.providerId : 'new'}
                  provider={readiness.state === 'no-model' ? providers.find(({ id }) => id === readiness.providerId) ?? null : readiness.state === 'unselected' ? providers[0] : null}
                  layout={nearest ? 'narrow' : undefined}
                  saveLabel="Save and build"
                  onDone={() => void build({ ...idea, text: idea.text.trim() })}
                />
              </section>
              {nearest && (
                <section aria-labelledby="st-step-similar">
                  <h2 id="st-step-similar" className="st-section-title" tabIndex={-1}>{nearest.close ? 'Start from a similar example' : 'Start from an example'}</h2>
                  <p className="st-step-note">{nearest.close ? 'A finished app close to your idea.' : 'None is close to your idea, but this one is finished.'} Change it yourself, or let an AI do it.</p>
                  {cardNotice}
                  {drawCard(nearest.card)}
                </section>
              )}
            </div>}
          </div>
        ) : (
          <MakeBox id="make-idea" heading idea={idea} onIdea={onIdea} onBuild={pressBuild} onMore={onMore} kinds={supportsWebApps()} busy={building} error={buildError} fieldRef={boxRef}>
            {!isHostedEditor() && <AILine />}
          </MakeBox>
        )}

        <div aria-live="polite" role={notice?.kind === 'error' ? 'alert' : 'status'}>
          {notice && <p className="st-notice" data-kind={notice.kind}>{notice.text}</p>}
        </div>

        {/* The person's own projects come before anything offered. */}
        {hasRecent && !step && (
          <section className="st-home-section" aria-labelledby="studio-recent-heading">
          <div className="st-section-head">
            <h2 id="studio-recent-heading" className="st-section-title">Your projects</h2>
            {recentProjects.length > 0 && <span className="st-section-note">Saved on this device</span>}
            {openFile}
          </div>
          {storeSilent && (
            <div role="alert" className="st-store-silent" data-store-silent="true">
              <p>
                This browser’s storage did not answer in time, so Agent cannot tell which of these projects have a saved copy, and none of them can be opened yet. Nothing has been lost by this.
              </p>
              <button
                type="button"
                className="st-btn st-btn-sm"
                disabled={askingStore}
                aria-busy={askingStore || undefined}
                onClick={() => {
                  if (askingStore) return;
                  setAskingStore(true);
                  void Promise.resolve(onRetryStore?.()).finally(() => setAskingStore(false));
                }}
              >
                {askingStore ? 'Asking…' : 'Try again'}
              </button>
            </div>
          )}
          {recentProjects.length > 0 && (
            <ul aria-labelledby="studio-recent-heading" className="st-recent-list">
              {shown.map((project) => {
                const who = rowNames.get(project.id) ?? project.name;
                const openable = project.saved || project.active;
                const isBusy = busyId === project.id;
                const state = project.active && !project.saved ? 'unsaved' : project.saved ? 'saved' : 'missing';
                // "No saved copy" is said only of a name with no record behind it. A store that
                // did not answer may hold every copy, and a record a newer Studio wrote is a copy:
                // each used to be called the same thing.
                const why = state === 'missing' ? project.why : undefined;
                const stateLabel = state === 'unsaved' ? 'Open, not saved' : state === 'saved' ? 'Saved'
                  : why === 'silent' ? 'Storage did not answer' : why === 'newer' ? 'Newer version required' : 'No saved copy';
                const stateTitle = state === 'unsaved'
                  ? 'This project is in memory but has not been saved to this browser. Open it and download it to keep it.'
                  : state === 'saved'
                    ? 'A saved copy is in this browser.'
                    : why === 'silent'
                      ? 'This browser’s storage did not answer in time, so Agent cannot tell whether a saved copy of this project is here. Try again above.'
                      : why === 'newer'
                        ? 'This project was saved by a newer version of Agent than this one, which cannot read it. Reload the page to update Agent. Nothing here writes over it.'
                        : 'This entry is only a name: no saved copy of it is in this browser.';
                return (
                  <li key={project.id} className="st-recent-item">
                    <div className="st-recent-row" data-openable={openable}>
                      <button
                        type="button"
                        className="st-recent-open"
                        data-row={project.id}
                        data-control="open"
                        aria-disabled={openable && !isBusy ? undefined : true}
                        aria-busy={isBusy || undefined}
                        aria-label={`Open ${who}`}
                        title={stateTitle}
                        onClick={() => {
                          if (openable && !isBusy) void handleOpen(project);
                        }}
                      >
                        <span className="st-recent-info">
                          <span className="st-recent-name">{project.name}</span>
                          <span className="st-recent-meta">
                            {TARGET_LABEL[project.target] ?? project.target}, {project.lastModified}
                          </span>
                        </span>
                        <span className="st-state" data-state={state} data-busy={isBusy || undefined}>{isBusy ? 'Opening…' : stateLabel}</span>
                      </button>
                      <div className="st-recent-actions">
                        {openable && onRenameProject && (
                          <button
                            type="button"
                            className="st-icon-btn"
                            data-row={project.id}
                            data-control="rename"
                            onClick={() => setRenamingId(renamingId === project.id ? null : project.id)}
                            aria-expanded={renamingId === project.id}
                            aria-label={`Rename ${who}`}
                            title="Rename…"
                          >
                            <Icon name="edit" size={15} />
                          </button>
                        )}
                        {project.saved && onExportProject && (
                          <button
                            type="button"
                            className="st-icon-btn"
                            onClick={() => void handleExport(project)}
                            aria-label={`Download ${who} as a .softn file`}
                            title="Download .softn"
                          >
                            <Icon name="export" size={15} />
                          </button>
                        )}
                        <button
                          type="button"
                          className="st-icon-btn"
                          onClick={() => onRemoveRecent?.(project.id)}
                          aria-label={`Remove ${who} from the recent list`}
                          title="Remove from list (keeps the saved copy)"
                        >
                          <Icon name="x" size={15} />
                        </button>
                        {project.saved && onDeleteProject && (
                          <button
                            type="button"
                            className="st-icon-btn"
                            data-row={project.id}
                            data-control="delete"
                            onClick={() => setConfirmingId(confirmingId === project.id ? null : project.id)}
                            aria-expanded={confirmingId === project.id}
                            aria-label={`Delete ${who} from this browser`}
                            title="Delete project…"
                          >
                            <Icon name="trash" size={15} />
                          </button>
                        )}
                      </div>
                    </div>
                    {renamingId === project.id && onRenameProject && (
                      <div role="group" aria-label={`Rename ${who}`} className="st-confirm">
                        <RenameField
                          name={project.name}
                          label={`New name for ${who}`}
                          actions
                          onClose={() => {
                            // Kept or cancelled, the keyboard goes back to the row's Rename.
                            pendingFocus.current = { row: project.id, control: 'rename' };
                            setRenamingId(null);
                          }}
                          onRename={async (next) => {
                            try {
                              const outcome = await onRenameProject(project.id, next);
                              if (!outcome.ok) return `Could not rename ${project.name}: ${outcome.message}`;
                            } catch (err) {
                              return `Could not rename ${project.name}: ${err instanceof Error ? err.message : String(err)}`;
                            }
                            setNotice(null);
                            return null;
                          }}
                        />
                      </div>
                    )}
                    {confirmingId === project.id && (
                      <div role="group" aria-label={`Delete ${who}`} className="st-confirm">
                        <p>
                          Delete the saved copy of <strong>{project.name}</strong> from this browser? This cannot be undone. Download it first if you want to keep it.
                        </p>
                        <div className="st-confirm-actions">
                          {onExportProject && (
                            <button type="button" className="st-btn st-btn-sm" onClick={() => void handleExport(project)}>
                              Download .softn first
                            </button>
                          )}
                          <button type="button" className="st-btn st-btn-sm st-btn-danger" onClick={() => void handleDelete(project)} disabled={isBusy}>
                            Delete project
                          </button>
                          <button
                            type="button"
                            className="st-btn st-btn-sm st-btn-ghost"
                            onClick={() => {
                              pendingFocus.current = { row: project.id, control: 'delete' };
                              setConfirmingId(null);
                            }}
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {recentProjects.length > shown.length && (
            <button type="button" className="st-link-btn st-recent-more" onClick={() => {
              // The button goes with the press: the keyboard goes on from the first row it brought.
              pendingFocus.current = { row: recentProjects[RECENT_SHOWN].id, control: 'open' };
              setShowAll(true);
            }}>
              Show all {recentProjects.length} projects
            </button>
          )}
          </section>
        )}

        {cards.length > 0 && !step && (
          <section className="st-home-section" aria-labelledby="studio-examples-heading">
            <div className="st-section-head">
              <h2 id="studio-examples-heading" className="st-section-title">Or start from something that works</h2>
              {!hasRecent && openFile}
            </div>
            {cardNotice}
            <ul className="st-cards">
              {shownCards.map((card) => <li key={card.id}>{drawCard(card)}</li>)}
            </ul>
            {cards.length > shownCards.length && (
              <button type="button" className="st-link-btn st-recent-more" onClick={() => {
                // The button goes with the press: the keyboard goes on from the first card it brought.
                pendingFocus.current = { selector: `[data-card="${cards[CARDS_SHOWN].id}"]` };
                setAllCards(true);
              }}>More examples</button>
            )}
          </section>
        )}

        {!step && designers}

        <footer className="st-home-foot">
          <WorksOffline className="st-home-offline" />
          {install && <button type="button" className="st-link-btn" onClick={install}>Install Agent as an app</button>}
        </footer>

        <input ref={fileInputRef} type="file" accept=".softn,.zip,.json" hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void handleFile(file);
            e.target.value = '';
          }}
        />
      </div>
    </div>
  );
};
