import { useState } from 'react';
import { Copy, Plus, Trash2 } from 'lucide-react';
import { Box3, Vector3 } from 'three';
import type { ColliderSettings, GameNode, Vec3 } from '@softn/game';
import { NumberField, Vector } from './Fields';

export const partColors = ['#65f4d9','#ffba73','#8fcaff','#ffa1c8','#d5adff','#ecdd62','#93ee85','#d0ebfb'];

export function initialCollider(node: GameNode): ColliderSettings {
  const size = new Vector3(1,1,1), offset = new Vector3();
  if (node.mesh) {
    const bounds = new Box3(), point = new Vector3();
    for (const vertex of node.mesh.vertices) bounds.expandByPoint(point.fromArray(vertex));
    bounds.getSize(size);
    bounds.getCenter(offset);
  } else if (node.model) {
    size.fromArray(node.model.size);
    if (node.model.center) offset.fromArray(node.model.center);
  }
  const scale = new Vector3(...node.scale);
  size.multiply(scale).clampScalar(.01, 10000);
  const origin = offset.multiply(scale).clampScalar(-10000, 10000).toArray();
  const shape = node.body?.shape ?? (node.kind === 'sphere' ? 'sphere' : 'box');
  if (shape === 'box') return { shape, offset: origin, size: size.toArray() };
  if (shape === 'sphere') return { shape, offset: origin, radius: Math.max(...size.toArray()) / 2 };
  const radius = Math.min(5000, node.body?.capsuleRadius ?? Math.min(...size.toArray()) / 2);
  return { shape, offset: origin, radius, height: Math.max(size.y, 2 * radius) };
}

export function ColliderFields({ parts, change }: {
  parts: ColliderSettings[];
  change: (parts: ColliderSettings[], group?: string) => void;
}) {
  const [selected, select] = useState(0);
  const index = Math.min(selected, parts.length - 1), part = parts[index];
  const edit = (next: ColliderSettings, group?: string) =>
    change(parts.map((c, i) => i === index ? next : c), group && 'part' + index + group);
  const append = (part: ColliderSettings) => {
    change([...parts, part]);
    select(parts.length);
  };
  function reshape(shape: ColliderSettings['shape']) {
    const size: Vec3 = part.shape === 'box' ? part.size :
      [2 * part.radius, part.shape === 'capsule' ? part.height : 2 * part.radius, 2 * part.radius];
    const pose = { offset: part.offset, rotation: part.rotation };
    const radius = Math.min(...size) / 2;
    if (shape === 'box') edit({ ...pose, shape, size });
    else if (shape === 'sphere') edit({ ...pose, shape, radius });
    else edit({ ...pose, shape, radius, height: Math.max(size[1], radius * 2) });
  }
  return <>
    <div className="actions">
      <button disabled={parts.length >= 8} onClick={() => append({ shape: 'box', size: [1,1,1] })}><Plus/>Add part</button>
      <button aria-label="Duplicate part" title="Duplicate part" disabled={parts.length >= 8}
        onClick={() => append({ ...part })}><Copy/></button>
      <button aria-label="Remove part" title="Remove part" disabled={parts.length === 1}
        onClick={() => change(parts.filter((_,i) => i !== index))}><Trash2/></button>
    </div>
    <div role="group" aria-label="Collider parts" style={{ display: 'flex', gap: 4 }}>
      {parts.map((_, i) => <button key={i} aria-label={'Part ' + (i + 1)} aria-pressed={i === index}
        style={{ flex: 1, padding: 0, height: 27, color: i === index ? '#16202c' : undefined,
          background: i === index ? partColors[i] : undefined, boxShadow: 'inset 0 -3px ' + partColors[i] }} onClick={() => select(i)}>{i + 1}</button>)}
    </div>
    <label className="field"><span>Part shape</span>
      <select value={part.shape} onChange={e => reshape(e.target.value as ColliderSettings['shape'])}>
        <option value="box">Box</option><option value="sphere">Sphere</option><option value="capsule">Capsule</option>
      </select>
    </label>
    {part.shape === 'box' ? <Vector title="Part size" value={part.size} min={.01}
      onChange={size => edit({ ...part, size }, 'size')}/> : <>
      <div className="field"><span>Radius</span>
        <NumberField label="Part radius" value={part.radius} min={.005} max={5000} step={.05}
          onChange={radius => edit(part.shape === 'sphere' ? { ...part, radius } :
            { ...part, radius, height: Math.max(2 * radius, part.height) }, 'radius')}/>
      </div>
      {part.shape === 'capsule' && <div className="field"><span>Height</span>
        <NumberField label="Part height" value={part.height} min={part.radius * 2}
          onChange={height => edit({ ...part, height }, 'height')}/>
      </div>}
    </>}
    <Vector title="Part offset" value={part.offset ?? [0,0,0]}
      onChange={offset => edit({ ...part, offset }, 'offset')}/>
    {part.shape !== 'sphere' && <Vector title="Part rotation (°)" value={part.rotation ?? [0,0,0]} step={1}
      onChange={rotation => edit({ ...part, rotation }, 'rotation')}/>}
    <p>Match each part to its outline. Offsets start at the object origin in local axes. Sizes stay in world units when the visual scales.</p>
  </>;
}
