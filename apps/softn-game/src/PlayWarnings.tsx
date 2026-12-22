import { TriangleAlert } from 'lucide-react';
import type { GameProject } from '@softn/game';
import { Menu } from './Menu';
import type { PlayProblem } from './projectChecks';

/** What makes the game hard to play as it is, beside Play and never in its way. */
export function PlayWarnings({ problems, project, change, select, addPlayer }: {
  problems: PlayProblem[]; project: GameProject;
  change: (fields: Partial<GameProject>) => unknown;
  select: (ids: string[]) => void;
  addPlayer: () => void;
}) {
  if (!problems.length) return null;
  return <Menu className="play-warnings" title={problems.length === 1 ? '1 thing to check before playing' : problems.length + ' things to check before playing'}
    label={<TriangleAlert/>}>
    <h2>Before you play</h2>
    <ul>{problems.map(({ id, text, nodes, radius }) => <li key={id}>
      <p>{text}</p>
      <div>
        {radius && <button onClick={() => change({ radius })}>Make the area larger</button>}
        {id === 'gaps' && <button onClick={() => change({ physics: { ...project.physics, floor: null } })}>Use open space</button>}
        {id === 'player' && <button onClick={addPlayer}>Add a player</button>}
        {id === 'view' && project.camera && <button onClick={() => change({ camera: undefined })}>Reset the camera</button>}
        {nodes.length > 0 && <button onClick={() => select(nodes.map(n => n.id))}>Show {nodes.length === 1 ? nodes[0].name : 'them'}</button>}
      </div>
    </li>)}</ul>
  </Menu>;
}
