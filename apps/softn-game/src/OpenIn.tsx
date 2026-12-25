import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowUpRight, ChevronDown, CloudUpload, Download, LayoutPanelLeft, MonitorPlay, Share2, Sparkles } from 'lucide-react';
import { HANDOFF_TTL_MS, handoffUrl, sameOriginTarget, stageBundleHandoff } from '@softn/bundle-format/handoff';
import { MAX_ZIP_INPUT_BYTES } from '@softn/bundle-format/zip';
import type { GameProject } from '@softn/game';
import { gameBuilder, prepareGameBuilder } from './gameBuilder';
import { Menu } from './Menu';
import { projectWithScreens } from './screens';
import { StudioDialog } from './StudioDialog';
import './openIn.css';

const standalone = import.meta.env.DEV && !import.meta.env.VITE_GAME_URL;
const publish = { id: 'publish', name: 'Publish to SoftN', site: 'SoftN', icon: CloudUpload,
  detail: 'Put the game in the app directory', base: standalone ? 'http://localhost:1421/' : '/' } as const;
const tools = [
  { id: 'studio', name: 'Continue in Agent', site: 'Agent', icon: Sparkles, detail: 'Edit the game with AI',
    base: import.meta.env.VITE_STUDIO_URL || (standalone ? 'http://localhost:1423/' : '/studio/') },
  { id: 'builder', name: 'Continue in Builder', site: 'Builder', icon: LayoutPanelLeft, detail: 'Edit the scene, project files and interface',
    base: import.meta.env.VITE_BUILDER_URL || (standalone ? 'http://localhost:1422/' : '/builder/') },
  { id: 'runtime', name: 'Play in Runtime', site: 'Runtime', icon: MonitorPlay, detail: 'Test the finished game',
    base: import.meta.env.VITE_WEB_URL || (standalone ? 'http://localhost:1420/' : '/web/') },
] as const;
type Tool = typeof publish | (typeof tools)[number];
type Transfer = { tool: Tool; source: GameProject; ready?: string; error?: string; picture?: string };

const next: Record<Tool['id'], string> = {
  publish: 'Check the name and category on the next page, then publish. Nothing is public before that.',
  studio: 'Edit a separate copy in a new tab. Changes there won’t overwrite this scene.',
  builder: 'Edit a separate copy in a new tab. Changes there won’t overwrite this scene.',
  runtime: 'Play a copy in a new tab. Your scene stays open here.',
};

export function OpenIn({ project, download, picture }: {
  project: GameProject; download: () => void;
  /** The scene as play opens on it, for the listing. Undefined without a 3D view. */
  picture: () => Promise<Uint8Array | undefined>;
}) {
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
  const shown = active?.picture;
  useEffect(() => shown ? () => URL.revokeObjectURL(shown) : undefined, [shown]);

  async function prepare(tool: Tool) {
    const request = { tool, source: project };
    setTransfer(request);
    try {
      if (!sameOriginTarget(tool.base)) {
        throw new Error('These tools are running on separate sites. Download the .softn file and open it in ' + tool.site + '.');
      }
      // Allow the dialog to paint before packing a large game.
      await new Promise<void>(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
      const { bundleGame } = await gameBuilder();
      // A listing without a picture is still a listing.
      const cover = tool.id === 'publish' ? await picture().catch(() => undefined) : undefined;
      if (pending.current !== request) return;
      const bytes = bundleGame(await projectWithScreens(project));
      if (bytes.length > MAX_ZIP_INPUT_BYTES) throw new Error('This game exceeds the bundle size limit. Reduce the size of its assets and try again.');
      const staged = await stageBundleHandoff(bytes, project.name, 'game', tool.id, Date.now(), { picture: cover });
      if (!staged) throw new Error('Browser storage is unavailable or full. Download the game and open the file in ' + tool.site + '.');
      const ready = handoffUrl(tool.base, tool.id, staged.id);
      setTransfer(current => current === request ? { ...request, ready,
        picture: cover && URL.createObjectURL(new Blob([new Uint8Array(cover)], { type: 'image/webp' })) } : current);
    } catch (e) {
      setTransfer(current => current === request ? { ...request, error: e instanceof Error ? e.message : String(e) } : current);
    }
  }

  const close = () => setTransfer(undefined);
  const item = (tool: Tool) => <button key={tool.id} onClick={() => void prepare(tool)}>
    <tool.icon/><span>{tool.name}<small>{tool.detail}</small></span><ArrowUpRight/>
  </button>;
  return <>
    <Menu className="open-in" title="Share" onOpen={prepareGameBuilder} label={<><Share2/><span>Share</span><ChevronDown/></>}>
      {item(publish)}
      <button onClick={download}><Download/><span>Download .softn<small>One file that plays in SoftN Runtime</small></span></button>
      <hr/>
      {tools.map(item)}
    </Menu>
    {active && <StudioDialog title={active.tool.name} cancel={close} className="transfer-dialog">
      <div className="transfer-content">
        <strong>{project.name}</strong>
        {active.error ? <>
          <p role="alert">{active.error}</p>
          <button className="export" onClick={() => { close(); download(); }}><Download/>Download .softn</button>
        </> : active.ready ? <>
          {active.picture && <img src={active.picture} width={1280} height={800} alt="Picture for the listing"/>}
          <p>{next[active.tool.id]}</p>
          <a className="play" ref={link} href={active.ready} target="_blank" rel="noopener noreferrer"
            onClick={() => window.setTimeout(close, 0)}>Open in new tab <ArrowUpRight size={17}/></a>
        </> : <p role="status">Preparing a local copy…</p>}
      </div>
    </StudioDialog>}
  </>;
}
