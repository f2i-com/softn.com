import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { hostedWebContainersEnabled, isHostedEditor } from '@softn/editor-shared/hostedEditor';
import { useModalFocus } from '@softn/editor-shared/useModalFocus';
import { COMPONENT_STARTERS, STARTER_APPS, WEB_STARTERS, createStarterApp, createWebStarter, type StarterApp, type StarterFile } from '@softn/editor-shared/webStarters';
import type { LogicLanguage } from '../../utils/logicFiles';
import shrine from '../../../../softn-game/src/previews/Maple-Shrine.jpg';
import flagRun from '../../../../softn-game/src/starters/2d-platformer.webp';
import type { GameStart } from '../../utils/gameProject';
import type { ProjectSnapshot } from '../../utils/openProject';
import { runsBesideCode } from '../../utils/livePreviewChoice';
import { LayoutThumbnail } from './LayoutThumbnail';
import { DesignerChoices, type EditorLaunch } from '@softn/editor-shared/AuthoringWorkspace';

const SCENE_DETAILS: Record<GameStart, string> = {
  grove: 'Move a fox, collect five coins and customise a playable game.',
  blank: 'Build a scene from scratch with objects, lights and scripts.',
  'platformer-2d': 'Run and jump to the flag. Paint the level and draw the sprites yourself.',
  'blank-2d': 'Build a 2D game from scratch with tiles, sprites and scripts.',
};

export type StarterTemplate = 'blank' | 'landing' | 'dashboard';
export type NewProjectFormat = 'ui' | 'web';
export type NewProjectLanguage = LogicLanguage | 'typescript';
export type NewProjectBackend = 'none' | 'formlogic' | 'php' | 'javascript' | 'typescript';

export interface NewProjectConfig {
  name: string;
  description: string;
  theme: 'light' | 'dark' | 'system';
  template: StarterTemplate;
  format?: NewProjectFormat;
  /** Optional backend & database choice (FormLogic tables/API or sandboxed PHP/JS/TS + SQLite) for either Web or Classic `.ui`. */
  backend?: NewProjectBackend;
  language: NewProjectLanguage;
  pythonPackages: string[];
}

interface NewProjectDialogProps {
  onGame?: (snapshot: ProjectSnapshot) => void;
  onDesigner?: (launch: EditorLaunch) => void;
  isOpen: boolean;
  onClose: () => void;
  onCreate: (config: NewProjectConfig, starterFiles?: StarterFile[]) => void;
}

export const TEMPLATES: { key: StarterTemplate; title: string; description: string }[] = [
  { key: 'blank', title: 'Blank', description: 'An empty page to build from scratch.' },
  { key: 'landing', title: 'Landing page', description: 'A heading, a short introduction and a call to action.' },
  { key: 'dashboard', title: 'Dashboard', description: 'Stat tiles, cards and a list with editable sample data.' },
];

const PROJECT_TYPES = [
  { id: 'starter', label: 'Web starter' },
  { id: 'web', label: 'Web layout' },
  { id: 'ui', label: 'Classic SoftN' },
  { id: 'game', label: 'Game Studio' },
] as const;
type ProjectType = (typeof PROJECT_TYPES)[number]['id'];

const LANGUAGES = [
  { id: 'javascript', label: 'JavaScript', file: 'app.js', classicFile: 'logic/main.logic' },
  { id: 'typescript', label: 'TypeScript', file: 'app.ts', classicFile: null },
  { id: 'python', label: 'Python', file: 'main.py', classicFile: 'logic/main.py' },
] as const;

const PROJECT_BACKENDS: { key: NewProjectBackend; title: string; description: string; path: string }[] = [
  { key: 'none', title: 'Lists', description: 'The app keeps its data on the device it runs on, and works offline.', path: 'xdb/*.xdb' },
  { key: 'formlogic', title: 'FormLogic API', description: 'Private tables and an API, on the FormLogic site the app is installed on.', path: 'server/main.logic' },
  { key: 'php', title: 'PHP + SQLite', description: 'A PHP 8 API of the app’s own, with an SQLite database. It runs in the browser, or on a server many people share.', path: 'backend/index.php' },
  { key: 'javascript', title: 'JS API + SQLite', description: 'A JavaScript API of the app’s own, with an SQLite database.', path: 'backend/server.js' },
  { key: 'typescript', title: 'TS API + SQLite', description: 'A TypeScript API of the app’s own, with an SQLite database.', path: 'backend/server.ts' },
];

