import { Brush, ChevronDown, Mountain, X } from 'lucide-react';
import { createTerrain, type GameNode, type TerrainBrush } from '@softn/game';
import { Slider } from './Fields';

interface Props {
  node: GameNode;
  brush: TerrainBrush | null;
  setBrush: (brush: TerrainBrush | null) => void;
  patch: (changes: Partial<GameNode>) => void;
}

export function TerrainFields({ node, brush, setBrush, patch }: Props) {
  const data = node.terrain!;
  const cell = data.size / data.resolution;
  return <details open>
    <summary><Mountain/>Terrain<ChevronDown size={14}/></summary>
    <div className="fields">
      <div className="actions">
        {brush ? <button onClick={() => setBrush(null)}>Done sculpting<X size={14}/></button> :
          <button disabled={node.hidden} onClick={() => setBrush({ mode: 'raise', radius: cell * 3, strength: .45 })}>
            <Brush/>Sculpt terrain
          </button>}
      </div>
      {brush && <>
        <label className="field">
          <span>Brush</span>
          <select value={brush.mode} onChange={e => setBrush({ ...brush, mode: e.target.value as TerrainBrush['mode'] })}>
            <option value="raise">Raise</option>
            <option value="lower">Lower</option>
            <option value="smooth">Smooth</option>
            <option value="flatten">Flatten</option>
          </select>
        </label>
        <Slider label="Radius" value={brush.radius} min={cell} max={Math.max(cell * 3, data.size / 2)}
          step={cell / 10} change={radius => setBrush({ ...brush, radius })}/>
        <Slider label="Strength" value={brush.strength} min={.01} change={strength => setBrush({ ...brush, strength })}/>
        <p>{brush.mode === 'flatten' ? 'Drag from a point to match its height.' : 'Drag on the terrain to sculpt.'} Alt-drag to orbit.</p>
      </>}
      <div className="actions">
        <button title="Replace all heights with rolling hills"
          onClick={() => patch({ terrain: createTerrain(data.size, data.resolution) })}>Rolling hills</button>
        <button title="Set all heights to zero"
          onClick={() => patch({ terrain: { ...data, heights: data.heights.map(() => 0) } })}>Flat ground</button>
      </div>
    </div>
  </details>;
}
