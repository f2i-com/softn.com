import { useContext, useEffect, useRef, useState } from 'react';
import { hostedContainerOptions } from '@softn/runtime-shell/containerHost';
import type { GameProject, LogicSnapshot } from '@softn/game';
import { playFiles } from './bundle';
import { PreviewId, previewStorage } from './projectState';

export interface LogicPreview {
  breakpoints: string[];
  update: (data: LogicSnapshot) => void;
  send?: (command: string) => void;
}

export function Player({ project, debug, onRenderer }: { project: GameProject; debug?: LogicPreview; onRenderer?:(name:string)=>void }) {
  const target = useRef<HTMLDivElement>(null);
  const previewId = useContext(PreviewId);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [phase,setPhase]=useState('Starting ZIPP…');
  useEffect(() => {
    const node = target.current!;
    // Move focus off the Play button so SoftN forwards keys to this preview.
    node.focus();
    const controller = new AbortController();
    const signal = controller.signal;
    let dispose: (() => void) | undefined;
    const fail = (error: unknown) => {
      if (!signal.aborted) setError(String(error));
    };
    async function start() {
      const { mountSoftNContainer } = await import('@softn/container/mount');
      if (signal.aborted) return;
      const handle = await mountSoftNContainer(node, {
        ...hostedContainerOptions(), source: playFiles(project, debug?.breakpoints), isolation: 'worker',
        permissionMode: project.levels?.some(link=>link.url) ? 'prompt' : 'deny', frames: 'deny',
        ...(project.backend ? previewStorage(previewId) : { persistStorage: false }),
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
        const updateRenderer=()=>{
          const api=handle.shadowRoot.getElementById('view')?.getAttribute('data-game-renderer');
          onRenderer?.(api==='webgpu'?'WebGPU':api==='webgl2'?'WebGL 2':'');
        };
        const observer=onRenderer && new MutationObserver(updateRenderer);
        observer?.observe(handle.shadowRoot,{subtree:true,childList:true,attributes:true,attributeFilter:['data-game-renderer']});
        updateRenderer();
        dispose = () => { observer?.disconnect();window.clearInterval(timer); if (debug) delete debug.send; handle.dispose(); };
        setLoading(false);
      }
    }
    start().catch(fail);
    return () => { controller.abort(); dispose?.(); };
  }, [project, debug, onRenderer, previewId]);

  return <div className="player">
    <div ref={target} className="game-host" tabIndex={-1} />
    {error ? <pre role="alert">{error}</pre> : loading && <span className="loading">{phase}</span>}
  </div>;
}
