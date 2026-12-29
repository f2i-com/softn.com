import { useId, useLayoutEffect, useRef, useState } from 'react';
import type { GameNode, GameProject } from '@softn/game';
import './sceneMap.css';

interface Props {
  project: GameProject;
  selected?: GameNode;
  onSelect(id?: string): void;
}

/** A plan of the editable object's origin in project units. No context,
 * secondary scene, script execution or second copy of the project is needed. */
export function SceneMap({ project, selected, onSelect }: Props) {
  const grid = useId();
  const host = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 320, height: 320 });
  useLayoutEffect(() => {
    const target = host.current!;
    const measure = () => setSize({ width: target.clientWidth, height: target.clientHeight });
    measure();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : undefined;
    observer?.observe(target);
    window.addEventListener('resize', measure);
    return () => { observer?.disconnect(); window.removeEventListener('resize', measure); };
  }, []);

  const nodes = project.nodes.filter(n => !n.hidden);
  // A 2D game is laid out on X and Y, with up on top. Every other scene is seen from above.
  const flat = !!project.flat, along = (n: GameNode) => flat ? -n.position[1] : n.position[2];
  const xs = nodes.map(n => n.position[0]), zs = nodes.map(along);
  const left = Math.min(...xs, 0), right = Math.max(...xs, 0);
  const near = Math.max(...zs, 0), far = Math.min(...zs, 0);
  const {width, height} = size;
  const scale = Math.max(.001, Math.min((width - 48) / Math.max(right - left, 2), (height - 46) / Math.max(near - far, 2)));
  const x = (value: number) => width / 2 + (value - (left + right) / 2) * scale;
  const z = (value: number) => height / 2 + (value - (near + far) / 2) * scale;
  const spacing = scale * Math.pow(2, Math.ceil(Math.log2(26 / scale)));
  // Put interactive entities on top of scenery. The native list disambiguates
  // coincident origins and works with a keyboard and a screen reader.
  const priority = (n: GameNode) => n.id === selected?.id ? 3 : n.role === 'player' ? 2 : n.interaction || n.role === 'pickup' ? 1 : 0;
  nodes.sort((a,b) => priority(a) - priority(b));
  return <section className="scene-map" aria-label="2D scene map">
    <div className="scene-map-plan" ref={host}>
      <svg width="100%" height="100%" aria-label={flat ? 'Object positions on X and Y' : 'Object positions on X and Z'} role="img">
        <defs>
          <pattern id={grid} x={x(0)} y={z(0)} width={spacing} height={spacing} patternUnits="userSpaceOnUse">
            <path d={`M ${spacing} 0 H 0 V ${spacing}`} fill="none" stroke="var(--edge)"/>
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill={`url(#${grid})`}/>
        <path d={`M0 ${z(0)} H${width} M${x(0)} 0 V${height}`} stroke="var(--faint)" strokeDasharray="5 5"/>
        <g fill="var(--soft)" fontSize="11"><text x={width-21} y={z(0)-7}>+X</text><text x={x(0)+7} y="15">{flat ? '+Y' : '−Z'}</text></g>
        {nodes.map(n => {
          const current = selected?.id === n.id;
          return <g key={n.id} transform={`translate(${x(n.position[0])} ${z(along(n))})`}
            onClick={() => onSelect(n.id)} className="map-marker">
            <title>{n.name}</title>
            <circle r="15" fill="transparent" />
            {current && <circle r="13" stroke="var(--accent)" strokeWidth="2" fill="var(--tint)"/>}
            {n.role === 'player' && !flat
              ? <path d="M0 10 L-7 -6 L0 -3 L7 -6 Z" transform={`rotate(${-n.rotation[1]})`} stroke="white" fill={n.color}/>
              : <circle r={n.interaction ? 7 : 5} stroke={n.interaction ? 'var(--caution)' : 'var(--soft)'} fill={n.color}/>}
          </g>;
        })}
      </svg>
    </div>
    <div className="scene-map-choice">
      <label>2D map
        <select aria-label="Select object on map" value={selected?.id ?? ''} onChange={e => onSelect(e.target.value || undefined)}>
          <option value="">Select an object</option>
          {project.nodes.map(n => <option key={n.id} value={n.id}>{n.name + (n.hidden ? ' (hidden)' : '')}</option>)}
        </select>
      </label>
      <span>{selected ? selected.position.map((v,i) => 'XYZ'[i] + ' ' + +v.toFixed(2)).join(' · ') : 'Tap an object to select it'}</span>
    </div>
  </section>;
}
