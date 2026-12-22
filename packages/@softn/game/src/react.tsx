import { useEffect, useRef, type CanvasHTMLAttributes } from 'react';
import { mountGame, type GameHooks } from './game';
import type { GameProject } from './project';

export interface GameCanvasProps extends CanvasHTMLAttributes<HTMLCanvasElement> {
  project: GameProject;
  hooks?: GameHooks;
}

export function GameCanvas({ project, hooks, ...props }: GameCanvasProps) {
  const ref = useRef<HTMLCanvasElement>(null);
  // Score and HUD updates can recreate the callbacks without restarting play.
  const latest = useRef(hooks);
  useEffect(() => { latest.current = hooks; }, [hooks]);
  useEffect(() => {
    const session = mountGame(ref.current!, project, {
      get session(){return latest.current?.session;},
      get loadWorldCell(){return latest.current?.loadWorldCell;},
      get physicsProgress(){ return latest.current?.physicsProgress; },
      get frameTiming(){ return latest.current?.frameTiming; },
      get motionEvent(){ return latest.current?.motionEvent; },
      get debugger(){ return latest.current?.debugger; },
      start: game => latest.current?.start?.(game),
      update: (game, delta) => latest.current?.update?.(game, delta),
      collect: (game, node) => latest.current?.collect?.(game, node),
      interact: (game, node) => latest.current?.interact?.(game,node),
      get interactions(){return latest.current?.interactions;},
      get use(){return latest.current?.use;},
      contact: (game, contact) => latest.current?.contact?.(game, contact),
      win: game => latest.current?.win?.(game),
      gamepad: (game, button) => latest.current?.gamepad?.(game, button),
      device: (game, device) => latest.current?.device?.(game, device),
    });
    void session.ready.catch(error=>console.error(error));
    return () => session.dispose();
  }, [project]);
  return <canvas {...props} ref={ref} />;
}
