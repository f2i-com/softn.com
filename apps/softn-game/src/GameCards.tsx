import { useEffect, useMemo, useRef, useState, type MutableRefObject, type PointerEvent, type ReactNode } from 'react';
import { Box, FileAudio, FileImage, Files } from 'lucide-react';
import { NodeIcon } from './library';
import type { GameNode, GameProject } from '@softn/game';
import { fileBlob, gameFiles, gameObjects, lookOf, sameLook, type OwnAsset, type OwnObject } from './gameAssets';
import { framePicture, tilePicture } from './flatEdit';
import { inTurn } from './portraits';
import type { Stage } from './Viewport';

const width = 256, height = 204;
/** What has been drawn of an object or a model file, for as long as something still has it. */
const drawn = new WeakMap<object, { look: readonly unknown[]; url: string }>();

/** Whether this has come into view. A long row draws only what somebody scrolls to. */
function useSeen() {
  const place = useRef<HTMLSpanElement>(null), [seen, see] = useState(typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    if (seen) return;
    const observer = new IntersectionObserver(entries => { if (entries.some(e => e.isIntersecting)) see(true); }, { rootMargin: '0px 300px' });
    observer.observe(place.current!);
    return () => observer.disconnect();
  }, [seen]);
  return { place, seen };
}