function moveBetweenChoices(event: KeyboardEvent<HTMLDivElement>) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
  const buttons = Array.from(event.currentTarget.querySelectorAll('button'));
  const index = buttons.indexOf(event.target as HTMLButtonElement);
  if (index < 0) return;
  let next: number;
  switch (event.key) {
    case 'ArrowRight': next = (index + 1) % buttons.length; break;
    case 'ArrowLeft': next = (index + buttons.length - 1) % buttons.length; break;
    case 'Home': next = 0; break;
    case 'End': next = buttons.length - 1; break;
    default: return;
  }
  event.preventDefault();
  buttons[next].focus();
  buttons[next].click();
}

export function NewProjectDialog({ isOpen, ...props }: NewProjectDialogProps) {
  return isOpen ? <NewProjectForm {...props} /> : null;
}

function NewProjectForm({ onClose, onCreate, onDesigner, onGame }: Omit<NewProjectDialogProps, 'isOpen'>) {
  const supportsWeb = !isHostedEditor() || hostedWebContainersEnabled();
  const fieldId = useId();
  const [projectType, setProjectType] = useState<ProjectType>(supportsWeb ? 'starter' : 'ui');
  const game = projectType === 'game';
  const [scene, setScene] = useState<GameStart>('grove');
  const [gameLanguage, setGameLanguage] = useState<'js' | 'ts'>('js');
  // A web starter is one of the finished apps, or a small one in the same framework: that is where
  // the choice of App.jsx, App.vue or neither is asked.
  const [finished, setFinished] = useState<StarterApp>(STARTER_APPS[0]);
  const [source, setSource] = useState<'app' | 'js' | 'component'>('app');
  const [template, setTemplate] = useState(TEMPLATES[0]);
  const [backend, setBackend] = useState<NewProjectBackend>('none');
  const [language, setLanguage] = useState<(typeof LANGUAGES)[number]>(LANGUAGES[0]);
  const [name, setName] = useState<string | null>(null);
  const [description, setDescription] = useState<string | null>(null);
  const [theme, setTheme] = useState<NewProjectConfig['theme']>('system');
  const [torch, setTorch] = useState(false);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  const cancelButton = useRef<HTMLButtonElement>(null);
  const errorMessage = useRef<HTMLParagraphElement>(null);

  const request = useRef(0);
  const close = () => { request.current += 1; onClose(); };
  const dialogRef = useModalFocus(true, close, supportsWeb ? 'input[type="radio"]:checked' : 'button[aria-pressed="true"]');
  useEffect(() => () => { request.current += 1; }, []);
  useEffect(() => { if (error) errorMessage.current?.focus(); }, [error]);

  const classic = projectType === 'ui';
  const small = WEB_STARTERS.find((starter) => starter.id === finished.id)!;
  const component = finished.id === 'vanilla' ? null : COMPONENT_STARTERS[finished.id];
  const starter = projectType !== 'starter' ? null : source === 'app' ? finished : source === 'component' && component ? component : small;
  const sources: { value: string; source: 'app' | 'js' | 'component'; label: string; file: string }[] = [
    { value: 'app', source: 'app', label: `All of ${finished.name}`, file: finished.sourceFile },
    ...(component ? [{ value: component.id, source: 'component' as const, label: `A small app in ${finished.id === 'vue' ? 'a Vue file' : 'JSX'}`, file: component.sourceFile }] : []),
    { value: 'js', source: 'js', label: component ? 'A small app in plain JavaScript' : 'A small app', file: small.sourceFile },
  ];
  const selectedLanguage = starter ? LANGUAGES[0] : language;
  const scriptFile = starter?.sourceFile ?? (classic ? selectedLanguage.classicFile : selectedLanguage.file);
  const defaultName = game ? (scene === 'grove' ? 'Maple Shrine' : scene === 'platformer-2d' ? 'Flag Run' : 'Untitled game') : starter?.name ?? 'Untitled App';
  const defaultDescription = starter?.description ?? '';

  function chooseType(next: ProjectType) {
    setProjectType(next);
    if (next === 'ui' && !language.classicFile) setLanguage(LANGUAGES[0]);
    setError('');
  }

  async function handleCreate() {
    if (creating) return;
    const generation = ++request.current;
    const config: NewProjectConfig = {
      name: name?.trim() || defaultName,
      description: description?.trim() ?? defaultDescription,
      theme,
      template: starter ? 'blank' : template.key,
      ...(classic ? {} : { format: 'web' as const }),
      ...(!starter && backend !== 'none' ? { backend } : {}),
      language: selectedLanguage.id,
      pythonPackages: selectedLanguage.id === 'python' && torch ? ['torch'] : [],
    };
    setError('');
    try {
      if (game && onGame) {
        if (config.name.length > 80) throw new Error('Choose a game name of 80 characters or fewer.');
        cancelButton.current?.focus();
        setCreating(true);
        const { newGameSnapshot } = await import('../../utils/gameProject');
        if (generation === request.current) onGame(newGameSnapshot(config.name, scene, gameLanguage));
      } else if (starter) {
        cancelButton.current?.focus();
        setCreating(true);
        const files = source === 'app' ? await createStarterApp(finished.id, config) : await createWebStarter(starter.id, config);
        if (generation === request.current) onCreate(config, files);
      } else {
        onCreate(config);
      }
    } catch (cause) {
      if (generation === request.current) setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      if (generation === request.current) setCreating(false);
    }
  }

  return (
    <div className="bl-overlay bl-create-overlay" onClick={close}>
      <div ref={dialogRef} className="bl-dialog bl-create" role="dialog" aria-modal="true" aria-labelledby={fieldId + '-title'} tabIndex={-1} onClick={(event) => event.stopPropagation()}>
        <header className="bl-create-head">
          <h2 id={fieldId + '-title'} className="bl-dialog-title">{game ? 'Create a new game' : 'Create a new app'}</h2>
          <button type="button" className="bl-close" onClick={close} aria-label="Close">×</button>
        </header>

        <form onSubmit={(event) => { event.preventDefault(); void handleCreate(); }}>
          <div className="bl-create-body" {...(creating ? { inert: '' } : {})}>
            {supportsWeb && (
              <fieldset>
                <legend className="bl-create-label">Project type</legend>
                <div className="bl-create-types">
                  {PROJECT_TYPES.filter(type => type.id !== 'game' || onGame).map(({ id, label }) => (
                    <label key={id} className="bl-create-type" data-selected={projectType === id}>
                      <input className="bl-create-radio" type="radio" name={fieldId + '-type'} value={id}
                        checked={projectType === id} onChange={() => chooseType(id)} />
                      {label}
                    </label>
                  ))}
                </div>
              </fieldset>
            )}

            {game ? (
              <>
                <fieldset>
                  <legend className="bl-create-label">Starting scene</legend>
                  <div className="bl-game-choices">
                    <button className="bl-choice bl-game-choice" type="button" aria-pressed={scene === 'grove'} onClick={() => setScene('grove')}>
                      <img src={shrine} alt="" />
                      Maple Shrine
                    </button>
                    <button className="bl-choice bl-game-choice" type="button" aria-pressed={scene === 'blank'} onClick={() => setScene('blank')}>
                      <svg aria-hidden="true" viewBox="0 0 180 86" fill="none" stroke="currentColor">
                        <path opacity=".4" d="M18 55 90 20l72 35-72 30Zm18-9 72 35M54 37l72 35M72 28l72 35M36 64l72-35M54 73l72-35M72 81l72-35"/>
                        <path strokeWidth="2" strokeLinejoin="round" fill="var(--ink-2)" d="m90 9 22 11v24L90 55 68 44V20Zm0 46V31l22-11M68 20l22 11"/>
                      </svg>
                      Blank scene
                    </button>
                    <button className="bl-choice bl-game-choice" type="button" aria-pressed={scene === 'platformer-2d'} onClick={() => setScene('platformer-2d')}>
                      <img src={flagRun} alt="" />
                      2D platformer
                    </button>
                    <button className="bl-choice bl-game-choice" type="button" aria-pressed={scene === 'blank-2d'} onClick={() => setScene('blank-2d')}>
                      <svg aria-hidden="true" viewBox="0 0 180 86" fill="none" stroke="currentColor">
                        <path opacity=".4" d="M30 13h120v60H30Zm20 0v60m20-60v60m20-60v60m20-60v60m20-60v60M30 33h120M30 53h120"/>
                        <path strokeWidth="2" strokeLinejoin="round" fill="var(--ink-2)" d="M80 33h20v20H80Z"/>
                      </svg>
                      Blank 2D scene
                    </button>
                  </div>
                  <p className="bl-choice-detail" aria-live="polite">
                    {SCENE_DETAILS[scene]}
                  </p>
                </fieldset>
                <fieldset>
                  <legend className="bl-create-label">Game script</legend>
                  <div className="bl-language-options">
                    {(['js', 'ts'] as const).map(id => (
                      <label key={id} className="bl-choice bl-language-option" data-checked={gameLanguage === id}>
                        <input className="bl-create-radio" type="radio" name={fieldId + '-game-language'} value={id}
                          checked={gameLanguage === id} onChange={() => setGameLanguage(id)} />
                        {id === 'ts' ? 'TypeScript' : 'JavaScript'}
                      </label>
                    ))}
                  </div>
                </fieldset>
              </>
            ) : starter ? (
              <fieldset>
                <legend className="bl-create-label">App</legend>
                <div className="bl-starter-options bl-starter-apps" role="toolbar" aria-label="Choose an app" onKeyDown={moveBetweenChoices}>
                  {STARTER_APPS.map((option) => (
                    <button key={option.id} type="button" className="bl-choice bl-starter-app" data-starter={option.id}
                      aria-pressed={finished.id === option.id} tabIndex={finished.id === option.id ? 0 : -1}
                      onClick={() => { if (option.id !== finished.id) setSource('app'); setFinished(option); setError(''); }}>
                      <img src={option.picture} alt="" width={620} height={465} decoding="async" />
                      <span>
                        <strong>{option.name}</strong>
                        <span>{option.kind} · {option.tag}</span>
                      </span>
                    </button>
                  ))}
                </div>
                <fieldset className="bl-starter-format">
                  <legend className="bl-create-label">Start with</legend>
                  <div className="bl-language-options">
                    {sources.map((option) => (
                      <label key={option.value} className="bl-choice bl-language-option" data-checked={source === option.source}>
                        <input type="radio" className="bl-create-radio" name={fieldId + '-source'} value={option.value}
                          checked={source === option.source} onChange={() => { setSource(option.source); setError(''); }} />
                        <strong>{option.label}</strong>
                        <code>{option.file}</code>
                      </label>
                    ))}
                  </div>
                </fieldset>
                <p className="bl-choice-detail" aria-live="polite">{starter.name}: {starter.description}</p>
              </fieldset>
            ) : (
              <>
                <fieldset>
                  <legend className="bl-create-label">Page layout</legend>
                  <div className="bl-starter-options" role="toolbar" aria-label="Choose page layout" onKeyDown={moveBetweenChoices}>
                    {TEMPLATES.map((option) => (
                      <button key={option.key} type="button" className="bl-choice bl-starter-tile"
                        aria-pressed={template.key === option.key} tabIndex={template.key === option.key ? 0 : -1} onClick={() => setTemplate(option)}>
                        <LayoutThumbnail template={option.key} />
                        {option.title}
                      </button>
                    ))}
                  </div>
                  <p className="bl-choice-detail" aria-live="polite">{template.description}</p>
                </fieldset>
                <fieldset>
                  <legend className="bl-create-label">Logic language</legend>
                  <div className="bl-language-options">
                    {LANGUAGES.filter((item) => !classic || item.classicFile).map((item) => (
                      <label key={item.id} className="bl-choice bl-language-option" data-checked={language.id === item.id}>
                        <input className="bl-create-radio" type="radio" name={fieldId + '-language'} value={item.id}
                          checked={language.id === item.id} onChange={() => setLanguage(item)} />
                        {item.label}
                      </label>
                    ))}
                  </div>
                  <p className="bl-choice-detail" aria-live="polite">
                    {classic ? 'Design the page in ' : 'Edit the page in '}<code>{classic ? 'ui/main.ui' : 'index.html'}</code> and its logic in <code>{scriptFile}</code>.
                  </p>
                  {language.id === 'python' && (
                    <label className="bl-create-torch">
                      <input type="checkbox" checked={torch} onChange={(event) => setTorch(event.target.checked)} data-setting="python-torch" />
                      Include torch for machine learning
                    </label>
                  )}
                </fieldset>
                {supportsWeb && (
                <fieldset>
                  <legend className="bl-create-label">Backend &amp; database (optional)</legend>
                  <div className="bl-backend-options">
                    {PROJECT_BACKENDS.map((option) => (
                      <label key={option.key} className="bl-choice bl-backend-option" data-checked={backend === option.key}>
                        <input
                          className="bl-create-radio"
                          type="radio"
                          name={fieldId + '-backend'}
                          value={option.key}
                          checked={backend === option.key}
                          onChange={() => setBackend(option.key)}
                        />
                        <strong>{option.title}</strong>
                        <code>{option.path}</code>
                      </label>
                    ))}
                  </div>
                  <p className="bl-choice-detail" aria-live="polite">
                    {PROJECT_BACKENDS.find((b) => b.key === backend)?.description}
                  </p>
                </fieldset>
                )}
              </>
            )}

            <div>
              <label className="bl-create-label" htmlFor={fieldId + '-name'}>Name</label>
              <input id={fieldId + '-name'} className="bl-create-field" value={name ?? defaultName}
                onChange={(event) => setName(event.target.value)} placeholder={defaultName} onFocus={(event) => event.target.select()} />
            </div>
            {!game && <details className="bl-project-details">
              <summary>Description and theme</summary>
              <div>
                <div>
                  <label className="bl-create-label" htmlFor={fieldId + '-description'}>Description <span>(optional)</span></label>
                  <textarea id={fieldId + '-description'} className="bl-create-field" value={description ?? defaultDescription}
                    onChange={(event) => setDescription(event.target.value)} placeholder="What the app is for" />
                </div>
                <div>
                  <label className="bl-create-label" htmlFor={fieldId + '-theme'}>App theme</label>
                  <select id={fieldId + '-theme'} className="bl-create-field" value={theme}
                    onChange={(event) => setTheme(event.target.value as NewProjectConfig['theme'])}>
                    <option value="system">Match the device</option>
                    <option value="light">Light</option>
                    <option value="dark">Dark</option>
                  </select>
                </div>
              </div>
            </details>}
            {/* Optional editors load asynchronously, and the row is not drawn where none is
                installed (builder.css). After the setup fields, so that a late answer cannot
                move the choices out from under a tap. */}
            {starter && !isHostedEditor() && onDesigner && <details className="bl-project-details bl-older">
              <summary>Older formats: Flash and .NET</summary>
              <DesignerChoices name={name ?? undefined} start={onDesigner} />
            </details>}
            {!game && !isHostedEditor() && !import.meta.env.TAURI_ENV_PLATFORM && window.top === window &&
              <p className="bl-choice-detail">
                <a className="bl-link" href="?agent=1" target="_blank" rel="noopener noreferrer">Let an AI agent in your browser build one</a>
                {' '}in a tab of its own.
              </p>}
            {error && <p ref={errorMessage} tabIndex={-1} role="alert" className="bl-create-error">{error}</p>}
          </div>

          <footer className="bl-create-footer">
            <span role="status">{game ? (creating ? 'Preparing scene…' : 'Game Studio') : creating ? <>Loading <strong>{starter?.name}</strong>…</> : <>Opens in <strong>{classic ? 'Design' : starter && !runsBesideCode(window.innerWidth) ? 'Preview' : 'Code'}</strong></>}</span>
            <button ref={cancelButton} type="button" className="bl-btn" onClick={close}>Cancel</button>
            <button type="submit" className="bl-btn bl-btn-primary" disabled={creating}>{creating ? 'Creating…' : game ? 'Create game' : 'Create app'}</button>
          </footer>
        </form>
      </div>
    </div>
  );
}
