import React, { useState, useRef, useEffect, useCallback, useId } from 'react';
import { useAIStore, useVFSStore } from '../../stores';
import { Icon } from '../common/Icon';
import { useModalFocus } from '@softn/editor-shared/useModalFocus';
import type { LogicLanguage, ProjectBrief, RuntimeTarget, VisualStyle } from '../../types/studio';
import { accentFor, themeFor } from '../../lib/studioProject';
import { APP_NAME_LIMIT, supportsWebApps, unnamed } from '../../lib/newProject';
import { projectContainerMode } from '../../lib/sourceKinds';
import { isHostedEditor } from '@softn/editor-shared/hostedEditor';
import { AIStatusPill, openSetupFor, useAIReadiness } from '../ai/AIStatusPill';
import { NoticeSlot } from '../common/NoticeSlot';
import arenaImage from './arena.jpg';
import groveImage from './grove.jpg';
import platformerImage from './platformer-2d.jpg';
import adventureImage from './adventure-2d.jpg';
import shooterImage from './shooter-2d.jpg';

export interface BriefSubmission {
  /** Show the plan before anything is built. */
  plan: boolean;
  /** Have the AI build it; without, the project opens with its starting files. */
  build: boolean;
  /** Aborted when the person changes the brief or leaves it before its files have come. */
  signal: AbortSignal;
}

interface BriefWizardProps {
  /** What the form opens with: what the start page's box held, or the brief of a plan sent back. */
  initial: ProjectBrief;
  /** Leave without making anything: to the start page, or to the plan when `revising`. */
  onBack: () => void;
  /** Rejects when the project's files could not be had. */
  onSubmit: (brief: ProjectBrief, submission: BriefSubmission) => Promise<void>;
  /** The brief is that of a plan sent back to be changed (the plan's "Change it"). */
  revising?: boolean;
}

/**
 * The grounds an app is drawn on, light and dark (@softn/components' theme tokens: white and
 * slate 900), the ink of its text, and an edge so a white swatch shows on Studio's light theme.
 * Fixed values on purpose: a swatch shows the app, not Studio.
 */
const APP_THEME_LOOK: Record<'light' | 'dark', { ground: string; ink: string; edge: string }> = {
  light: { ground: '#ffffff', ink: '#0f172a', edge: 'rgba(15, 23, 42, 0.16)' },
  dark: { ground: '#0f172a', ink: '#f8fafc', edge: 'rgba(248, 250, 252, 0.14)' },
};

/**
 * Each style drawn as the app it makes: on its theme's ground (studioProject's themeFor), with
 * its heading in its accent (accentFor), and its form sketched by bar weight, spacing and corner
 * radius.
 */
const STYLES: ReadonlyArray<{ id: VisualStyle; label: string; bars: ReadonlyArray<{ w: string; h: number; r: number; o: number }> }> = [
  { id: 'clean', label: 'Clean', bars: [{ w: '62%', h: 5, r: 3, o: 1 }, { w: '40%', h: 4, r: 2, o: 0.38 }, { w: '84%', h: 12, r: 5, o: 0.14 }] },
  { id: 'bold', label: 'Bold', bars: [{ w: '72%', h: 9, r: 2, o: 1 }, { w: '46%', h: 7, r: 2, o: 0.5 }, { w: '88%', h: 13, r: 2, o: 0.22 }] },
  { id: 'minimal', label: 'Minimal', bars: [{ w: '38%', h: 2, r: 1, o: 1 }, { w: '22%', h: 2, r: 1, o: 0.3 }, { w: '52%', h: 6, r: 1, o: 0.1 }] },
  { id: 'playful', label: 'Playful', bars: [{ w: '52%', h: 8, r: 99, o: 1 }, { w: '32%', h: 8, r: 99, o: 0.42 }, { w: '74%', h: 14, r: 99, o: 0.18 }] },
  { id: 'dark', label: 'Dark', bars: [{ w: '62%', h: 5, r: 3, o: 1 }, { w: '40%', h: 4, r: 2, o: 0.5 }, { w: '84%', h: 12, r: 5, o: 0.24 }] },
];

