import { SquareDashed } from 'lucide-react';
import type { GameProject } from '@softn/game';
import { starters } from './starters';
import { StudioDialog } from './StudioDialog';
import './newScene.css';

const pictures = import.meta.glob<string>('./starters/*.webp', { eager: true, query: '?url&no-inline', import: 'default' });

/** What a new project starts from. Undo brings the open one back. */
export function NewScene({ open, cancel }: { open: (project: GameProject) => void; cancel: () => void }) {
  return <StudioDialog title="New scene" className="new-scene" cancel={cancel}>
    <div className="starter-kinds">{([['3D', false], ['2D', true]] as const).map(([title, flat]) => <section key={title} aria-label={title + ' scenes'}>
    <h3>{title}</h3>
    <div className="starters">
      {starters.filter(s => !!s.flat === flat).map(starter => {
        const picture = pictures['./starters/' + starter.id + '.webp'];
        return <div key={starter.id} className="sample-card">
          <button className="sample-open" aria-label={starter.name} onClick={() => open(starter.create())}>
            {picture ? <img src={picture} width="480" height="300" alt=""/> : <i><SquareDashed/></i>}
            <strong>{starter.name}</strong>
            <span>{starter.description}</span>
          </button>
        </div>;
      })}
    </div></section>)}</div>
    <div className="example-note"><span>Your open project is replaced. Undo brings it back.</span></div>
  </StudioDialog>;
}
