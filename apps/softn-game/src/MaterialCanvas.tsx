import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { Color } from 'three';
import { Aperture, ArrowRight, Box, Clock3, Combine, Focus, GripVertical, Image, LayoutGrid, Minus, Palette,
  Plus, SlidersHorizontal, Waves, type LucideIcon } from 'lucide-react';
import { arrangeMaterial, materialTypes, sampleMaterialRamp, setMaterialLink, type MaterialGraph, type MaterialLink,
  type MaterialNode, type MaterialType, type Vec3 } from '@softn/game';

type Point = { x: number; y: number };
type View = Point & { zoom: number };
interface Props {
  graph: MaterialGraph;
  selected: string;
  select: (id: string) => void;
  change: (graph: MaterialGraph) => void;
  frame: number;
  issue: (value: string) => void;
}

const width = 182;
const row = 27;
const accents = { source: 'var(--violet)', texture: 'var(--orange)', process: 'var(--blue)', color: 'var(--caution)', result: 'var(--accent)' };
const socket = { value: 'var(--muted)', vector: 'var(--violet)', color: 'var(--caution)', shader: 'var(--accent)' };
const icons: Record<MaterialType, [LucideIcon, keyof typeof accents]> = {
  Surface: [Aperture, 'result'], Color: [Palette, 'color'], Value: [SlidersHorizontal, 'source'],
  Time: [Clock3, 'source'], Coordinates: [Box, 'source'], Mapping: [Box, 'process'],
  Glass: [Aperture, 'result'], Glossy: [Aperture, 'result'], Toon: [Aperture, 'result'], Velvet: [Aperture, 'result'],
  Brick: [LayoutGrid, 'texture'], Geometry: [Box, 'source'], 'Vector rotate': [Combine, 'process'],
  Checker: [LayoutGrid, 'texture'], Wave: [Waves, 'texture'], Gradient: [Palette, 'texture'],
  Noise: [Waves, 'texture'], Image: [Image, 'texture'], 'Color ramp': [Palette, 'color'],
  Mix: [Combine, 'color'], Math: [SlidersHorizontal, 'process'], Reroute: [ArrowRight, 'process'],
  Separate: [Combine, 'process'], Combine: [Combine, 'process'],
  Principled: [Aperture, 'result'], Diffuse: [Aperture, 'result'], Emission: [Aperture, 'result'],
  Transparent: [Aperture, 'result'], 'Mix shader': [Combine, 'result'], 'Add shader': [Plus, 'result'],
  'Normal map': [Image, 'process'], Bump: [Waves, 'process'], 'Layer weight': [Aperture, 'source'],
  Fresnel: [Aperture, 'source'], Voronoi: [LayoutGrid, 'texture'], 'Vector math': [Combine, 'process'],
  'Map range': [SlidersHorizontal, 'process'], Clamp: [SlidersHorizontal, 'process'],
  'RGB to BW': [Palette, 'color'], Invert: [Palette, 'color'], Gamma: [Palette, 'color'],
  'Hue saturation': [Palette, 'color'], 'Bright contrast': [Palette, 'color'],
};
export const toHex = (value: Vec3) => '#' + new Color().fromArray(value).getHexString();
export const rampBackground = (n: MaterialNode) => {
  const stops = n.stops!;
  if (stops.length === 1) return toHex(stops[0].color);
  const samples = n.operation === 'Constant' ? stops.flatMap((s,i) =>
    i ? [{ ...stops[i-1], at: s.at }, s] : [s]) :
    Array.from({ length: 65 }, (_,i) => sampleMaterialRamp(n, i/64));
  return 'linear-gradient(to right, ' + samples.map(s => toHex(s.color) + ' ' + (s.at * 100) + '%').join(', ') + ')';
};
const count = (n: MaterialNode) => Object.keys(materialTypes[n.type].outputs).length;
const height = (n: MaterialNode) => 48 + (count(n) + Object.keys(materialTypes[n.type].inputs).length) * row + (n.stops ? 29 : 0);
const portY = (n: MaterialNode, key: string, input = false) =>
  n.y + 53 + row * (input ? count(n) + Object.keys(materialTypes[n.type].inputs).indexOf(key)
    : Object.keys(materialTypes[n.type].outputs).indexOf(key));
const path = (x: number, y: number, end: Point) => {
  const c = Math.min(175, Math.max(50, Math.abs(end.x - x) * .5));
  return `M${x},${y} C${x+c},${y} ${end.x-c},${end.y} ${end.x},${end.y}`;
};