const GAME_SCENES = [
  { id: 'arena', name: 'Coin Arena', image: arenaImage, detail: '3D, an open arena' },
  { id: 'grove', name: 'Maple Shrine', image: groveImage, detail: '3D, a wooded island' },
  { id: 'platformer-2d', name: 'Flag Run', image: platformerImage, detail: '2D, run and jump' },
  { id: 'adventure-2d', name: 'Garden Walk', image: adventureImage, detail: '2D, seen from above' },
  { id: 'shooter-2d', name: 'Sky Raid', image: shooterImage, detail: '2D, a space shooter' },
] as const;

const TARGETS: ReadonlyArray<{ id: RuntimeTarget; label: string; hint: string }> = [
  { id: 'web', label: 'Browser', hint: 'On phones and computers.' },
  { id: 'desktop', label: 'Desktop', hint: 'A program for Windows, Mac or Linux.' },
  { id: 'dual', label: 'Both', hint: 'In a browser, and as a program.' },
];

const LANGUAGE_LABEL: Record<LogicLanguage, string> = { javascript: 'JavaScript', typescript: 'TypeScript', python: 'Python' };

/** Where an app keeps its data. One of the APIs is written in a language of its own, chosen under it. */
type Keeps = 'none' | 'api' | 'formlogic';
const keepsOf = (backend: ProjectBrief['containerBackend']): Keeps => (!backend || backend === 'none' ? 'none' : backend === 'formlogic' ? 'formlogic' : 'api');

// Enter also confirms an input method's candidate (Japanese, Chinese, Korean); that Enter used
// to add the half-typed name as a page. Safari can report the composition as finished on that
// keydown but still marks it with the IME key code.
const addsOnEnter = (e: React.KeyboardEvent): boolean =>
  e.key === 'Enter' && !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229;

