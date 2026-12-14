import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createGrove, type GameHooks } from '@softn/game';
import { GameCanvas } from '@softn/game/react';

function Shrine() {
  const [project] = useState(createGrove);
  const [coins, setCoins] = useState(0);
  const count = project.nodes.filter(n => n.role === 'pickup').length;
  const hooks: GameHooks = {
    start: () => setCoins(0),
    collect: game => setCoins(game.score),
    win: game => game.jump(),
  };

  return <>
    <GameCanvas project={project} hooks={hooks} aria-label="Maple Shrine" />
    <output>Coins {coins} / {count}</output>
    <p>{coins === count ? 'All collected! Press R to restart.' : 'WASD or arrows to move · Space to jump · R to restart'}</p>
  </>;
}

createRoot(document.getElementById('root')!).render(<Shrine/>);
