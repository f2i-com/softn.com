import React, { useState, useRef, useEffect, useCallback } from 'react';
import { useWorkspaceStore, useAIStore, useVFSStore } from '../../stores';
import { Icon } from '../common/Icon';
import { useModalFocus } from '@softn/editor-shared/useModalFocus';
import type { LogicLanguage, ProjectBrief, RuntimeTarget, VisualStyle } from '../../types/studio';
import { accentFor, generateBlueprintFromBrief, generateTaskGraph, scaffoldProjectFiles, themeFor, withRevisionNotesOf } from '../../lib/studioProject';
import { projectContainerMode } from '../../lib/sourceKinds';
import { hostedWebContainersEnabled, isHostedEditor } from '@softn/editor-shared/hostedEditor';
import { AIStatusPill, openSetupFor, useAIReadiness } from '../ai/AIStatusPill';
import { NoticeSlot } from '../common/NoticeSlot';
import arenaImage from './arena.jpg';
import groveImage from './grove.jpg';

interface BriefWizardProps {
  /** Leave without generating: to the home page, or to the plan when `revising`. */
  onBack: () => void;
  onSubmit?: () => void;
  startGame?: boolean;
  /**
   * The brief is that of a plan sent back for revision (the plan's "Revise brief"). The wizard
   * says so, and its way back is named for the plan: it was titled "New app" and its way back
   * "Home", which is where it went, away from the plan the person was reviewing.
   */
  revising?: boolean;
}

type Step = 'basics' | 'structure' | 'style';
const STEPS: { id: Step; label: string; num: string }[] = [
  { id: 'basics', label: 'Basics', num: '1' },
  { id: 'structure', label: 'Structure', num: '2' },
  { id: 'style', label: 'Style', num: '3' },
];

/** From this width the brief is one page, its three parts side by side; under it, three steps. */
const WIDE_MIN = 1100;

/*
 * Focus is drawn by one rule in styles/studio.css — the same ring as the
 * product bar and every other SoftN surface — so nothing here sets it. The
 * handlers that used to paint it on focus and take it off on blur also
 * painted it on a mouse click, and could not agree with a hover that
 * changed the same border.
 */

// Hover only ever touches `background`, so it can never wipe out a focus ring
// that is living on `borderColor` / `boxShadow` at the same time.
const hover = (rest: string, over: string) => ({
  onMouseEnter: (e: React.MouseEvent<HTMLElement>) => { e.currentTarget.style.background = over; },
  onMouseLeave: (e: React.MouseEvent<HTMLElement>) => { e.currentTarget.style.background = rest; },
});

// Enter also confirms an input method's candidate (Japanese, Chinese, Korean); that Enter used
// to add the half-typed name as a page. Safari can report the composition as finished on that
// keydown but still marks it with the IME key code.
/**
 * The grounds an app is drawn on, light and dark (@softn/components' theme tokens: white and
 * slate 900), the ink of its text, and an edge so a white swatch shows on Studio's light theme.
 * Fixed values on purpose: a swatch shows the app, not Studio.
 */
const APP_THEME_LOOK: Record<'light' | 'dark', { ground: string; ink: string; edge: string }> = {
  light: { ground: '#ffffff', ink: '#0f172a', edge: 'rgba(15, 23, 42, 0.16)' },
  dark: { ground: '#0f172a', ink: '#f8fafc', edge: 'rgba(248, 250, 252, 0.14)' },
};

const addsOnEnter = (e: React.KeyboardEvent): boolean =>
  e.key === 'Enter' && !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229;

/**
 * The names in what was typed into a page or collection field: one, or several with commas
 * between them, as the field's own example is written ("Dashboard, Settings, Profile"). Typed
 * that way it was one page, called "Dashboard, Settings, Profile".
 */
const typedNames = (value: string): string[] =>
  value.split(/[,，、]+/).map((name) => name.replace(/\s+/g, ' ').trim()).filter(Boolean);

/** `list` with `names` added, each once whatever its capitals. */
const withNames = (list: string[], names: string[]): string[] => {
  const next = [...list];
  for (const name of names) {
    if (!next.some((have) => have.toLowerCase() === name.toLowerCase())) next.push(name);
  }
  return next;
};

const gameScenes = [
  { id: 'arena', name: 'Coin Arena', image: arenaImage, detail: 'Open arena · 3 coins' },
  { id: 'grove', name: 'Maple Shrine', image: groveImage, detail: 'Wooded island · 5 coins' },
] as const;