/** A picture that is drawn when its turn comes, and the sign of the thing until then. */
function Portrait({ of, look, draw, sign }: { of: object; look: readonly unknown[]; draw?: () => Promise<string | undefined>; sign: ReactNode }) {
  const { place, seen } = useSeen();
  const [url, setUrl] = useState(() => drawn.get(of)?.url);
  const shown = useRef(drawn.get(of)?.look), task = useRef(draw);
  task.current = draw;
  // Moving an object changes nothing here. A new colour or shape does.
  const last = useRef(look);
  if (!sameLook(last.current, look)) last.current = look;
  const wanted = last.current, able = !!draw;
  useEffect(() => {
    if (!seen || !able || sameLook(shown.current, wanted)) return;
    return inTurn(async () => {
      const next = await task.current!();
      if (next === undefined) return false;
      shown.current = wanted;
      drawn.set(of, { look: wanted, url: next });
      setUrl(next);
      return true;
    });
  // The object is another one after each edit. Only its look asks for a new picture.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seen, able, wanted]);
  return <span ref={place} aria-hidden="true">{url ? <img src={url} alt="" draggable={false}/> : sign}</span>;
}

function FilePicture({ name, project }: { name: string; project: GameProject }) {
  const { place, seen } = useSeen(), content = project.files![name], [url, setUrl] = useState('');
  useEffect(() => {
    if (!seen) return;
    const made = URL.createObjectURL(fileBlob(name, content));
    setUrl(made);
    return () => URL.revokeObjectURL(made);
  }, [seen, name, content]);
  return <span ref={place} aria-hidden="true">{url ? <img src={url} alt="" decoding="async" draggable={false}/> : <FileImage/>}</span>;
}

/** The parts of a 2D game are made of pictures already. */
function flatPicture({ sprite, tiles }: GameNode, sheets: GameProject['sprites']) {
  if (tiles) return tilePicture(tiles.key[Object.keys(tiles.key).find(char => tiles.rows.some(row => row.includes(char))) ?? ''] ?? Object.values(tiles.key)[0], sheets);
  const sheet = sprite && sheets?.[sprite.sheet];
  return sheet && framePicture(sheet, sprite.frame ?? sheet.clips?.[sprite.clip ?? '']?.frames[0] ?? 0);
}

async function modelPortrait(content: Uint8Array, stage: Stage) {
  const { readModel, modelParts, lieOnTopOfEachOther, sideBySide, densestOfFar } = await import('./ModelView');
  const { disposeModel } = await import('@softn/game');
  const { scene } = await readModel(content);
  try {
    let parts = modelParts(scene);
    if (lieOnTopOfEachOther(parts)) sideBySide(parts);
    else {
      const far = densestOfFar(parts);
      if (far >= 0) parts = [parts[far]];
    }
    scene.updateMatrixWorld(true);
    return await stage.portrait(parts.map(({ part }) => part), width, height);
  } finally { disposeModel(scene); }
}
/** Reading a larger file than this only to draw a card would hold up the editor. */
const largest = 24 * 1024 * 1024;
const most = 48;
const baseName = (name: string) => name.slice(name.lastIndexOf('/') + 1);

export interface GameCardsProps {
  project: GameProject;
  /** The mounted view that draws the pictures. Without one the cards have signs. */
  stage?: MutableRefObject<Stage | null>;
  /** Show a file of the game in the Script tab, or all of them. */
  openFile: (name?: string) => void;
  /** Take a card in hand or click it, as those of the ready-made models. */
  hold: (e: PointerEvent, asset: OwnAsset, picture?: string) => void;
  pick: (e: { nativeEvent: Event }, asset: OwnAsset) => void;
}

/** What the open game is made of: the things in its scene, and the files its scripts use. */
export function GameCards({ project, stage, openFile, hold, pick }: GameCardsProps) {
  const { nodes, prefabs, files, sprites } = project;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const objects = useMemo(() => gameObjects(project), [nodes, prefabs, files]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const own = useMemo(() => gameFiles(project), [files]);
  const object = ({ asset, name, count, nodes: parts, prefab }: OwnObject) => {
    const [node] = parts, flat = flatPicture(node, sprites), title = (count ? 'Add another ' : 'Add ') + name;
    // A prefab that stands nowhere has no model to draw.
    const placed = !prefab || !!node.prefab;
    return <button key={asset} title={title} aria-label={title + (count > 1 ? ', ' + count + ' in the scene' : '')} onPointerDown={e => hold(e, asset, e.currentTarget.querySelector('img')?.src)} onClick={e => pick(e, asset)}>
      {flat ? <span aria-hidden="true"><img className="pixels" src={flat} alt="" draggable={false}/></span> :
        <Portrait of={node} look={lookOf(parts)} sign={<NodeIcon kind={node.kind}/>}
          draw={stage && placed ? async () => stage.current?.portrait(parts.map(n => n.id), width, height) : undefined}/>}
      <b>{name}</b>{count > 1 && <small>{count}</small>}
    </button>;
  };
  const file = (name: string, picture: ReactNode) => <button key={name} className="file-card" title={'Open ' + name} aria-label={'Open ' + name} onClick={() => openFile(name)}>{picture}<b>{baseName(name)}</b></button>;
  const more = (names: string[]) => names.length > most && <button key="more" className="file-card" onClick={() => openFile()}>
    <span aria-hidden="true"><Files/></span><b>{names.length - most} more</b></button>;
  const groups: [string, ReactNode[]][] = [
    ['Objects', objects.map(object)],
    ['Models', [...own.models.slice(0, most).map(name => {
      const content = files![name];
      return file(name, typeof content === 'string' ? <span aria-hidden="true"><Box/></span> :
        <Portrait of={content} look={[content]} sign={<Box/>} draw={stage && content.length < largest ? async () => stage.current ? modelPortrait(content, stage.current) : undefined : undefined}/>);
    }), more(own.models)]],
    ['Pictures', [...own.pictures.slice(0, most).map(name => file(name, <FilePicture name={name} project={project}/>)), more(own.pictures)]],
    ['Sounds', [...own.sounds.slice(0, most).map(name => file(name, <span aria-hidden="true"><FileAudio/></span>)), more(own.sounds)]],
  ];
  const filled = groups.filter(([, cards]) => cards.some(Boolean));
  if (!filled.length) return <p className="no-assets">Nothing is in this game yet. Add something ready-made, or import a 3D model of your own.</p>;
  return <>{filled.map(([title, cards]) => <div key={title} className="card-group" role="group" aria-label={title}>
    {filled.length > 1 && <h3>{title}</h3>}{cards}</div>)}</>;
}