export function MaterialCanvas({ graph, selected, change, select, frame, issue }: Props) {
  const board = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>({ x: 0, y: 0, zoom: 1 });
  const [wire, connect] = useState<MaterialLink>();
  const [tip, setTip] = useState<Point>();
  const [moving, setMoving] = useState<MaterialNode>();
  const drag = useRef<{ pointer: number; node?: MaterialNode; from: Point; start: View }>();
  const current = useRef(graph);
  current.current = graph;
  const nodes = graph.nodes.map(n => moving?.id === n.id ? moving : n);
  const lookup = new Map(nodes.map(n => [n.id, n]));
  function fit() {
    const el = board.current;
    if (!el) return;
    const all = current.current.nodes;
    const x = Math.min(...all.map(n => n.x)), y = Math.min(...all.map(n => n.y));
    const w = Math.max(...all.map(n => n.x + width)) - x;
    const h = Math.max(...all.map(n => n.y + height(n))) - y;
    const zoom = Math.max(.12, Math.min(1.15, (el.clientWidth - 84) / w, (el.clientHeight - 110) / h));
    setView({ x: (el.clientWidth - w * zoom) / 2 - x * zoom, y: (el.clientHeight - h * zoom) / 2 - y * zoom - 14, zoom });
  }
  useLayoutEffect(() => {
    fit();
    connect(undefined);
    const observer = new ResizeObserver(fit);
    observer.observe(board.current!);
    return () => observer.disconnect();
  }, [frame]);
  const zoomAt = (amount: number, x = board.current!.clientWidth / 2, y = board.current!.clientHeight / 2) => {
    setView(v => {
      const zoom = Math.max(.12, Math.min(2, v.zoom * amount));
      return { zoom, x: x - (x - v.x) * zoom / v.zoom, y: y - (y - v.y) * zoom / v.zoom };
    });
  };
  function start(e: PointerEvent, node?: MaterialNode) {
    if (e.button !== 0 && e.button !== 1) return;
    e.stopPropagation();
    if (node) select(node.id);
    connect(undefined);
    board.current!.setPointerCapture(e.pointerId);
    drag.current = { pointer: e.pointerId, from: { x: e.clientX, y: e.clientY }, start: view, node };
  }
  function move(e: PointerEvent) {
    const d = drag.current;
    if (d && d.pointer === e.pointerId) {
      const dx = e.clientX - d.from.x, dy = e.clientY - d.from.y;
      if (d.node) setMoving({ ...d.node, x: d.node.x + dx / d.start.zoom, y: d.node.y + dy / d.start.zoom });
      else setView({ ...d.start, x: d.start.x + dx, y: d.start.y + dy });
    } else if (wire) {
      const box = board.current!.getBoundingClientRect();
      setTip({ x: (e.clientX - box.left - view.x) / view.zoom, y: (e.clientY - box.top - view.y) / view.zoom });
    }
  }
  function finish(e: PointerEvent) {
    if (drag.current?.pointer !== e.pointerId) return;
    if (moving) change({ nodes });
    drag.current = undefined;
    setMoving(undefined);
  }
  function link(id: string, key: string, from?: MaterialLink) {
    try {
      change(setMaterialLink(graph, id, key, from));
      select(id);
    } catch (error) { issue((error as Error).message); }
    connect(undefined);
  }
  const live = wire && lookup.get(wire.node);
  return <div className="mat-area">
    <div ref={board} className="mat-board" aria-label="Material graph" style={{
      backgroundPosition: view.x + 'px ' + view.y + 'px', backgroundSize: 22 * view.zoom + 'px ' + 22 * view.zoom + 'px',
    }} onPointerDown={e => start(e)} onPointerMove={move} onPointerUp={finish}
      onPointerCancel={() => { drag.current = undefined; setMoving(undefined); connect(undefined); }}
      onWheel={e => {
        const box = e.currentTarget.getBoundingClientRect();
        zoomAt(e.deltaY > 0 ? .88 : 1.13, e.clientX - box.left, e.clientY - box.top);
      }}>
      <div className="mat-plane" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.zoom})` }}>
        <svg className="mat-wires">
          {nodes.flatMap(n => Object.entries(n.links).map(([key, src]) => {
            const from = lookup.get(src.node)!;
            const line = path(from.x + width, portY(from, src.port), { x: n.x, y: portY(n, key, true) });
            return <g key={n.id + '/' + key} onPointerDown={e => { e.stopPropagation(); link(n.id,key); }}>
              <title>Disconnect {from.type} from {n.type} · {key}</title>
              <path d={line} stroke={socket[materialTypes[from.type].outputs[src.port]]}/>
              <path d={line} className="mat-hit"/>
            </g>;
          }))}
          {live && tip && <path d={path(live.x + width, portY(live,wire.port), tip)} stroke="var(--accent)" strokeDasharray="6 5"/>}
        </svg>
        {nodes.map(n => {
          const [Icon,group] = icons[n.type];
          const spec = materialTypes[n.type];
          return <div className="mat-card" key={n.id} data-active={n.id === selected} data-type={n.type}
            onPointerDown={e => { e.stopPropagation(); select(n.id); }} style={{ left: n.x, top: n.y, width }}>
            <button className="mat-title" aria-label={'Select ' + n.type + ' node'} style={{ color: accents[group] }}
              onPointerDown={e => start(e,n)} onClick={() => select(n.id)}>
              <Icon/>{n.type === 'Surface' ? 'Material output' : n.type}<GripVertical/>
            </button>
            {Object.entries(spec.outputs).map(([key, type]) => {
              const active = live?.id === n.id && wire?.port === key;
              const from = { node: n.id, port: key };
              return <button key={key} className="mat-port mat-out" aria-label={n.type + ' output ' + key}
                title="Drag or select an output, then select an input" aria-pressed={active}
                onPointerDown={e => {
                  e.stopPropagation();
                  e.currentTarget.setPointerCapture(e.pointerId);
                  setTip(undefined);
                  connect(from);
                }}
                onPointerUp={e => {
                  const input = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>('[data-inlet]');
                  if (input && board.current?.contains(input)) link(input.dataset.node!, input.dataset.inlet!, from);
                }}
                onClick={e => { if (!e.detail) connect(active ? undefined : from); }}>
                {key}<i style={{ background: socket[type] }}/>
              </button>;
            })}
            {Object.entries(spec.inputs).map(([key, { type }]) => {
              const v = n.values[key] ?? spec.inputs[key].initial;
              const src = n.links[key];
              return <button key={key} className="mat-port mat-in" data-node={n.id} data-inlet={key}
                aria-label={n.type + ' input ' + key} title={live ? 'Connect ' + live.type : src ? 'Disconnect ' + key : 'Edit ' + key}
                onClick={() => {
                  if (live || src) link(n.id, key, live ? wire : undefined);
                  else select(n.id);
                }}>
                <i style={{ background: socket[type] }}/>{n.type === 'Glass' && key === 'Color' ? 'Absorption tint' : key}
                {src ? <small>{lookup.get(src.node)!.type}</small> :
                  type === 'color' ? <span style={{ background: toHex(v as Vec3) }}/> :
                  <small>{type === 'shader' ? (n.type === 'Surface' ? 'Built-in' : 'Empty') :
                    key === 'Normal' ? 'Surface' : typeof v === 'number' ? Number(v.toFixed(3)) :
                    key === 'Vector' && n.type !== 'Separate' ? (n.type === 'Image' ? 'UV' : 'Generated') : 'XYZ'}</small>}
              </button>;
            })}
            {n.stops && <div className="mat-gradient" style={{ background: rampBackground(n) }}/>}
          </div>;
        })}
      </div>
    </div>
    <div className="mat-camera">
      <button className="icon" title="Zoom out" onClick={() => zoomAt(.8)}><Minus/></button>
      <span>{Math.round(view.zoom * 100)}%</span>
      <button className="icon" title="Zoom in" onClick={() => zoomAt(1.25)}><Plus/></button>
      <button className="icon" title="Frame material" onClick={fit}><Focus/></button>
      <button title="Arrange nodes" onClick={() => { change(arrangeMaterial(graph)); requestAnimationFrame(fit); }}><LayoutGrid/>Arrange</button>
      {nodes.length > 4 && <select aria-label="Find material node" value="" onChange={e => {
        const target = lookup.get(e.target.value);
        const el = board.current;
        if (!target || !el) return;
        const zoom = Math.min(1.15, (el.clientWidth - 24) / width, (el.clientHeight - 96) / height(target));
        setView({ zoom, x: el.clientWidth / 2 - (target.x + width / 2) * zoom,
          y: el.clientHeight / 2 - (target.y + height(target) / 2) * zoom });
        select(target.id);
        connect(undefined);
      }}>
        <option value="" disabled>Find node…</option>
        {nodes.map((n,i) => <option key={n.id} value={n.id}>{i+1} · {n.type}{n.type === 'Image' ? ' ' + ((n.image ?? 0)+1) : ''}</option>)}
      </select>}
    </div>
    <div className="mat-tip">{live ? 'Choose an input to connect ' + live.type + ' · Click the canvas to cancel' :
      'Drag sockets to connect · Click a wire to disconnect · Scroll to zoom'}</div>
  </div>;
}