/**
 * The names in what was typed into a page or collection field: one, or several with commas
 * between them, as the field's own example is written ("Bookings, Customers"). Typed that way it
 * was one page, called "Bookings, Customers".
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

/** A field that takes names one after another, shown under it with a way to take each back. */
function NamesField({ id, label, noun, placeholder, names, value, onValue, onNames }: {
  id: string;
  label: string;
  noun: string;
  placeholder: string;
  names: string[];
  value: string;
  onValue: (value: string) => void;
  onNames: (names: string[]) => void;
}) {
  const add = () => {
    onNames(withNames(names, typedNames(value)));
    onValue('');
  };
  return (
    <div className="st-field">
      <label htmlFor={id} className="st-field-label">{label} <span className="st-field-optional">(optional)</span></label>
      <div className="st-brief-add">
        <input id={id} type="text" className="st-input" value={value} placeholder={placeholder}
          onChange={(e) => onValue(e.target.value)}
          onKeyDown={(e) => { if (addsOnEnter(e)) { e.preventDefault(); add(); } }} />
        <button type="button" className="st-btn" aria-label={`Add ${noun}`} onClick={add}>Add</button>
      </div>
      {names.length > 0 && (
        <ul className="st-brief-names" aria-label={label}>
          {names.map((name) => (
            <li key={name}>
              {name}
              <button type="button" className="st-icon-btn" aria-label={`Remove ${noun} ${name}`} onClick={() => onNames(names.filter((other) => other !== name))}>
                <Icon name="x" size={12} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** One question with a few answers, each with a line about it. */
function Choices<T extends string>({ label, options, value, onChoose }: {
  label: string;
  options: ReadonlyArray<{ id: T; label: string; hint: string }>;
  value: T;
  onChoose: (id: T) => void;
}) {
  const id = useId();
  return (
    <div className="st-field">
      <div id={id} className="st-field-label">{label}</div>
      <div role="group" aria-labelledby={id} className="st-picks">
        {options.map((option) => (
          <button key={option.id} type="button" className="st-pick" aria-pressed={value === option.id} onClick={() => onChoose(option.id)}>
            <strong>{option.label}</strong>
            <span>{option.hint}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * The brief: what the start page's box asks for, with room for more. Only the
 * description is needed. What a person is most likely to have a view on is on
 * the page (an app or a game, how it looks); the rest is folded away with its
 * answers readable on the fold.
 *
 * It covers the page: it is a dialog, owns the keyboard while it is up (Tab
 * stays inside, Escape is the way back), and says so to assistive tech.
 */
export const BriefWizard: React.FC<BriefWizardProps> = ({ initial, onBack, onSubmit, revising = false }) => {
  const { providers, activeProviderId, setActiveProvider } = useAIStore();
  const setupOpen = useAIStore((st) => st.setupDialog !== null);
  const readiness = useAIReadiness();
  const hosted = isHostedEditor();
  const supportsWeb = supportsWebApps();

  const [brief, updateBrief] = useState<ProjectBrief>(() => ({
    ...initial,
    // Of a brief saved before the choice existed, what its files say.
    ...(revising && initial.appFormat === undefined && useVFSStore.getState().files.size > 0 && projectContainerMode(useVFSStore.getState().files, initial) === 'web'
      ? { appFormat: 'container' as const }
      : {}),
    // A brief saved before the choice existed was JavaScript; say so, so
    // the form shows a selection and the rebuilt project keeps it.
    logicLanguage: initial.logicLanguage ?? 'javascript',
    referenceImages: initial.referenceImages ?? [],
  }));
  const [pageInput, setPageInput] = useState('');
  const [collInput, setCollInput] = useState('');
  /** Whether the plan is shown first, once the person has said; until then it follows from what they asked for. */
  const [planChoice, setPlanChoice] = useState<boolean | null>(null);
  const [showProviderDropdown, setShowProviderDropdown] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [missing, setMissing] = useState(false);
  const descriptionRef = useRef<HTMLTextAreaElement>(null);

  // A game's starter is downloaded the first time. Changing the brief or leaving it while that
  // is under way takes the press back.
  const request = useRef<AbortController>();
  useEffect(() => {
    const controller = new AbortController();
    request.current = controller;
    setBusy(false);
    setError('');
    return () => controller.abort();
  }, [brief, pageInput, collInput]);

  // What the form opened with. Once something here differs from it, leaving asks first: Escape,
  // Home and Cancel each threw away a brief that had been typed, without a word, and Escape is
  // also what puts away a browser's list of suggestions under a field.
  const opened = useRef(JSON.stringify(brief));
  const entered = JSON.stringify(brief) !== opened.current || pageInput.trim() !== '' || collInput.trim() !== '';
  const leave = () => {
    const question = revising
      ? 'Go back to the plan? The changes you made here are not kept.'
      : 'Leave this page? What you entered here is not kept.';
    if (entered && !window.confirm(question)) return;
    request.current?.abort();
    onBack();
  };

  const set = <K extends keyof ProjectBrief>(key: K, value: ProjectBrief[K]) =>
    updateBrief((b) => ({ ...b, [key]: value }));

  const game = Boolean(brief.gameStudio);
  const format = brief.appFormat ?? (brief.logicLanguage === 'typescript' ? 'container' : 'ui');
  const language = brief.logicLanguage ?? 'javascript';
  const keeps = keepsOf(brief.containerBackend);
  const invalidTitle = brief.appName.trim().length > APP_NAME_LIMIT;
  const usesTorch = brief.pythonPackages?.includes('torch') ?? false;

  const setGame = (on: boolean) => updateBrief((b) => (on
    ? {
      ...b,
      gameStudio: true,
      appFormat: 'container',
      logicLanguage: b.logicLanguage === 'python' ? 'javascript' : b.logicLanguage,
      containerBackend: b.containerBackend === 'php' || b.containerBackend === 'formlogic' ? 'none' : b.containerBackend,
    }
    : { ...b, gameStudio: undefined }));

  // A plan is worth reading before the build when it holds something the person named.
  const named = brief.pages.length > 0 || brief.collections.length > 0 || brief.authNeeded || pageInput.trim() !== '' || collInput.trim() !== '';
  const plan = planChoice ?? (revising || named);
  const canBuild = hosted || readiness.state === 'ready';

  /** Whether there is enough to go on; if not, says what is missing, where it is. */
  const check = (): boolean => {
    if (!brief.description.trim()) {
      setMissing(true);
      descriptionRef.current?.focus();
      return false;
    }
    return !invalidTitle;
  };

  const submit = useCallback(async (build: boolean) => {
    const { signal } = request.current!;
    setBusy(true);
    setError('');
    try {
      // What is typed in a names field and not added yet is taken as added: a name typed and left
      // there (Add not pressed) was dropped without a word, and the app came back without the page.
      await onSubmit({
        ...brief,
        pages: withNames(brief.pages, typedNames(pageInput)),
        collections: withNames(brief.collections, typedNames(collInput)),
      }, { plan, build, signal });
    } catch (cause) {
      if (!signal.aborted) setError(`Could not start. ${cause instanceof Error ? cause.message : String(cause)}`);
    } finally {
      if (!signal.aborted) setBusy(false);
    }
  }, [brief, collInput, onSubmit, pageInput, plan]);

  const press = (build: boolean) => {
    if (busy || !check()) return;
    if (build && !plan && !canBuild) openSetupFor(readiness, { build: () => void submit(true) });
    else void submit(build);
  };

  // While the AI setup is open over the brief, the setup owns the keyboard: Escape closes it, not
  // the brief (which would throw it away).
  const dialogRef = useModalFocus(!setupOpen, leave, '#brief-description');
  // The provider picker sits above the brief. Escape dismisses only the picker,
  // and tabbing through its choices must not reach the form behind the backdrop.
  const activeProvider = providers.find((p) => p.id === activeProviderId);
  const aiLabel = readiness.state === 'no-model' ? `${readiness.name}: choose a model` : activeProvider?.name || 'Choose a provider';
  const pickerOpen = showProviderDropdown && !hosted && !setupOpen && providers.length > 0;
  const pickerRef = useModalFocus(pickerOpen, () => setShowProviderDropdown(false), 'button[aria-pressed="true"]');

  const languages: { id: LogicLanguage; label: string; hint: string }[] = [
    { id: 'javascript', label: 'JavaScript', hint: game ? 'The game’s rules are in game.js.' : 'The usual choice. Starts quickest.' },
    ...(game || format === 'container' ? [{ id: 'typescript' as const, label: 'TypeScript', hint: game ? 'The game’s rules are in game.ts.' : 'JavaScript with types. Nothing to compile.' }] : []),
    // One language for all of an app's logic: the runtime refuses a bundle that mixes them.
    ...(game ? [] : [{ id: 'python' as const, label: 'Python', hint: hosted ? 'Write the app’s logic in Python.' : 'Starts slower. Preview it once online to use it offline.' }]),
  ];

  const keepsOptions: { id: Keeps; label: string; hint: string }[] = game
    ? [
      { id: 'none', label: 'Not kept', hint: 'Play for its own sake.' },
      { id: 'api', label: 'In a database', hint: 'The best score for each name, through an API.' },
    ]
    : [
      { id: 'none', label: 'On this device', hint: 'In the browser of whoever uses the app. Works offline.' },
      { id: 'api', label: 'With an API and database', hint: 'Shared by everyone who uses it. Written in PHP, JavaScript or TypeScript.' },
      { id: 'formlogic', label: 'FormLogic tables', hint: 'In a FormLogic workspace, with its tables and API.' },
    ];

  const summary = [
    ...(brief.pages.length > 0 ? [`${game ? 'Screens' : 'Pages'}: ${brief.pages.length}`] : []),
    ...(brief.collections.length > 0 ? [`Data: ${brief.collections.length}`] : []),
    ...(brief.authNeeded ? ['People sign in'] : []),
    `Runs in: ${brief.target === 'web' ? 'browser' : brief.target === 'desktop' ? 'desktop' : 'browser and desktop'}`,
    `Written in: ${LANGUAGE_LABEL[language]}`,
    game
      ? `Best scores: ${keeps === 'none' ? 'not kept' : 'in a database'}`
      : `Saves data: ${keeps === 'none' ? 'on this device' : keeps === 'api' ? 'in a database' : 'in FormLogic'}`,
  ];

  const said = missing ? 'Say what it should do first.'
    : invalidTitle ? `Shorten the name to ${APP_NAME_LIMIT} characters.`
    : error ? error
    : busy ? (game ? 'Getting the game’s files…' : 'Starting…')
    : canBuild || plan ? ''
    : game ? 'Without an AI you get the starting scene, to play and edit yourself.' : 'Without an AI you get an empty app to edit yourself.';

  return (
    <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="brief-wizard-title" tabIndex={-1} className="st-brief">
      <div className="st-brief-head">
        <button type="button" onClick={leave} className="st-btn st-btn-ghost st-brief-back">
          <Icon name="chevron-left" size={18} />
          {revising ? 'Plan' : 'Home'}
        </button>

        {/* Which AI builds it: a menu, where there are any to pick from. With none, the button that
            builds is the one that connects one. */}
        {hosted ? <AIStatusPill compact /> : providers.length > 0 && (
        <div className="st-brief-ai">
          <button
            type="button"
            onClick={() => setShowProviderDropdown(!pickerOpen)}
            className="st-ai-pill"
            data-state={readiness.state}
            aria-label={activeProvider ? `AI provider, ${aiLabel}` : aiLabel}
            aria-haspopup="dialog"
            aria-expanded={pickerOpen}
            aria-controls={pickerOpen ? 'brief-provider-picker' : undefined}
          >
            <Icon name="ai" size={14} />
            <span className="st-ai-pill-name">{aiLabel}</span>
            <Icon name="chevron-down" size={12} />
          </button>

          {pickerOpen && (
            <>
              <div className="st-brief-backdrop" onClick={() => setShowProviderDropdown(false)} />
              <div ref={pickerRef} id="brief-provider-picker" role="dialog" aria-modal="true" aria-label="Choose an AI provider" className="st-brief-picker">
                {providers.map((p) => (
                  <button key={p.id} type="button" aria-pressed={activeProviderId === p.id}
                    onClick={() => { setActiveProvider(p.id); setShowProviderDropdown(false); }}>
                    <span>{p.name}</span>
                    {activeProviderId === p.id && <Icon name="check" size={14} />}
                  </button>
                ))}
                <button type="button" className="st-brief-picker-setup" onClick={() => { setShowProviderDropdown(false); openSetupFor(readiness); }}>
                  {readiness.state === 'no-model' ? 'Choose a model…' : 'Set up the AI…'}
                </button>
              </div>
            </>
          )}
        </div>
        )}
      </div>

      <div className="st-brief-scroll">
        <div className="st-brief-form">
          <h1 id="brief-wizard-title" className="st-brief-title">{revising ? 'Change the brief' : game ? 'New game' : 'New app'}</h1>

          <div className="st-field">
            <label htmlFor="brief-description" className="st-field-label">What should it do?</label>
            <textarea
              ref={descriptionRef}
              id="brief-description"
              className="st-input st-brief-description"
              rows={5}
              required
              aria-invalid={missing || undefined}
              aria-describedby={missing ? 'brief-said' : undefined}
              value={brief.description}
              onChange={(e) => { setMissing(false); set('description', e.target.value); }}
              placeholder={game
                ? 'Race through a forest as a fox. Collect all the coins before sunset and keep the fastest time.'
                : 'A booking page for a bike shop, with a list of jobs and their status. Each job has a customer, a bike and a day it is due.'}
            />
          </div>

          <div className="st-field">
            <label htmlFor="brief-app-name" className="st-field-label">Name <span className="st-field-optional">(optional)</span></label>
            <input id="brief-app-name" type="text" className="st-input" value={brief.appName}
              aria-invalid={invalidTitle || undefined} aria-describedby={invalidTitle ? 'brief-said' : 'brief-name-hint'}
              onChange={(e) => set('appName', e.target.value)} />
            <p id="brief-name-hint" className="st-field-hint">It is called “{unnamed(game ? 'game' : 'app')}” until you or the AI name it.</p>
          </div>

          {supportsWeb && (
            <div className="st-segmented" role="radiogroup" aria-label="What kind">
              {[{ on: false, label: 'App' }, { on: true, label: 'Game' }].map(({ on, label }) => (
                <label key={label} className="st-segment" data-checked={game === on || undefined}>
                  <input type="radio" name="brief-kind" checked={game === on} onChange={() => setGame(on)} />
                  {label}
                </label>
              ))}
            </div>
          )}

          {game && (
            <div className="st-field">
              <div id="brief-scene-label" className="st-field-label">Starting scene</div>
              <div role="group" aria-labelledby="brief-scene-label" className="st-scenes">
                {GAME_SCENES.map((scene) => (
                  <button key={scene.id} type="button" className="st-pick" aria-pressed={(brief.gameTemplate ?? 'arena') === scene.id} onClick={() => set('gameTemplate', scene.id)}>
                    <img alt="" src={scene.image} width={500} height={300} />
                    <strong>{scene.name}</strong>
                    <span>{scene.detail}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="st-field">
            <div id="brief-style-label" className="st-field-label">Style</div>
            <div role="group" aria-labelledby="brief-style-label" className="st-styles">
              {STYLES.map((option) => {
                const look = APP_THEME_LOOK[themeFor(option.id)];
                return (
                  <button key={option.id} type="button" className="st-pick" aria-pressed={brief.style === option.id} onClick={() => set('style', option.id)}>
                    <span className="st-style-look" data-style-theme={themeFor(option.id)} style={{ background: look.ground, borderColor: look.edge }}>
                      {option.bars.map((bar, i) => (
                        // The first bar is the app's heading, in the style's accent.
                        <span key={i} style={{ width: bar.w, height: bar.h, borderRadius: bar.r, opacity: bar.o, background: i === 0 ? accentFor(option.id) : look.ink }} />
                      ))}
                    </span>
                    <strong>{option.label}</strong>
                  </button>
                );
              })}
            </div>
          </div>

          <details className="st-brief-more" open={revising || undefined}>
            <summary>
              <strong>{game ? 'Screens, scores and language' : 'Pages, data and language'}</strong>
              <span className="st-brief-summary">{summary.map((line) => <span key={line}>{line}</span>)}</span>
            </summary>
            <div className="st-brief-more-body">
              <NamesField id="brief-pages" label={game ? 'Screens' : 'Pages'} noun={game ? 'screen' : 'page'}
                placeholder={game ? 'Play, High scores' : 'Bookings, Customers'}
                names={brief.pages} value={pageInput} onValue={setPageInput} onNames={(names) => set('pages', names)} />
              <NamesField id="brief-collections" label="Lists of data" noun="list"
                placeholder={game ? 'Players, Awards' : 'Jobs, Customers, Bikes'}
                names={brief.collections} value={collInput} onValue={setCollInput} onNames={(names) => set('collections', names)} />

              <label className="st-check">
                <input type="checkbox" checked={brief.authNeeded} onChange={(e) => set('authNeeded', e.target.checked)} />
                <span>People sign in to use it</span>
              </label>

              <Choices label="Runs in" options={TARGETS} value={brief.target} onChoose={(id) => set('target', id)} />

              {/* A host's Agent offers what the host runs. */}
              {!game && (supportsWeb || brief.appFormat === 'container') && (
                <Choices label="Made with" value={format}
                  options={[
                    { id: 'container', label: 'Web app', hint: 'HTML and CSS, or React or Vue.' },
                    { id: 'ui', label: 'SoftN pages (.ui)', hint: 'Screens put together from ready-made parts.' },
                  ]}
                  onChoose={(id) => updateBrief((b) => ({
                    ...b,
                    appFormat: id,
                    logicLanguage: id === 'ui' && b.logicLanguage === 'typescript' ? 'javascript' : b.logicLanguage,
                  }))} />
              )}

              <Choices label="Written in" options={languages} value={language} onChoose={(id) => set('logicLanguage', id)} />

              {/* Python only: torch is a Python package, and the app has to ask for it in
                  manifest.json before it can import it. */}
              {language === 'python' && (
                <label className="st-check">
                  <input type="checkbox" checked={usesTorch} aria-describedby="brief-torch-hint"
                    onChange={() => set('pythonPackages', usesTorch ? (brief.pythonPackages ?? []).filter((name) => name !== 'torch') : [...(brief.pythonPackages ?? []), 'torch'])} />
                  <span>
                    Uses machine learning (torch)
                    <span id="brief-torch-hint" className="st-field-hint">Models and training in the app’s own Python. The first import takes about a second.</span>
                  </span>
                </label>
              )}

              <Choices label={game ? 'Best scores' : 'Saves data'} options={keepsOptions} value={keeps}
                onChoose={(id) => { if (id !== keeps) set('containerBackend', id === 'api' ? (game ? 'javascript' : 'php') : id); }} />
              {keeps === 'api' && (
                <div className="st-field">
                  <div id="brief-api-label" className="st-field-label">API written in</div>
                  <div className="st-segmented" role="radiogroup" aria-labelledby="brief-api-label">
                    {([['php', 'PHP'], ['javascript', 'JavaScript'], ['typescript', 'TypeScript']] as const).filter(([id]) => !game || id !== 'php').map(([id, label]) => (
                      <label key={id} className="st-segment" data-checked={brief.containerBackend === id || undefined}>
                        <input type="radio" name="brief-api" checked={brief.containerBackend === id} onChange={() => set('containerBackend', id)} />
                        {label}
                      </label>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </details>

          <label className="st-check">
            <input type="checkbox" checked={plan} onChange={(e) => setPlanChoice(e.target.checked)} />
            <span>Show me the plan first</span>
          </label>
        </div>
      </div>

      {/* Where the service worker's notices are drawn while the brief is up: in the page, above
          the bar of actions, where they cover nothing (components/common/NoticeSlot.tsx). */}
      <NoticeSlot />

      <div className="st-brief-foot">
        <p id="brief-said" role="status" className="st-brief-said" data-kind={missing || invalidTitle || error ? 'error' : undefined}>{said}</p>
        <div className="st-brief-actions">
          {plan || canBuild ? (
            <button type="button" className="st-btn st-btn-primary" aria-busy={busy || undefined} onClick={() => press(true)}>{plan ? 'Show the plan' : 'Build it'}</button>
          ) : (
            <>
              <button type="button" className="st-btn" onClick={() => press(false)}>{game ? 'Open the scene' : 'Make an empty app'}</button>
              <button type="button" className="st-btn st-btn-primary" aria-busy={busy || undefined} onClick={() => press(true)}>
                {readiness.state === 'no-model' ? 'Choose a model and build' : 'Connect AI and build'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
