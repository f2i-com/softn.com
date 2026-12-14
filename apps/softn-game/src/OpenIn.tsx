import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowUpRight, Download, ExternalLink, LayoutPanelLeft, MonitorPlay, Sparkles } from 'lucide-react';
import { HANDOFF_TTL_MS, handoffUrl, sameOriginTarget, stageBundleHandoff } from '@softn/bundle-format/handoff';
import { MAX_ZIP_INPUT_BYTES } from '@softn/bundle-format/zip';
import type { GameProject } from '@softn/game';
import { bundleGame } from './bundle';
import { Menu } from './Menu';
import { StudioDialog } from './StudioDialog';
import './openIn.css';

const standalone = import.meta.env.DEV && !import.meta.env.VITE_GAME_URL;
const tools = [
  { id: 'studio', name: 'Agent', icon: Sparkles, detail: 'Edit the game with AI',
    base: import.meta.env.VITE_STUDIO_URL || (standalone ? 'http://localhost:1423/' : '/studio/') },
  { id: 'builder', name: 'Builder', icon: LayoutPanelLeft, detail: 'Edit the scene, project files and interface',
    base: import.meta.env.VITE_BUILDER_URL || (standalone ? 'http://localhost:1422/' : '/builder/') },
  { id: 'runtime', name: 'Universal player', icon: MonitorPlay, detail: 'Test the playable bundle',
    base: import.meta.env.VITE_WEB_URL || (standalone ? 'http://localhost:1420/' : '/web/') },
] as const;
type Tool = (typeof tools)[number];
type Transfer = { tool: Tool; source: GameProject; ready?: string; error?: string };

export function OpenIn({ project, exportGame }: { project: GameProject; exportGame: () => void }) {
  const [transfer, setTransfer] = useState<Transfer>();
  const link = useRef<HTMLAnchorElement>(null);
  const pending = useRef<Transfer>();
  // Never offer a link to an older scene, even if its build finished late.
  const active = transfer?.source === project ? transfer : undefined;
  useLayoutEffect(() => {
    pending.current = active;
    return () => { pending.current = undefined; };
  }, [active]);
  useEffect(() => {
    if (!active?.ready) return;
    link.current?.focus();
    const timer = window.setTimeout(() => setTransfer(undefined), HANDOFF_TTL_MS);
    return () => window.clearTimeout(timer);
  }, [active]);

  async function prepare(tool: Tool) {
    const request = { tool, source: project };
    setTransfer(request);
    try {
      if (!sameOriginTarget(tool.base)) {
        throw new Error('These tools are running on separate sites. Export a .softn file and open it in ' + tool.name + '.');
      }
      // Allow the dialog to paint before packing a large game.
      await new Promise<void>(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
      if (pending.current !== request) return;
      const bytes = bundleGame(project);
      if (bytes.length > MAX_ZIP_INPUT_BYTES) throw new Error('This game exceeds the bundle size limit. Reduce the size of its assets and try again.');
      const staged = await stageBundleHandoff(bytes, project.name, 'game', tool.id);
      if (!staged) throw new Error('Browser storage is unavailable or full. Export the game and open the file in ' + tool.name + '.');
      const ready = handoffUrl(tool.base, tool.id, staged.id);
      setTransfer(current => current === request ? { ...request, ready } : current);
    } catch (e) {
      setTransfer(current => current === request ? { ...request, error: e instanceof Error ? e.message : String(e) } : current);
    }
  }

  const close = () => setTransfer(undefined);
  return <>
    <Menu className="open-in" title="Open in another SoftN app" label={<><ExternalLink/><span>Open in</span></>}>
      {tools.map(tool => <button key={tool.id} onClick={() => void prepare(tool)}>
        <tool.icon/><span>{tool.name}<small>{tool.detail}</small></span><ArrowUpRight/>
      </button>)}
    </Menu>
    {active && <StudioDialog title={'Open in ' + active.tool.name} cancel={close} className="transfer-dialog">
      <div className="transfer-content">
        <strong>{project.name}</strong>
        {active.error ? <>
          <p role="alert">{active.error}</p>
          <button className="export" onClick={() => { close(); exportGame(); }}><Download/>Export .softn</button>
        </> : active.ready ? <>
          <p>{active.tool.id === 'runtime' ? 'Play a copy in a new tab. Your scene stays open here.' :
            'Edit a separate copy in a new tab. Changes there won’t overwrite this scene.'}</p>
          <a className="play" ref={link} href={active.ready} target="_blank" rel="noopener noreferrer"
            onClick={() => window.setTimeout(close, 0)}>Open in new tab <ArrowUpRight size={17}/></a>
        </> : <p role="status">Preparing a local copy…</p>}
      </div>
    </StudioDialog>}
  </>;
}
