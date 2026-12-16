import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Play } from 'lucide-react';
import { hostedContainerOptions } from '@softn/runtime-shell/containerHost';
import type { GameProject, LogicSnapshot } from '@softn/game';
import { playFiles } from './bundle';
import { previewGraphics } from './previewGraphics';
import { PreviewId, previewStorage } from './projectState';
import { initialProfile } from './viewportGraphics';

export interface LogicPreview {
  breakpoints: string[];
  update: (data: LogicSnapshot) => void;
  send?: (command: string) => void;
}

interface PlayerProps {
  project: GameProject;
  debug?: LogicPreview;
  onRenderer?: (name: string) => void;
  temporary?: boolean;
  paused?: boolean;
  resume?: () => void;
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

export function Player({ project, debug, onRenderer, temporary, paused = false, resume }: PlayerProps) {
  const target = useRef<HTMLDivElement>(null);
  const previewId = useContext(PreviewId);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [phase,setPhase]=useState('Starting ZIPP…');
  const setActive = useRef<(active: boolean) => void>();
  const pausedRef = useRef(paused);
  useEffect(() => {
    // Keep the same worker and scene on resume. Changing the active state
    // during boot must also take effect when the container finishes mounting.
    pausedRef.current = paused;
    const update = () => setActive.current?.(!paused && !document.hidden);
    update();
    document.addEventListener('visibilitychange', update);
    // Keep keyboard and touch input out of the suspended worker.
    target.current?.toggleAttribute('inert', paused);
    if (!paused) target.current?.focus({ preventScroll: true });
    return () => document.removeEventListener('visibilitychange', update);
  }, [paused]);
  // Release Play's worker and GPU before the editing viewport requests a
  // fresh context in its own layout effect, including on a mid-boot Stop.
  useLayoutEffect(() => {
    setError('');
    setLoading(true);
    setPhase('Starting ZIPP…');
    const node = target.current!;
    const controller = new AbortController();
    const signal = controller.signal;
    let dispose: (() => void) | undefined;
    const fail = (error: unknown) => {
      if (signal.aborted) return;
      const text = String(error);
      const graphics = /WebGL 2 or WebGPU is unavailable|Error creating WebGL(?: ?2)? context|WebGL(?: ?2)? context (?:was )?lost|context loss and was blocked/i.test(text);
      setError(graphics ? text + '\nPlay requires WebGL 2 or WebGPU. Press Stop to return to the editor. Software 3D supports editing only.' : text);
    };
    async function start() {
      const { mountSoftNContainer } = await import('@softn/container/mount');
      if (signal.aborted) return;
      const handle = await mountSoftNContainer(node, {
        ...hostedContainerOptions(), source: playFiles(playPreview(project), debug?.breakpoints), isolation: 'worker',
        permissionMode: project.levels?.some(link=>link.url) ? 'prompt' : 'deny', frames: 'deny',
        ...(project.backend && !temporary ? previewStorage(previewId) : { persistStorage: false }),
        modelCacheScope: temporary || !previewId ? false : previewId,
        nestedApps: 'deny', downloads: 'deny', signal,
        onError: fail,
        onStatus(status){if(!signal.aborted && status.message)setPhase(status.message);},
        onConsole(level, text) {
          if (level === 'error') fail(text);
        },
      });
      if (signal.aborted) handle.dispose();
      else {
        let timer: number | undefined;
        const updateRenderer = () => {
          const api=handle.shadowRoot.getElementById('view')?.getAttribute('data-game-renderer');
          onRenderer?.(api==='webgpu'?'WebGPU':api==='webgl2'?'WebGL 2':'');
        };
        const observer = onRenderer && new MutationObserver(updateRenderer);
        dispose = () => { observer?.disconnect(); window.clearInterval(timer); if (debug) delete debug.send; handle.dispose(); };
        setActive.current = active => {
          // A key or touch released on the pause overlay never reaches the
          // canvas. Clear those inputs before the worker goes to sleep.
          if (!active) handle.shadowRoot.getElementById('view')?.dispatchEvent(new Event('softn:pause', { bubbles: true }));
          handle.setActive(active);
        };
        if (pausedRef.current || document.hidden) setActive.current(false);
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
                  Number.isFinite(data.dropped) && (data.pending === undefined || validTrace(data.pending)) &&
                  data.history.every(validTrace)) debug.update(data);
            } catch { /* Ignore incomplete or invalid snapshots. */ }
          }, 80);
        }
        observer?.observe(handle.shadowRoot,{subtree:true,childList:true,attributes:true,attributeFilter:['data-game-renderer']});
        updateRenderer();
        setLoading(false);
      }
    }
    start().catch(fail);
    return () => { controller.abort(); setActive.current = undefined; dispose?.(); };
  }, [project, debug, onRenderer, previewId, temporary]);

  return <div className="player">
    <div ref={target} className="game-host" tabIndex={-1} />
    {error ? <pre role="alert">{error}</pre> : loading && <span className="loading">{phase}</span>}
    {paused && !error && <div className="game-paused">
      <button className="play" onClick={resume}><Play fill="currentColor"/>Resume</button>
    </div>}
  </div>;
}
