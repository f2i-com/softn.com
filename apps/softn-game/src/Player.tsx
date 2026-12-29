import { type MutableRefObject, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Code2, Play } from 'lucide-react';
import { hostedContainerOptions } from '@softn/runtime-shell/containerHost';
import type { GameProject, LogicSnapshot } from '@softn/game';
import { gameBuilder } from './gameBuilder';
import { playProblems } from './projectChecks';
import { previewGraphics } from './previewGraphics';
import { PlayConsole, type ConsoleTab } from './PlayConsole';
import type { ContainerDiagnostics } from '@softn/container';
import { AppLog } from '@softn/runtime-shell/appLog';
import { starterCode } from './projectFile';
import { PreviewId, previewStorage } from './projectState';
import { ScreenError, screensLine, screensScript } from '@softn/editor-shared/gameScreens';
import { projectWithScreens } from './screens';
import { locateError, type GuestError, type ScriptFault } from './scriptErrors';
import { initialProfile } from './viewportGraphics';
import { unsupported } from './unsupported';

export interface LogicPreview {
  breakpoints: string[];
  update: (data: LogicSnapshot) => void;
  send?: (command: string) => void;
}

/** What the game's page says of itself (guestPause.ts). `held` is a pause of the script's own.
 * Undefined before the game has begun and once it is over. */
export type GameState = 'playing' | 'held' | 'paused' | undefined;

interface PlayerProps {
  project: GameProject;
  debug?: LogicPreview;
  onRenderer?: (name: string) => void;
  temporary?: boolean;
  paused?: boolean;
  resume?: () => void;
  onState?: (state: GameState) => void;
  /** Set to what passes Escape on to the game. */
  escape?: MutableRefObject<(() => void) | undefined>;
  /** Leave Play for this line of the script. */
  openScript?: (line: number, text: string, file?: string) => void;
}

// Automatic resolution can only react after the first frames. Start mobile
// previews at the SDK's lower limit, before the worker allocates targets.
// Only rendering settings on this temporary copy change. The editor keeps
// the original document for saving, exporting and desktop play.
function playPreview(project: GameProject): GameProject {
  if (typeof matchMedia !== 'function' || initialProfile() !== 'mobile') return project;
  return {
    ...previewGraphics(project),
    playQuality: 'performance',
    renderScale: 0.5,
    lights: project.lights?.map(light => light.shadow ? { ...light, shadow: false } : light),
  };
}