export const BriefWizard: React.FC<BriefWizardProps> = ({ onBack, onSubmit, revising = false, startGame = false }) => {
  const { setBrief, setProjectName, setMode, setBlueprint, setTaskGraph, setActivePage, addConsoleOutput, brief: existingBrief } = useWorkspaceStore();
  const { providers, activeProviderId, setActiveProvider } = useAIStore();
  const setupOpen = useAIStore((st) => st.setupDialog !== null);
  const readiness = useAIReadiness();
  const hosted = isHostedEditor();
  const supportsWeb = !hosted || hostedWebContainersEnabled();
  const { reset: resetVFS, hydrateFiles } = useVFSStore();

  const [brief, updateBrief] = useState<ProjectBrief>(() => existingBrief
    ? {
      ...existingBrief,
      ...(existingBrief.appFormat === undefined && useVFSStore.getState().files.size > 0 && projectContainerMode(useVFSStore.getState().files, existingBrief) === 'web'
        ? { appFormat: 'container' as const }
        : {}),
      // A brief saved before the choice existed was JavaScript; say so, so
      // the toggle shows a selection and the rebuilt project keeps it.
      logicLanguage: existingBrief.logicLanguage ?? 'javascript',
      referenceImages: existingBrief.referenceImages ?? [],
    }
    : {
      appName: '',
      description: '',
      target: 'web',
      pages: [],
      collections: [],
      authNeeded: false,
      style: 'clean',
      appFormat: supportsWeb ? 'container' : 'ui',
      ...(startGame && supportsWeb ? { gameStudio: true } : {}),
      logicLanguage: 'javascript',
      referenceImages: [],
    }
  );
  const [step, setStep] = useState<Step>('basics');
  const [pageInput, setPageInput] = useState('');
  const [collInput, setCollInput] = useState('');
  const [showProviderDropdown, setShowProviderDropdown] = useState(false);
  const [loadingGame, setLoadingGame] = useState(false);
  const [gameError, setGameError] = useState('');
  const gameLoad = useRef<AbortController>();
  // Editing the brief or stepping back while the lazy SDK downloads
  // invalidates the original submission, just as leaving the wizard does.
  useEffect(() => {
    const request = new AbortController();
    gameLoad.current = request;
    setLoadingGame(false);
    setGameError('');
    return () => request.abort();
  }, [brief, pageInput, collInput, step]);
  const [isMobile, setIsMobile] = useState(false);
  // A window wide enough for the whole brief: its three parts are shown together, side by side,
  // and there are no steps to go through. Each step was a card 620px wide in the middle of the
  // screen, the last of them one row of five swatches.
  const [wide, setWide] = useState(() => typeof window !== 'undefined' && window.innerWidth >= WIDE_MIN);

  // What the wizard opened with. Once something here differs from it, leaving asks first:
  // Escape, Home and Cancel each threw away a brief that had been typed, without a word, and
  // Escape is also what puts away a browser's list of suggestions under a field.
  const opened = useRef(JSON.stringify(brief));
  const entered = JSON.stringify(brief) !== opened.current || pageInput.trim() !== '' || collInput.trim() !== '';
  const leave = () => {
    const question = revising
      ? 'Go back to the plan? The changes you made to the brief here are not kept.'
      : 'Leave this brief? What you entered here is not kept.';
    if (entered && !window.confirm(question)) return;
    gameLoad.current?.abort();
    onBack();
  };

  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const check = () => {
      setIsMobile(window.innerWidth < 768);
      setWide(window.innerWidth >= WIDE_MIN);
    };
    check();
    window.addEventListener('resize', check);
    return () => window.removeEventListener('resize', check);
  }, []);

  // Scroll to top when step changes
  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
  }, [step]);

  const set = <K extends keyof ProjectBrief>(key: K, value: ProjectBrief[K]) =>
    updateBrief((b) => ({ ...b, [key]: value }));

  const addTag = (field: 'pages' | 'collections', value: string) => {
    const names = typedNames(value);
    if (names.length === 0) return;
    updateBrief((b) => ({ ...b, [field]: withNames(b[field], names) }));
  };

  /**
   * The brief with what is typed in the two name fields and not added yet. Next and Generate
   * take it as added: a name typed and left in its field (the Add button not pressed) was
   * dropped without a word, and the plan came back without the page.
   */
  const withTyped = useCallback(
    (b: ProjectBrief): ProjectBrief => ({ ...b, pages: withNames(b.pages, typedNames(pageInput)), collections: withNames(b.collections, typedNames(collInput)) }),
    [pageInput, collInput],
  );
  const goToStep = (next: Step) => {
    if (pageInput.trim() || collInput.trim()) {
      updateBrief(withTyped);
      setPageInput('');
      setCollInput('');
    }
    setStep(next);
  };

  const removeTag = (field: 'pages' | 'collections', idx: number) => {
    updateBrief((b) => ({ ...b, [field]: b[field].filter((_, i) => i !== idx) }));
  };

  // The brief becomes manifest.name. The bundle inspector refuses more
  // than 64 characters, even if the local project name allows more.
  const invalidTitle = brief.appName.trim().length > 64;
  const canSubmit = !invalidTitle && brief.appName.trim() && brief.description.trim();
  const usesTorch = brief.pythonPackages?.includes('torch') ?? false;
  const stepIdx = STEPS.findIndex((s) => s.id === step);
  // One page has no step before it and none after: its way back leaves, and its button generates.
  const isFirst = wide || stepIdx === 0;
  const isLast = wide || stepIdx === STEPS.length - 1;

  const handleSubmit = useCallback(async () => {
    if (!canSubmit || loadingGame) return;
    const final = withTyped({ ...brief, appName: brief.appName.trim() });
    // Made again from a brief sent back for revision, the plan keeps the notes the person had
    // put on the one it replaces (a new app has no plan yet, and so none).
    const blueprint = withRevisionNotesOf(generateBlueprintFromBrief(final), useWorkspaceStore.getState().blueprint);
    const tasks = generateTaskGraph(blueprint, final);
    let starterFiles: Array<{ path: string; content: string | Uint8Array }>;
    if (final.gameStudio) {
      const request = gameLoad.current;
      if (!request || request.signal.aborted) return;
      setLoadingGame(true);
      setGameError('');
      try {
        const { gameStarterFiles } = await import('../../lib/agent/gameTools');
        if (request.signal.aborted) return;
        starterFiles = gameStarterFiles(final, blueprint);
      } catch (error) {
        if (!request.signal.aborted) setGameError(error instanceof Error ? error.message : String(error));
        return;
      } finally {
        if (!request.signal.aborted) setLoadingGame(false);
      }
    } else starterFiles = scaffoldProjectFiles(final, blueprint);

    // The scaffold is where the project starts, not something the AI did to it: the files are
    // placed, as a restored project's are, and the history begins empty. Recorded as an AI
    // turn, it was the oldest row of the History panel, and Revert AI changes, pressed to
    // take back a run, took the whole project with it.
    resetVFS();
    hydrateFiles(starterFiles);
    setProjectName(final.appName);
    setBrief(final);
    setBlueprint(blueprint);
    setTaskGraph(tasks);
    setActivePage(blueprint.pages[0]?.id ?? null);
    setMode('structure');
    addConsoleOutput(`[Architect] Blueprint generated for ${final.appName}`);
    addConsoleOutput(`[Builder] Scaffolded ${starterFiles.length} starter file(s)`);
    onSubmit?.();
  }, [brief, withTyped, canSubmit, loadingGame, resetVFS, hydrateFiles, setProjectName, setBrief, setBlueprint, setTaskGraph, setActivePage, setMode, addConsoleOutput, onSubmit]);

  const handleNext = () => {
    if (isLast) {
      void handleSubmit();
    } else {
      goToStep(STEPS[stepIdx + 1].id);
    }
  };

  const handlePrev = () => {
    if (!isFirst) goToStep(STEPS[stepIdx - 1].id);
    else leave();
  };

  const activeProvider = providers.find((p) => p.id === activeProviderId);
  const aiLabel = readiness.state === 'no-model' ? `${readiness.name}: choose a model` : activeProvider?.name || 'Choose a provider';

  const targets: { id: RuntimeTarget; label: string; desc: string; icon: Parameters<typeof Icon>[0]['name'] }[] = [
    { id: 'web', label: 'Web', desc: 'PWA, runs in browser', icon: 'desktop' },
    { id: 'desktop', label: 'Desktop', desc: 'Native app via Tauri', icon: 'desktop' },
    { id: 'dual', label: 'Both', desc: 'Web + Desktop', icon: 'layout' },
  ];

  // One language for all of an app's logic: the runtime refuses a bundle
  // that mixes them, so this is a choice for the whole project.
  const isV2Container = brief.appFormat === 'container' || brief.logicLanguage === 'typescript';
  const languages: { id: LogicLanguage; label: string; ext: string; desc: string }[] = [
    { id: 'javascript', label: 'JavaScript', ext: '.js', desc: isV2Container
      ? 'Starts on the lite engine. Apps using Intl or Temporal load the full engine.'
      : 'Write page logic in JavaScript.' },
    ...(isV2Container
      ? [{ id: 'typescript' as const, label: 'TypeScript', ext: '.ts', desc: 'Zero-build TypeScript ES modules inside the v2 Web Container.' }]
      : []),
    { id: 'python', label: 'Python', ext: '.py', desc: isHostedEditor()
      ? 'Write page logic in Python modules.'
      : 'Uses the full engine. Preview once online to use it offline.' },
  ];

  /**
   * Each preset drawn as the app it makes: on its theme's ground (studioProject's themeFor),
   * with its heading in its accent (accentFor), and its form sketched by bar weight, spacing
   * and corner radius. They were drawn in Studio's own colours, so every swatch followed
   * Studio's theme and none showed the app's: Clean, Bold and Playful looked light and made
   * dark apps. The grounds are the app theme's own, whatever Studio's theme is.
   */
  const styleOptions: {
    id: VisualStyle;
    label: string;
    bars: { w: string; h: number; r: number; o: number }[];
  }[] = [
    { id: 'clean', label: 'Clean', bars: [{ w: '62%', h: 5, r: 3, o: 1 }, { w: '40%', h: 4, r: 2, o: 0.38 }, { w: '84%', h: 12, r: 5, o: 0.14 }] },
    { id: 'bold', label: 'Bold', bars: [{ w: '72%', h: 9, r: 2, o: 1 }, { w: '46%', h: 7, r: 2, o: 0.5 }, { w: '88%', h: 13, r: 2, o: 0.22 }] },
    { id: 'minimal', label: 'Minimal', bars: [{ w: '38%', h: 2, r: 1, o: 1 }, { w: '22%', h: 2, r: 1, o: 0.3 }, { w: '52%', h: 6, r: 1, o: 0.1 }] },
    { id: 'playful', label: 'Playful', bars: [{ w: '52%', h: 8, r: 99, o: 1 }, { w: '32%', h: 8, r: 99, o: 0.42 }, { w: '74%', h: 14, r: 99, o: 0.18 }] },
    { id: 'dark', label: 'Dark', bars: [{ w: '62%', h: 5, r: 3, o: 1 }, { w: '40%', h: 4, r: 2, o: 0.5 }, { w: '84%', h: 12, r: 5, o: 0.24 }] },
  ];

  const m = isMobile;
  // A part's heading: the size of a section's on one page, a little larger where it is the
  // step's only heading. (It was 30px, over a form whose labels are 13.)
  const titleSize = wide ? 18 : m ? 21 : 24;

  // The wizard covers the editor: it is a dialog, owns the keyboard while it
  // is up (Tab stays inside, Escape is the way back), and says so to assistive tech.
  // While the AI setup is open over the wizard, the setup owns the keyboard:
  // Escape closes it, not the wizard (which would throw the brief away).
  const dialogRef = useModalFocus(!setupOpen, leave, 'textarea, input[type="text"]');
  // The provider picker sits above the brief. Escape dismisses only the picker,
  // and tabbing through its choices must not reach the form behind the backdrop.
  const pickerOpen = showProviderDropdown && !hosted && !setupOpen && providers.length > 0;
  const pickerRef = useModalFocus(pickerOpen, () => setShowProviderDropdown(false), 'button[aria-pressed="true"]');

  const renderCheck = (size = 18) => (
    <span style={{ ...s.selectedBadge, width: size, height: size }}>
      <Icon name="check" size={size - 7} color="var(--studio-bg)" />
    </span>
  );

  const planningFields = <>
    <div style={s.field}>
      <label htmlFor="brief-pages" style={s.label}>{brief.gameStudio ? 'Game screens' : 'Pages'}</label>
      <div style={s.tagInputRow}>
        <input
          id="brief-pages"
          style={s.tagInput}
          value={pageInput}
          onChange={(e) => setPageInput(e.target.value)}
          onKeyDown={(e) => { if (addsOnEnter(e)) { addTag('pages', pageInput); setPageInput(''); } }}
          placeholder={brief.gameStudio ? 'e.g., Play, High scores, Settings...' : 'e.g., Dashboard, Settings, Profile...'}
          // The step opens on its first field; on one page that is the app's name.
          autoFocus={!wide && !brief.gameStudio}
        />
        {/* Named for what it adds: the step had two buttons called "Add". */}
        <button
          type="button"
          className="st-brief-tap"
          style={s.tagAddBtn}
          aria-label={brief.gameStudio ? 'Add game screen' : 'Add page'}
          onClick={() => { addTag('pages', pageInput); setPageInput(''); }}
          {...hover('var(--studio-bg-muted)', 'var(--studio-surface-hover)')}
        >
          Add
        </button>
      </div>
      {brief.pages.length > 0 && (
        <div style={s.tags}>
          {brief.pages.map((p, i) => (
            <span key={i} style={s.tag}>
              {p}
              <button
                onClick={() => removeTag('pages', i)}
                className="st-brief-tap"
                style={s.tagX}
                aria-label={brief.gameStudio ? `Remove game screen ${p}` : `Remove page ${p}`}
              >
                <Icon name="x" size={12} />
              </button>
            </span>
          ))}
        </div>
      )}
    </div>

    <div style={s.field}>
      <label htmlFor="brief-collections" style={s.label}>Data collections</label>
      <div style={s.tagInputRow}>
        <input
          id="brief-collections"
          style={s.tagInput}
          value={collInput}
          onChange={(e) => setCollInput(e.target.value)}
          onKeyDown={(e) => { if (addsOnEnter(e)) { addTag('collections', collInput); setCollInput(''); } }}
          placeholder={brief.gameStudio ? 'e.g., Players, Achievements...' : 'e.g., Tasks, Users, Categories...'}
        />
        <button
          type="button"
          className="st-brief-tap"
          style={s.tagAddBtn}
          aria-label="Add collection"
          onClick={() => { addTag('collections', collInput); setCollInput(''); }}
          {...hover('var(--studio-bg-muted)', 'var(--studio-surface-hover)')}
        >
          Add
        </button>
      </div>
      {brief.collections.length > 0 && (
        <div style={s.tags}>
          {brief.collections.map((c, i) => (
            <span key={i} style={s.tag}>
              {c}
              <button
                onClick={() => removeTag('collections', i)}
                className="st-brief-tap"
                style={s.tagX}
                aria-label={`Remove collection ${c}`}
              >
                <Icon name="x" size={12} />
              </button>
            </span>
          ))}
        </div>
      )}
    </div>

    <div style={s.field}>
      <div id="brief-auth-label" style={s.label}>Authentication</div>
      <button
        onClick={() => set('authNeeded', !brief.authNeeded)}
        aria-pressed={brief.authNeeded}
        aria-labelledby="brief-auth-label brief-auth-text"
        style={{
          ...s.choiceRow,
          borderColor: brief.authNeeded ? 'var(--studio-accent)' : 'var(--studio-border)',
          borderWidth: brief.authNeeded ? 2 : 1,
          padding: brief.authNeeded ? '13px 15px' : '14px 16px',
          background: brief.authNeeded ? 'var(--studio-accent-soft)' : 'var(--studio-bg-muted)',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <Icon name="key" size={16} color={brief.authNeeded ? 'var(--studio-accent)' : 'var(--studio-text-dim)'} />
          <span id="brief-auth-text" style={s.toggleLabel}>Require user login</span>
        </div>
        <div style={{
          ...s.toggle,
          background: brief.authNeeded ? 'var(--studio-accent)' : 'var(--studio-border-strong)',
        }}>
          <div style={{
            ...s.toggleKnob,
            transform: brief.authNeeded ? 'translateX(16px)' : 'translateX(2px)',
          }} />
        </div>
      </button>
    </div>
  </>;

  return (
    <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="brief-wizard-title" tabIndex={-1} style={s.root}>
      {/* Header */}
      <div style={{ ...s.header, padding: m ? '0 12px' : '0 20px' }}>
        <button
          onClick={handlePrev}
          className="st-brief-tap"
          style={s.backBtn}
          // A phone shows the arrow alone: the button had no name there.
          aria-label={m ? (!isFirst ? 'Back' : revising ? 'Back to the plan' : 'Home') : undefined}
          {...hover('transparent', 'var(--studio-surface)')}
        >
          <Icon name="chevron-left" size={18} />
          {!m && <span>{!isFirst ? 'Back' : revising ? 'Plan' : 'Home'}</span>}
        </button>

        <div style={s.headerCenter}>
          <Icon name={brief.gameStudio ? 'cube' : 'sparkles'} size={15} color="var(--studio-accent)" />
          <span id="brief-wizard-title" style={s.headerTitle}>{revising ? 'Revise the brief' : brief.gameStudio ? 'New game' : 'New app'}</span>
        </div>

        {/* The AI: with no provider, the pill that opens the setup; with
            providers, a menu to pick one, which can also open the setup. */}
        {hosted || providers.length === 0 ? (
          <AIStatusPill compact />
        ) : (
        <div style={s.aiWrap}>
          <button
            onClick={() => setShowProviderDropdown(!pickerOpen)}
            className="st-brief-tap"
            style={s.aiBadge}
            aria-label={activeProvider ? `AI provider, ${aiLabel}` : aiLabel}
            aria-haspopup="dialog"
            aria-expanded={pickerOpen}
            aria-controls={pickerOpen ? 'brief-provider-picker' : undefined}
          >
            <Icon
              name="key"
              size={13}
              color={activeProvider ? 'var(--studio-accent)' : 'var(--studio-text-dim)'}
            />
            {!m && <span style={s.aiBadgeLabel}>{aiLabel}</span>}
            <Icon name="chevron-down" size={12} color="var(--studio-text-dim)" />
          </button>

          {pickerOpen && (
            <>
              <div style={s.dropBackdrop} onClick={() => setShowProviderDropdown(false)} />
              <div ref={pickerRef} id="brief-provider-picker" role="dialog" aria-modal="true" aria-label="Choose an AI provider" style={s.dropdown}>
                <div style={s.dropSection}>
                  <span style={s.dropTitle}>Provider</span>
                  {providers.map((p) => (
                    <button
                      key={p.id}
                      aria-pressed={activeProviderId === p.id}
                      onClick={() => { setActiveProvider(p.id); setShowProviderDropdown(false); }}
                      style={{
                        ...s.dropItem,
                        ...(activeProviderId === p.id ? s.dropItemActive : {}),
                      }}
                    >
                      <div style={{
                        width: 6, height: 6, borderRadius: '50%', flexShrink: 0,
                        background: activeProviderId === p.id ? 'var(--studio-accent)' : 'var(--studio-border-strong)',
                      }} />
                      <span style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{p.name}</span>
                      {activeProviderId === p.id && <Icon name="check" size={14} color="var(--studio-accent)" />}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => { setShowProviderDropdown(false); openSetupFor(readiness); }}
                  style={s.dropItem}
                >
                  <Icon name="key" size={13} color="var(--studio-text-dim)" />
                  <span style={{ flex: 1 }}>{readiness.state === 'no-model' ? 'Choose a model…' : 'Set up the AI…'}</span>
                </button>
              </div>
            </>
          )}
        </div>
        )}
      </div>

      {/* Step indicator — the wizard's only progress display. One page has no steps to show. */}
      {!wide && <div style={{ ...s.stepper, padding: m ? '0 12px' : '0 20px' }}>
        <div style={s.stepTrack}>
          {STEPS.map((st, i) => {
            const active = i === stepIdx;
            const done = i < stepIdx;
            return (
              <React.Fragment key={st.id}>
                {i > 0 && (
                  <span style={{
                    ...s.stepRail,
                    background: i <= stepIdx ? 'var(--studio-border-strong)' : 'var(--studio-border)',
                  }} />
                )}
                <button
                  onClick={() => goToStep(st.id)}
                  className="st-brief-tap"
                  aria-current={active ? 'step' : undefined}
                  aria-label={st.label}
                  style={{
                    ...s.stepBtn,
                    padding: m ? '0 6px' : '0 8px',
                  }}
                >
                  <span style={{
                    ...s.stepChip,
                    ...(done ? s.stepChipDone : {}),
                    ...(active ? s.stepChipActive : {}),
                  }}>
                    {done ? <Icon name="check" size={12} color="var(--studio-text)" /> : st.num}
                  </span>
                  {(!m || active) && (
                    <span style={{
                      ...s.stepLabel,
                      color: active ? 'var(--studio-text)' : done ? 'var(--studio-text-muted)' : 'var(--studio-text-dim)',
                      fontWeight: active ? 600 : 400,
                    }}>
                      {st.label}
                    </span>
                  )}
                </button>
              </React.Fragment>
            );
          })}
        </div>

      </div>}

      {/* The brief. It starts at the left, under the header, and uses the width: in a wide window
          its three parts stand side by side (styles/studio.css, .st-brief-parts); in a narrower
          one they are the three steps, one at a time. The sheet used to be centred in whatever
          room was left over, 620px of it. */}
      <div ref={scrollRef} style={{ ...s.scroll, padding: m ? '14px 12px' : '20px 24px' }}>
        <div className="st-brief-parts" data-wide={wide || undefined}>

          {/* ---- Step 1: Basics ---- */}
          {(wide || step === 'basics') && (
            <section className="st-brief-part" data-part="basics" aria-labelledby="brief-part-basics">
              <div style={s.stepHeader}>
                <h2 id="brief-part-basics" style={{ ...s.stepTitle, fontSize: titleSize }}>What are you building?</h2>
                <p style={s.stepSub}>{brief.gameStudio ? 'Describe the player, the world and how to win.' : 'Give your app a name and describe what it does.'}</p>
              </div>

              <div style={s.field}>
                <label htmlFor="brief-app-name" style={s.label}>{brief.gameStudio ? 'Game name' : 'App name'} <span style={s.req}>*</span></label>
                <input
                  id="brief-app-name"
                  type="text"
                  aria-invalid={invalidTitle || undefined}
                  aria-describedby={invalidTitle ? 'brief-name-error' : undefined}
                  style={s.input}
                  value={brief.appName}
                  onChange={(e) => set('appName', e.target.value)}
                  placeholder={brief.gameStudio ? 'Forest Run' : 'My Amazing App'}
                  autoFocus
                />
                {invalidTitle && <p id="brief-name-error" style={{ ...s.hint, color: 'var(--studio-error)' }}>Use up to 64 characters so the bundle can run and publish.</p>}
              </div>

              <div style={s.field}>
                <label htmlFor="brief-description" style={s.label}>Description <span style={s.req}>*</span></label>
                <textarea
                  id="brief-description"
                  style={s.textarea}
                  value={brief.description}
                  onChange={(e) => set('description', e.target.value)}
                  placeholder={brief.gameStudio ? 'Race through a forest as a fox. Collect all the coins before sunset and save the fastest time.' : 'A task management app with categories, due dates, and priority levels. Users can drag tasks between columns like a kanban board.'}
                  // One page shows all three parts on a laptop screen with a line less here.
                  rows={wide ? 4 : 5}
                />
              </div>

              <div style={{ ...s.field, marginBottom: 0 }}>
                <div id="brief-target-label" style={s.label}>Target platform</div>
                <div
                  role="group"
                  aria-labelledby="brief-target-label"
                  style={{ ...s.radioGroup, flexDirection: m ? 'column' : 'row' }}
                >
                  {targets.map((t) => {
                    const on = brief.target === t.id;
                    return (
                      <button
                        key={t.id}
                        onClick={() => set('target', t.id)}
                        aria-pressed={on}
                        style={{
                          ...s.radioCard,
                          flex: m ? 'none' : '1 1 0',
                          ...(on ? s.radioCardActive : {}),
                        }}
                        {...hover(
                          on ? 'var(--studio-accent-soft)' : 'var(--studio-bg-muted)',
                          on ? 'var(--studio-accent-soft)' : 'var(--studio-surface-hover)',
                        )}
                      >
                        <Icon
                          name={t.icon}
                          size={18}
                          color={on ? 'var(--studio-accent)' : 'var(--studio-text-dim)'}
                        />
                        <div style={{ minWidth: 0 }}>
                          <div style={s.radioLabel}>{t.label}</div>
                          <div style={s.radioDesc}>{t.desc}</div>
                        </div>
                        {/* Corner-mounted so selecting a card cannot reflow its
                            own description onto a second line. */}
                        {on && <span style={s.cardCheck}>{renderCheck(18)}</span>}
                      </button>
                    );
                  })}
                </div>
              </div>
            </section>
          )}

          {/* ---- Step 2: Structure ---- */}
          {(wide || step === 'structure') && (
            <section className="st-brief-part" data-part="structure" aria-labelledby="brief-part-structure">
              <div style={s.stepHeader}>
                <h2 id="brief-part-structure" style={{ ...s.stepTitle, fontSize: titleSize }}>{brief.gameStudio ? 'Game setup' : 'App structure'}</h2>
                <p style={s.stepSub}>{brief.gameStudio ? 'Choose a starting scene. Edit it in Game Studio or ask the agent to change it.' : 'Define the pages and data your app needs. All optional.'}</p>
              </div>

              {!brief.gameStudio && planningFields}
              <div style={s.field}>
                <div id="brief-format-label" style={s.label}>App runtime</div>
                <div
                  role="group"
                  aria-labelledby="brief-format-label"
                  style={{ ...s.radioGroup, flexDirection: m ? 'column' : 'row', flexWrap: 'wrap' }}
                >
                  {[
                    {
                      id: 'container' as const,
                      label: 'Web Container (v2)',
                      ext: 'HTML + DOM',
                      desc: 'Build with HTML, CSS and ES modules, or import a bundled React or Vue app.',
                    },
                    {
                      id: 'ui' as const,
                      label: 'SoftN Templates (v1)',
                      ext: '.ui / DSL',
                      desc: 'Compose screens from SoftN components. Scripted interactions use the full engine.',
                    },
                    {
                      id: 'game' as const,
                      label: 'Game Studio',
                      ext: '3D · v2',
                      desc: 'Build a 3D game with playable scenes, scripting and optional high scores.',
                    },
                  ]
                    // A host's Studio offers what the host runs (see the default above).
                    .filter((fmt) => fmt.id === 'ui' || supportsWeb || brief.appFormat === 'container')
                    .map((fmt) => {
                    const currentFormat = brief.gameStudio ? 'game' : brief.appFormat ?? (brief.logicLanguage === 'typescript' ? 'container' : 'ui');
                    const on = currentFormat === fmt.id;
                    return (
                      <button
                        key={fmt.id}
                        type="button"
                        onClick={() => {
                          updateBrief((b) => ({
                            ...b,
                            appFormat: fmt.id === 'game' ? 'container' : fmt.id,
                            gameStudio: fmt.id === 'game' || undefined,
                            logicLanguage: (fmt.id === 'ui' && b.logicLanguage === 'typescript') || (fmt.id === 'game' && b.logicLanguage === 'python') ? 'javascript' : b.logicLanguage,
                            containerBackend: fmt.id === 'game' && (b.containerBackend === 'php' || b.containerBackend === 'formlogic') ? 'none' : b.containerBackend,
                          }));
                        }}
                        aria-pressed={on}
                        style={{
                          ...s.radioCard,
                          flex: m ? 'none' : !brief.gameStudio && fmt.id === 'game' ? '1 0 100%' : '1 1 0',
                          ...(on ? s.radioCardActive : {}),
                        }}
                      >
                        <div style={{ minWidth: 0, paddingRight: 18 }}>
                          <div style={s.radioLabel}>
                            {fmt.label}
                            {!brief.gameStudio && <span style={s.langExt}>{fmt.ext}</span>}
                          </div>
                          {!brief.gameStudio && <div style={s.radioDesc}>{fmt.desc}</div>}
                        </div>
                        {on && <span style={s.cardCheck}>{renderCheck(18)}</span>}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div style={{ ...s.field, marginBottom: 0 }}>
                {brief.gameStudio && <div style={s.field}>
                  <div id="brief-scene-label" style={s.label}>Starting scene</div>
                  <div role="group" aria-labelledby="brief-scene-label" className="st-game-scenes">
                    {gameScenes.map(scene => {
                      const selected = (brief.gameTemplate ?? 'arena') === scene.id;
                      return <button key={scene.id} type="button" aria-pressed={selected}
                        onClick={() => set('gameTemplate', scene.id)}>
                        <img alt="" src={scene.image} width={500} height={300} />
                        <strong>{scene.name}</strong>
                        <small>{scene.detail}</small>
                        {selected && <span style={s.cardCheck}>{renderCheck(18)}</span>}
                      </button>;
                    })}
                  </div>
                </div>}
                <div id="brief-language-label" style={s.label}>{brief.gameStudio ? 'Game script' : 'Logic language'}</div>
                <div
                  role="group"
                  aria-labelledby="brief-language-label"
                  style={{ ...s.radioGroup, flexDirection: m ? 'column' : 'row' }}
                >
                  {languages.filter(({ id }) => !brief.gameStudio || id !== 'python').map((language) => {
                    const on = (brief.logicLanguage ?? 'javascript') === language.id;
                    return (
                      <button
                        key={language.id}
                        onClick={() => set('logicLanguage', language.id)}
                        aria-pressed={on}
                        style={{
                          ...s.radioCard,
                          flex: m ? 'none' : '1 1 0',
                          ...(on ? s.radioCardActive : {}),
                        }}
                        {...hover(
                          on ? 'var(--studio-accent-soft)' : 'var(--studio-bg-muted)',
                          on ? 'var(--studio-accent-soft)' : 'var(--studio-surface-hover)',
                        )}
                      >
                        <div style={{ minWidth: 0, paddingRight: 18 }}>
                          <div style={s.radioLabel}>
                            {language.label}
                            <span style={s.langExt}>{language.ext}</span>
                          </div>
                          <div style={s.radioDesc}>{brief.gameStudio
                            ? language.id === 'typescript' ? 'Add typed game logic in game.ts.' : 'Edit gameplay in game.js.'
                            : language.desc}</div>
                        </div>
                        {on && <span style={s.cardCheck}>{renderCheck(18)}</span>}
                      </button>
                    );
                  })}
                </div>
                <p style={{ ...s.hint, margin: '10px 0 0' }}>
                  {brief.gameStudio
                    ? 'Gameplay hooks run inside ZIPP. An optional API saves high scores in XDB SQLite.'
                    : 'One language for the whole app: the runtime refuses a bundle that mixes them.'}
                </p>
                <div style={{ marginTop: 18 }}>
                  <div id="brief-backend-label" style={s.label}>Backend &amp; database</div>
                  <div
                    role="group"
                    aria-labelledby="brief-backend-label"
                    style={{ ...s.radioGroup, flexDirection: m ? 'column' : 'row', flexWrap: 'wrap' }}
                  >
                    {[
                      {
                        id: 'none' as const,
                        label: brief.gameStudio ? 'No API' : 'Local collections',
                        ext: brief.gameStudio ? '' : '.xdb',
                        desc: brief.gameStudio ? 'Play without a score database.' : 'Offline local XDB collections — works on both Web Containers and .ui apps.',
                      },
                      {
                        id: 'formlogic' as const,
                        label: 'FormLogic tables & API',
                        ext: 'server/',
                        desc: 'FormLogic private SQLite tables & API routes — works on any frontend.',
                      },
                      {
                        id: 'php' as const,
                        label: 'PHP + SQLite',
                        ext: '.php',
                        desc: 'Sandboxed PHP (PDO/Slim 4) & SQLite in ZIPP WASM or multi-user server.',
                      },
                      {
                        id: 'javascript' as const,
                        label: 'JS API + SQLite',
                        ext: '.js',
                        desc: brief.gameStudio ? 'Save scores with a JavaScript API.' : 'Sandboxed JavaScript HTTP API handler with SQLite.',
                      },
                      {
                        id: 'typescript' as const,
                        label: 'TS API + SQLite',
                        ext: '.ts',
                        desc: brief.gameStudio ? 'Save scores with a TypeScript API.' : 'Typed TypeScript HTTP API handler with SQLite.',
                      },
                    ].filter(({ id }) => !brief.gameStudio || (id !== 'php' && id !== 'formlogic')).map((opt) => {
                      const on = (brief.containerBackend ?? 'none') === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => set('containerBackend', opt.id)}
                          aria-pressed={on}
                          style={{
                            ...s.radioCard,
                            flex: m ? 'none' : '1 1 180px',
                            ...(on ? s.radioCardActive : {}),
                          }}
                          {...hover(
                            on ? 'var(--studio-accent-soft)' : 'var(--studio-bg-muted)',
                            on ? 'var(--studio-accent-soft)' : 'var(--studio-surface-hover)',
                          )}
                        >
                          <div style={{ minWidth: 0, paddingRight: 18 }}>
                            <div style={s.radioLabel}>
                              {opt.label}
                              <span style={s.langExt}>{opt.ext}</span>
                            </div>
                            <div style={s.radioDesc}>{opt.desc}</div>
                          </div>
                          {on && <span style={s.cardCheck}>{renderCheck(18)}</span>}
                        </button>
                      );
                    })}
                  </div>
                </div>
                {/* Python only: torch is a Python package, and the app has to
                    ask for it in manifest.json before it can import it. */}
                {brief.logicLanguage === 'python' && (
                  <button
                    onClick={() => set('pythonPackages', usesTorch ? (brief.pythonPackages ?? []).filter((name) => name !== 'torch') : [...(brief.pythonPackages ?? []), 'torch'])}
                    aria-pressed={usesTorch}
                    aria-labelledby="brief-torch-label"
                    aria-describedby="brief-torch-desc"
                    style={{
                      ...s.choiceRow,
                      marginTop: 14,
                      borderColor: usesTorch ? 'var(--studio-accent)' : 'var(--studio-border)',
                      borderWidth: usesTorch ? 2 : 1,
                      padding: usesTorch ? '13px 15px' : '14px 16px',
                      background: usesTorch ? 'var(--studio-accent-soft)' : 'var(--studio-bg-muted)',
                      alignItems: 'flex-start',
                      gap: 14,
                      textAlign: 'left',
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <div id="brief-torch-label" style={{ ...s.toggleLabel, fontWeight: 600 }}>
                        Uses machine learning <span style={s.langExt}>torch</span>
                      </div>
                      <div id="brief-torch-desc" style={s.radioDesc}>
                        Tensors, models and training in the app&apos;s Python. Adds torch to manifest.json; the first import takes about a second.
                      </div>
                    </div>
                    <div style={{
                      ...s.toggle,
                      marginTop: 2,
                      background: usesTorch ? 'var(--studio-accent)' : 'var(--studio-border-strong)',
                    }}>
                      <div style={{
                        ...s.toggleKnob,
                        transform: usesTorch ? 'translateX(16px)' : 'translateX(2px)',
                      }} />
                    </div>
                  </button>
                )}
              </div>
              {brief.gameStudio && (
                <details className="st-game-brief-extra" open={!!(brief.pages.length || brief.collections.length || brief.authNeeded) || undefined}>
                  <summary>Game screens, collections and sign-in</summary>
                  {planningFields}
                </details>
              )}
            </section>
          )}

          {/* ---- Step 3: Style ---- */}
          {(wide || step === 'style') && (
            <section className="st-brief-part" data-part="style" aria-labelledby="brief-part-style">
              <div style={s.stepHeader}>
                <h2 id="brief-part-style" style={{ ...s.stepTitle, fontSize: titleSize }}>Visual style</h2>
                <p style={s.stepSub}>{brief.gameStudio ? 'Set a style for the agent to follow when designing game screens.' : 'Pick the look and feel. You can refine it later.'}</p>
              </div>

              <div style={{ ...s.field, marginBottom: 0 }}>
                <div id="brief-style-label" style={s.label}>Style preset</div>
                <div
                  role="group"
                  aria-labelledby="brief-style-label"
                  style={{ ...s.styleGrid, gridTemplateColumns: m ? 'repeat(2, 1fr)' : 'repeat(5, 1fr)' }}
                >
                  {styleOptions.map((opt) => {
                    const on = brief.style === opt.id;
                    const look = APP_THEME_LOOK[themeFor(opt.id)];
                    return (
                      <button
                        key={opt.id}
                        onClick={() => set('style', opt.id)}
                        aria-pressed={on}
                        style={{
                          ...s.styleCard,
                          borderColor: on ? 'var(--studio-accent)' : 'var(--studio-border)',
                          borderWidth: on ? 2 : 1,
                          padding: on ? 9 : 10,
                          background: on ? 'var(--studio-accent-soft)' : 'var(--studio-bg-muted)',
                        }}
                      >
                        {on && <span style={s.cardCheck}>{renderCheck(18)}</span>}
                        <div
                          data-style-theme={themeFor(opt.id)}
                          style={{ ...s.stylePreview, background: look.ground, borderColor: look.edge }}
                        >
                          {opt.bars.map((bar, bi) => (
                            <div
                              key={bi}
                              style={{
                                width: bar.w,
                                height: bar.h,
                                borderRadius: bar.r,
                                // The first bar is the app's heading, in the style's accent.
                                background: bi === 0 ? accentFor(opt.id) : look.ink,
                                opacity: bar.o,
                                marginTop: bi === 0 ? 0 : 5,
                              }}
                            />
                          ))}
                        </div>
                        <span style={{
                          ...s.styleLabel,
                          color: on ? 'var(--studio-accent)' : 'var(--studio-text-dim)',
                          fontWeight: on ? 600 : 400,
                        }}>{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/*
                A "Reference images" upload used to sit here. It worked as an
                input and did nothing as data: the File objects went into brief
                state, the button turned accent-coloured, showed a check and
                said "3 images selected", and then nothing in the app ever read
                them — no request builder touched referenceImages, so the model
                never saw a single pixel. A control that confirms receipt and
                discards the thing is worse than no control.

                Sending them is a real feature, not a wiring fix: it needs a
                vision-capable request shape per provider and a size budget.
                Until that exists, the wizard does not ask.
              */}
            </section>
          )}
        </div>
      </div>

      {/* Where the service worker's notices are drawn while the brief is up: in the page, above
          the bar of actions, where they cover nothing (components/common/NoticeSlot.tsx). */}
      <NoticeSlot />

      {/* Bottom bar */}
      <div style={{ ...s.bottomBar, padding: m ? '10px 16px 12px' : '14px 24px', flexWrap: m ? 'wrap' : 'nowrap', rowGap: 8 }}>
        <button
          onClick={handlePrev}
          className="st-brief-tap"
          style={s.bottomBack}
          {...hover('transparent', 'var(--studio-surface)')}
        >
          <Icon name="chevron-left" size={16} />
          {isFirst ? 'Cancel' : 'Back'}
        </button>

        {/* Beside the button it explains, on every width. This was once
            desktop-only, so on a phone Generate was disabled with nothing to
            say why; later it sat in the step bar, where on a phone it ran
            into the steps. Next to Generate is where the question is asked. */}
        <div
          role="status"
          aria-live="polite"
          style={{
            ...s.reqChip,
            ...(m ? s.reqChipNarrow : {}),
            color: canSubmit ? 'var(--studio-text-dim)' : 'var(--studio-text-muted)',
          }}
        >
          <Icon
            name={canSubmit ? 'check' : 'info'}
            size={14}
            color={canSubmit ? 'var(--studio-live)' : 'var(--studio-text-dim)'}
          />
          <span>
            {loadingGame ? 'Preparing Game Studio…' : brief.gameStudio && gameError ? gameError : invalidTitle
              ? 'Shorten the name to 64 characters.' : !canSubmit
              ? brief.gameStudio ? 'Enter a game name and description.' : 'An app name and a description are needed to generate'
              : hosted || readiness.state === 'ready'
                ? 'Ready to generate'
                : brief.gameStudio ? 'Ready to play. Connect AI for agent edits.' : 'Ready. Without an AI provider, Generate lays out the pages and the AI waits.'}
          </span>
          {canSubmit && !hosted && readiness.state !== 'ready' && !(m && brief.gameStudio && providers.length === 0) && (
            <button type="button" className="st-link-btn st-brief-tap" onClick={() => openSetupFor(readiness)}>
              {readiness.state === 'no-model' ? 'Choose a model' : 'Connect a provider'}
            </button>
          )}
        </div>

        <button
          onClick={handleNext}
          className="st-brief-tap"
          disabled={loadingGame || (isLast && !canSubmit)}
          style={{
            ...s.bottomNext,
            background: isLast && !canSubmit ? 'var(--studio-bg-muted)' : 'var(--studio-accent)',
            color: isLast && !canSubmit ? 'var(--studio-text-dim)' : 'var(--studio-bg)',
            borderColor: isLast && !canSubmit ? 'var(--studio-border)' : 'var(--studio-accent)',
            cursor: isLast && !canSubmit ? 'default' : 'pointer',
          }}
        >
          {isLast ? (
            <>
              <Icon
                name="sparkles"
                size={15}
                color={isLast && !canSubmit ? 'var(--studio-text-dim)' : 'var(--studio-bg)'}
              />
              Generate
            </>
          ) : (
            <>
              Next
              <Icon name="chevron-right" size={16} color="var(--studio-bg)" />
            </>
          )}
        </button>
      </div>
    </div>
  );
};

// Labels are set in the sans, sentence case, like the rest of the form. The
// tracked-out capitals they used to wear shouted every field name at the same
// volume as the step title; mono is left for what is code — file extensions.
const eyebrow: React.CSSProperties = {
  fontFamily: 'var(--studio-body)',
  fontSize: 13,
  fontWeight: 500,
  letterSpacing: 0,
};

const s: Record<string, React.CSSProperties> = {
  root: {
    display: 'flex',
    flexDirection: 'column',
    flex: 1,
    minHeight: 0,
    background: 'var(--studio-bg)',
    color: 'var(--studio-text)',
  },

  // Header
  header: {
    display: 'flex',
    alignItems: 'center',
    height: 52,
    borderBottom: '1px solid var(--studio-border-subtle)',
    background: 'var(--studio-bg)',
    flexShrink: 0,
    gap: 8,
  },
  backBtn: {
    display: 'flex',
    alignItems: 'center',
    gap: 4,
    padding: '6px 10px',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'transparent',
    background: 'transparent',
    color: 'var(--studio-text-muted)',
    fontSize: 13,
    cursor: 'pointer',
    borderRadius: 8,
    fontFamily: 'inherit',
    outline: 'none',
  },
  headerCenter: {
    flex: 1,
    display: 'flex',
    alignItems: 'center',
    gap: 7,
  },
  headerTitle: {
    fontFamily: 'var(--studio-display)',
    fontSize: 15,
    fontWeight: 700,
    letterSpacing: '-0.015em',
    color: 'var(--studio-text)',
  },

  // AI badge
  aiWrap: {
    position: 'relative',
  },
  aiBadge: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    padding: '5px 10px',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--studio-border)',
    borderRadius: 8,
    background: 'var(--studio-bg-elevated)',
    color: 'var(--studio-text-muted)',
    fontFamily: 'var(--studio-mono)',
    fontSize: 11,
    letterSpacing: '0.01em',
    cursor: 'pointer',
    whiteSpace: 'nowrap',
    outline: 'none',
  },
  aiBadgeLabel: {
    maxWidth: 140,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
  },
  dropBackdrop: {
    position: 'fixed',
    inset: 0,
    zIndex: 199,
  },
  dropdown: {
    position: 'absolute',
    top: '100%',
    right: 0,
    marginTop: 6,
    width: 240,
    maxWidth: 'calc(100vw - 32px)',
    maxHeight: 'min(60dvh, 360px)',
    background: 'var(--studio-panel-strong)',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--studio-border-strong)',
    borderRadius: 12,
    boxShadow: 'var(--studio-shadow)',
    zIndex: 200,
    overflow: 'auto',
  },
  dropSection: {
    padding: '8px 6px',
  },
  dropTitle: {
    ...eyebrow,
    display: 'block',
    color: 'var(--studio-text-dim)',
    padding: '4px 8px 8px',
  },
  dropItem: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    width: '100%',
    padding: '7px 8px',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'transparent',
    borderRadius: 6,
    background: 'transparent',
    color: 'var(--studio-text-muted)',
    fontSize: 12,
    cursor: 'pointer',
    fontFamily: 'inherit',
    textAlign: 'left',
    outline: 'none',
  },
  dropItemActive: {
    color: 'var(--studio-text)',
    background: 'var(--studio-surface-hover)',
  },

  // Stepper — completed / current / upcoming are three different objects, not
  // three tints of one pill, so the sequence reads without reading the labels.
  stepper: {
    display: 'flex',
    alignItems: 'center',
    gap: 12,
    height: 56,
    borderBottom: '1px solid var(--studio-border)',
    background: 'var(--studio-bg)',
    flexShrink: 0,
  },
  stepTrack: {
    display: 'flex',
    alignItems: 'center',
    minWidth: 0,
  },
  stepRail: {
    width: 28,
    height: 2,
    borderRadius: 1,
    flexShrink: 0,
  },
  stepBtn: {
    display: 'flex',
    alignItems: 'center',
    gap: 9,
    height: 34,
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'transparent',
    borderRadius: 8,
    background: 'transparent',
    cursor: 'pointer',
    whiteSpace: 'nowrap',
    fontFamily: 'inherit',
    outline: 'none',
  },
  stepChip: {
    width: 26,
    height: 26,
    borderRadius: '50%',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontFamily: 'var(--studio-mono)',
    fontSize: 11,
    fontWeight: 600,
    flexShrink: 0,
    background: 'transparent',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--studio-border-strong)',
    color: 'var(--studio-text-dim)',
    transition: 'background 0.15s, border-color 0.15s, color 0.15s',
  },
  stepChipDone: {
    background: 'var(--studio-border-strong)',
    borderColor: 'var(--studio-border-strong)',
    color: 'var(--studio-text)',
  },
  stepChipActive: {
    background: 'var(--studio-accent)',
    borderColor: 'var(--studio-accent)',
    color: 'var(--studio-on-accent)',
    boxShadow: '0 0 0 4px var(--studio-accent-soft)',
  },
  stepLabel: {
    fontSize: 13,
    letterSpacing: '-0.005em',
  },
  reqChip: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    fontSize: 13,
    lineHeight: 1.35,
    marginLeft: 'auto',
    marginRight: 14,
  },
  reqChipNarrow: {
    order: -1,
    flexBasis: '100%',
    margin: 0,
    fontSize: 12.5,
  },

  // Scroll + sheet
  scroll: {
    flex: 1,
    overflow: 'auto',
    minHeight: 0,
    WebkitOverflowScrolling: 'touch',
    display: 'flex',
    flexDirection: 'column',
  },
  // (The parts of the brief are laid out in styles/studio.css, under .st-brief-parts.)

  // Step header
  stepHeader: {
    marginBottom: 18,
  },
  stepTitle: {
    fontFamily: 'var(--studio-display)',
    fontWeight: 700,
    lineHeight: 1.1,
    margin: 0,
    letterSpacing: '-0.035em',
    color: 'var(--studio-text)',
  },
  stepSub: {
    fontSize: 13,
    color: 'var(--studio-text-muted)',
    margin: '5px 0 0',
    lineHeight: 1.5,
  },

  // Fields
  field: {
    marginBottom: 18,
  },
  label: {
    ...eyebrow,
    display: 'block',
    color: 'var(--studio-text)',
    marginBottom: 8,
  },
  req: {
    color: 'var(--studio-text-dim)',
    fontWeight: 400,
  },
  hint: {
    fontSize: 12,
    color: 'var(--studio-text-dim)',
    margin: '-3px 0 10px',
    lineHeight: 1.45,
  },
  // Fields are cut back to the page ground rather than raised off the sheet.
  // Chrome pins ::placeholder to a fixed mid grey that ignores the inherited
  // colour, and inline styles cannot reach a pseudo-element, so the field's own
  // fill is the only lever on placeholder legibility — and the page ground is
  // the value furthest from that mid grey in both themes.
  input: {
    width: '100%',
    padding: '11px 14px',
    background: 'var(--studio-bg)',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--studio-border)',
    borderRadius: 10,
    color: 'var(--studio-text)',
    fontSize: 14,
    outline: 'none',
    fontFamily: 'inherit',
    boxShadow: 'none',
    transition: 'border-color 0.12s, box-shadow 0.12s',
    boxSizing: 'border-box',
  },
  textarea: {
    width: '100%',
    padding: '11px 14px',
    background: 'var(--studio-bg)',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--studio-border)',
    borderRadius: 10,
    color: 'var(--studio-text)',
    fontSize: 14,
    outline: 'none',
    fontFamily: 'inherit',
    resize: 'vertical',
    lineHeight: 1.6,
    minHeight: 104,
    boxShadow: 'none',
    transition: 'border-color 0.12s, box-shadow 0.12s',
    boxSizing: 'border-box',
  },

  // One card language: bg-muted well, hairline border, coral 2px border plus a
  // check badge when chosen — so selection survives without colour vision.
  radioGroup: {
    display: 'flex',
    gap: 8,
  },
  radioCard: {
    position: 'relative',
    padding: '14px 16px',
    alignItems: 'flex-start',
    background: 'var(--studio-bg-muted)',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--studio-border)',
    borderRadius: 12,
    cursor: 'pointer',
    display: 'flex',
    gap: 12,
    color: 'var(--studio-text-dim)',
    transition: 'border-color 0.12s, background 0.12s',
    textAlign: 'left',
    fontFamily: 'inherit',
    outline: 'none',
  },
  radioCardActive: {
    borderColor: 'var(--studio-accent)',
    borderWidth: 2,
    padding: '13px 15px',
    background: 'var(--studio-accent-soft)',
  },
  radioLabel: {
    display: 'flex',
    alignItems: 'baseline',
    gap: 8,
    fontSize: 14,
    fontWeight: 600,
    color: 'var(--studio-text)',
  },
  langExt: {
    fontFamily: 'var(--studio-mono)',
    fontSize: 12,
    fontWeight: 400,
    color: 'var(--studio-code)',
  },
  radioDesc: {
    fontSize: 12.5,
    color: 'var(--studio-text-muted)',
    marginTop: 4,
    lineHeight: 1.45,
  },
  cardCheck: {
    position: 'absolute',
    top: 6,
    right: 6,
    display: 'flex',
    zIndex: 1,
  },
  selectedBadge: {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: '50%',
    background: 'var(--studio-accent)',
    flexShrink: 0,
  },

  // Tags
  tagInputRow: {
    display: 'flex',
    gap: 8,
  },
  tagInput: {
    flex: 1,
    minWidth: 0,
    padding: '10px 14px',
    background: 'var(--studio-bg)',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--studio-border)',
    borderRadius: 10,
    color: 'var(--studio-text)',
    fontSize: 13,
    outline: 'none',
    fontFamily: 'inherit',
    boxShadow: 'none',
    transition: 'border-color 0.12s, box-shadow 0.12s',
  },
  tagAddBtn: {
    ...eyebrow,
    color: 'var(--studio-text)',
    padding: '10px 16px',
    borderRadius: 10,
    background: 'var(--studio-bg-muted)',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--studio-border)',
    cursor: 'pointer',
    flexShrink: 0,
    outline: 'none',
  },
  tags: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: 6,
    marginTop: 10,
  },
  tag: {
    display: 'flex',
    alignItems: 'center',
    gap: 6,
    padding: '5px 6px 5px 10px',
    background: 'var(--studio-bg-muted)',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--studio-border)',
    borderRadius: 8,
    fontFamily: 'var(--studio-mono)',
    fontSize: 11.5,
    color: 'var(--studio-text)',
  },
  tagX: {
    background: 'none',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'transparent',
    borderRadius: 5,
    color: 'var(--studio-text-dim)',
    cursor: 'pointer',
    fontFamily: 'inherit',
    padding: 1,
    display: 'flex',
    outline: 'none',
  },

  // Toggle
  choiceRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    width: '100%',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--studio-border)',
    borderRadius: 12,
    cursor: 'pointer',
    fontFamily: 'inherit',
    transition: 'border-color 0.12s, background 0.12s',
    outline: 'none',
  },
  toggleLabel: {
    fontSize: 13,
    color: 'var(--studio-text)',
  },
  toggle: {
    width: 36,
    height: 20,
    borderRadius: 10,
    position: 'relative',
    transition: 'background 0.2s',
    flexShrink: 0,
  },
  toggleKnob: {
    width: 16,
    height: 16,
    borderRadius: '50%',
    background: 'var(--studio-bg)',
    boxShadow: '0 1px 2px var(--studio-overlay)',
    position: 'absolute',
    top: 2,
    transition: 'transform 0.2s',
  },

  // Style picker
  styleGrid: {
    display: 'grid',
    gap: 10,
  },
  styleCard: {
    position: 'relative',
    background: 'var(--studio-bg-muted)',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--studio-border)',
    borderRadius: 12,
    cursor: 'pointer',
    fontFamily: 'inherit',
    transition: 'border-color 0.12s, background 0.12s',
    textAlign: 'center',
    outline: 'none',
  },
  stylePreview: {
    width: '100%',
    height: 58,
    borderRadius: 8,
    borderWidth: 1,
    borderStyle: 'solid',
    boxSizing: 'border-box',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'flex-start',
    justifyContent: 'center',
    padding: '0 12px',
    overflow: 'hidden',
  },
  styleLabel: {
    ...eyebrow,
    display: 'block',
    marginTop: 9,
    fontSize: 12.5,
    transition: 'color 0.12s',
  },

  // Upload
  uploadBtn: {
    width: '100%',
    padding: 22,
    borderWidth: 2,
    borderStyle: 'dashed',
    borderColor: 'var(--studio-border-strong)',
    borderRadius: 12,
    background: 'var(--studio-bg-muted)',
    color: 'var(--studio-text-dim)',
    cursor: 'pointer',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    fontSize: 13,
    fontFamily: 'inherit',
    transition: 'border-color 0.12s, background 0.12s, color 0.12s',
    outline: 'none',
  },
  imgTag: {
    display: 'flex',
    alignItems: 'center',
    gap: 5,
    padding: '4px 5px 4px 9px',
    background: 'var(--studio-bg-muted)',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--studio-border)',
    borderRadius: 7,
    fontFamily: 'var(--studio-mono)',
    fontSize: 11,
    color: 'var(--studio-text-muted)',
  },

  // Bottom bar — the three dots that used to sit here duplicated the step bar,
  // so the step bar is now the only place progress is reported.
  bottomBar: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderTop: '1px solid var(--studio-border)',
    background: 'var(--studio-bg)',
    flexShrink: 0,
  },
  bottomBack: {
    display: 'flex',
    alignItems: 'center',
    gap: 4,
    padding: '9px 14px',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--studio-border)',
    borderRadius: 10,
    background: 'transparent',
    color: 'var(--studio-text-muted)',
    fontSize: 13,
    fontWeight: 500,
    cursor: 'pointer',
    fontFamily: 'inherit',
    outline: 'none',
  },
  bottomNext: {
    display: 'flex',
    alignItems: 'center',
    gap: 7,
    padding: '9px 20px',
    borderWidth: 1,
    borderStyle: 'solid',
    borderColor: 'var(--studio-accent)',
    borderRadius: 10,
    background: 'var(--studio-accent)',
    color: 'var(--studio-bg)',
    fontSize: 13,
    fontWeight: 600,
    letterSpacing: '0.01em',
    fontFamily: 'inherit',
    transition: 'background 0.12s, color 0.12s, border-color 0.12s',
    outline: 'none',
  },
};