export function Player({ project, debug, onRenderer, temporary, paused = false, resume, onState, escape, openScript }: PlayerProps) {
  const target = useRef<HTMLDivElement>(null);
  const previewId = useContext(PreviewId);
  const [failure, setFailure] = useState<ScriptFault>();
  const [log] = useState(() => new AppLog());
  const [pane, setPane] = useState<ConsoleTab>();
  const [frames, setFrames] = useState('');
  const [app, setApp] = useState<ContainerDiagnostics | null>(null);
  const measure = useRef<(on: boolean) => void>();
  const [loading, setLoading] = useState(true);
  const [phase,setPhase]=useState('Starting ZIPP…');
  const setActive = useRef<(active: boolean) => void>();
  // A game that is under way has a pause of its own. Anything else is put to sleep.
  const game = useRef<{ state: GameState; send(name: string): void }>();
  const [asleep, setAsleep] = useState(false);
  const asleepRef = useRef(asleep), asking = useRef(false);
  const tell = useRef(onState);
  tell.current = onState;
  useEffect(() => {
    if (!paused) {
      setAsleep(false);
      game.current?.send('resume');
      // The button pressed is the editor's, and has the focus: the keys are the game's again.
      const node = target.current;
      if (node && !node.contains(document.activeElement)) node.focus({ preventScroll: true });
      return;
    }
    if (game.current?.state === 'paused') return;
    if (game.current?.state !== 'playing') return setAsleep(true);
    game.current.send('pause');
    asking.current = true;
    // A script that is busy does not answer.
    const timer = setTimeout(() => { if (game.current?.state !== 'paused') setAsleep(true); }, 500);
    return () => { asking.current = false; clearTimeout(timer); };
  }, [paused]);
  useEffect(() => {
    // Keep the same worker and scene on resume. Changing the active state
    // during boot must also take effect when the container finishes mounting.
    asleepRef.current = asleep;
    const update = () => setActive.current?.(!asleep && !document.hidden);
    update();
    document.addEventListener('visibilitychange', update);
    // Keep keyboard and touch input out of the suspended worker.
    target.current?.toggleAttribute('inert', asleep);
    if (!asleep) target.current?.focus({ preventScroll: true });
    return () => document.removeEventListener('visibilitychange', update);
  }, [asleep]);
  // Release Play's worker and GPU before the editing viewport requests a
  // fresh context in its own layout effect, including on a mid-boot Stop.
  useLayoutEffect(() => {
    setFailure(undefined);
    setFrames('');
    setPane(undefined);
    setLoading(true);
    setPhase('Starting ZIPP…');
    const node = target.current!;
    const controller = new AbortController();
    const signal = controller.signal;
    let dispose: (() => void) | undefined;
    let root: ShadowRoot | undefined, drawn = false;
    const stop = (fault: ScriptFault) => {
      const { text } = fault;
      if (text.includes(unsupported)) return setFailure({ text: unsupported });
      const graphics = /WebGL 2 or WebGPU is unavailable|Error creating WebGL(?: ?2)? context|WebGL(?: ?2)? context (?:was )?lost|context loss and was blocked/i.test(text);
      setFailure(graphics ? { text: text + '\nPlay requires WebGL 2 or WebGPU. Press Stop to return to the editor. Software 3D supports editing only.' } : fault);
    };
    const fail = (error: unknown) => { if (!signal.aborted) stop(error instanceof ScreenError ? { text: error.message, file: error.file, line: error.line } : { text: String(error) }); };
    // An error before the first picture leaves nothing to look at. After it, keep
    // the last picture and tell the rest in the console.
    const report = (error: GuestError) => {
      const view = root?.getElementById('view'), id = view?.getAttribute('data-game-level') ?? 'home';
      drawn ||= !!view?.hasAttribute('data-game-drawn');
      const fault = locateError(error, project.code ?? starterCode, project.language ?? 'js', ready.files);
      // Screens are edited where they are written.
      if (fault.file === screensScript) Object.assign(fault, screensLine(ready.files!, fault.line));
      if (id !== 'home') {
        // Another level brought its own script.
        fault.text = (project.levels?.find(level => level.id === id)?.name ?? id) + ': ' + fault.text;
        fault.line = undefined;
      }
      log.add('error', fault);
      if (debug || !drawn) stop(fault);
      else setPane(current => current ?? 'console');
    };
    let told = '', ready = project;
    log.clear();
    if (!temporary && !debug) for (const { text } of playProblems(project)) log.add('warn', { text });
    async function start() {
      const [{ mountSoftNContainer }, { playFiles }] = await Promise.all([import('@softn/container/mount'), gameBuilder()]);
      ready = await projectWithScreens(playPreview(project));
      if (signal.aborted) return;
      const handle = await mountSoftNContainer(node, {
        ...hostedContainerOptions(), source: playFiles(ready, debug?.breakpoints, { authoring: true }), isolation: 'worker',
        permissionMode: project.levels?.some(link=>link.url) ? 'prompt' : 'deny', frames: 'deny',
        ...(project.backend && !temporary ? previewStorage(previewId) : { persistStorage: false }),
        modelCacheScope: temporary || !previewId ? false : previewId,
        nestedApps: 'deny', downloads: 'deny', signal,
        onError(error: GuestError) {
          if (signal.aborted) return;
          told = error.message.replace(/^.*?\[SoftN [\w-]+\] /s, '');
          report(error);
        },
        onStatus(status){if(!signal.aborted && status.message)setPhase(status.message);},
        onConsole(level, text) {
          // The container prints an error it has just reported.
          if (signal.aborted || level === 'error' && told && text.startsWith('[SoftN] ') && text.endsWith(told)) return;
          log.add(level, { text });
          if (debug && level === 'error') stop({ text });
        },
      });
      if (signal.aborted) handle.dispose();
      else {
        root = handle.shadowRoot;
        setApp(handle.diagnostics ?? null);
        let timer: number | undefined;
        const updateRenderer = () => {
          const api=handle.shadowRoot.getElementById('view')?.getAttribute('data-game-renderer');
          onRenderer?.(api==='webgpu'?'WebGPU':api==='webgl2'?'WebGL 2':'');
        };
        const observer = onRenderer && new MutationObserver(updateRenderer);
        // F3 in the game, or the tab below it, starts and ends the measuring. A linked
        // level brings a new page, so look the element up each time.
        let shown = '';
        const read = () => {
          const times = handle.shadowRoot.getElementById('frame-times'), text = times?.textContent ?? '';
          if (times) times.style.display = 'none';
          if (text === shown) return;
          if (!text !== !shown) setPane(current => text ? 'frames' : current === 'frames' ? undefined : current);
          setFrames(shown = text);
        };
        const reading = debug ? undefined : new MutationObserver(read);
        reading?.observe(handle.shadowRoot, { subtree: true, childList: true, characterData: true });
        if (reading) {
          read();
          measure.current = on => {
            if (on !== !!shown) handle.shadowRoot.getElementById('view')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'F3', bubbles: true, composed: true }));
          };
        }
        const page = { state: undefined as GameState, send(name: string) {
          handle.shadowRoot.getElementById('view')?.dispatchEvent(new Event('softn:game-' + name, { bubbles: true }));
        } };
        const look = () => {
          const state = handle.shadowRoot.getElementById('view')?.getAttribute('data-game-state') as GameState ?? undefined;
          if (state === page.state) return;
          page.state = state;
          if (state === 'paused') asking.current = false;
          // Asked to pause, it may first end a run or hand over to its script.
          if (!asleepRef.current && !asking.current) tell.current?.(state);
        };
        const states = new MutationObserver(look);
        states.observe(handle.shadowRoot, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-game-state'] });
        game.current = page;
        if (escape) escape.current = () => page.send('escape');
        look();
        dispose = () => { observer?.disconnect(); reading?.disconnect(); states.disconnect(); game.current = undefined; if (escape) escape.current = undefined; measure.current = undefined; window.clearInterval(timer); if (debug) delete debug.send; handle.dispose(); };
        setActive.current = active => {
          // A key or touch released on the pause overlay never reaches the
          // canvas. Clear those inputs before the worker goes to sleep.
          if (!active) handle.shadowRoot.getElementById('view')?.dispatchEvent(new Event('softn:pause', { bubbles: true }));
          handle.setActive(active);
        };
        if (asleepRef.current || document.hidden) setActive.current(false);
        if (debug) {
          const root = handle.shadowRoot;
          const ids = new Set(project.graph?.nodes.map(n => n.id));
          const validTrace = (value: unknown) => {
            if (!value || typeof value !== 'object') return false;
            const t = value as Record<string,unknown>;
            return typeof t.id === 'string' && ids.has(t.id) && Number.isFinite(t.time) &&
              (t.next === undefined || typeof t.next === 'string' && ids.has(t.next)) &&
              (t.branch === undefined || typeof t.branch === 'boolean') &&
              t.pins && typeof t.pins === 'object' && !Array.isArray(t.pins) &&
              Object.entries(t.pins).every(([key,v]) => key.length <= 32 &&
                (typeof v === 'boolean' || Number.isFinite(v) || typeof v === 'string' && v.length <= 512));
          };
          const validNumbers = (value: unknown) => value === undefined || !!value && typeof value === 'object' &&
            Object.entries(value).length <= 64 && Object.entries(value).every(([name,n]) => name.length <= 48 && Number.isFinite(n));
          debug.send = command => {
            root.getElementById('logic-' + command)?.click();
            node.focus({ preventScroll: true });
          };
          let last = '';
          timer = window.setInterval(() => {
            const text = root.getElementById('logic-state')?.textContent;
            if (!text || text === last || text.length > 65536) return;
            last = text;
            try {
              const data = JSON.parse(text);
              if (data && Array.isArray(data.history) && data.history.length <= 24 &&
                  typeof data.paused === 'boolean' && Number.isFinite(data.time) &&
                  Number.isFinite(data.speed) && Number.isFinite(data.score) && Number.isFinite(data.count) &&
                  Number.isFinite(data.dropped) && validNumbers(data.numbers) && (data.pending === undefined || validTrace(data.pending)) &&
                  data.history.every(validTrace)) debug.update(data);
            } catch { /* Ignore incomplete or invalid snapshots. */ }
          }, 80);
        }
        observer?.observe(handle.shadowRoot,{subtree:true,childList:true,attributes:true,attributeFilter:['data-game-renderer']});
        updateRenderer();
        setLoading(false);
      }
    }
    // The container has already reported what stopped the script.
    start().catch(error => { if (!told) fail(error); });
    return () => { controller.abort(); setApp(null); setActive.current = undefined; dispose?.(); };
  }, [project, debug, onRenderer, previewId, temporary, log, escape]);

  function choose(tab?: ConsoleTab) {
    setPane(tab);
    measure.current?.(tab === 'frames');
  }
  const { language = 'js' } = project;
  return <div className="player">
    <div className="play-view">
      <div ref={target} className="game-host" tabIndex={-1} />
      {failure ? <div role="alert" className="play-failure">{failure.text}
        {failure.line !== undefined && openScript && <button onClick={() => openScript(failure.line!, failure.text, failure.file)}>
          <Code2/>Open {failure.file ?? 'game.' + language} at line {failure.line}</button>}
      </div> : loading && <span className="loading">{phase}</span>}
      {asleep && !failure && <div className="game-paused">
        <button className="play" onClick={resume}><Play fill="currentColor"/>Resume</button>
      </div>}
    </div>
    {!debug && <PlayConsole log={log} tab={pane} choose={choose} frames={frames} file={'game.' + language} openLine={openScript} name={project.name} app={app}/>}
  </div>;
}
