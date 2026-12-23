import type { GameProject } from '@softn/game';

/** These games are made by programs, which weigh a hundredth of the models, textures and sounds
 * that they make. A program runs for a few seconds, so not on this thread. */
const makers = {
  'cargo-drop': () => import('../../../examples/game-studio/cargo-drop/tools/assets.mjs'),
  'dune-rally': () => import('../../../examples/game-studio/dune-rally/tools/assets.mjs'),
  'motor-works': () => import('../../../examples/game-studio/motor-works/tools/assets.mjs'),
  offshore: () => import('../../../examples/game-studio/offshore/tools/assets.mjs'),
  'parcel-express': () => import('../../../examples/game-studio/parcel-express/tools/assets.mjs'),
  skyport: () => import('../../../examples/game-studio/skyport/tools/assets.mjs'),
  'snowcap-sprint': () => import('../../../examples/game-studio/snowcap-sprint/tools/assets.mjs'),
  'tilt-garden': () => import('../../../examples/game-studio/tilt-garden/tools/assets.mjs'),
};
const authors = {
  'cargo-drop': () => Promise.all([import('../../../examples/game-studio/cargo-drop/tools/project.mjs'), import('../../../examples/game-studio/cargo-drop/Cargo-Drop.js?raw')]),
  'dune-rally': () => Promise.all([import('../../../examples/game-studio/dune-rally/tools/project.mjs'), import('../../../examples/game-studio/dune-rally/Dune-Rally.js?raw')]),
  'motor-works': () => Promise.all([import('../../../examples/game-studio/motor-works/tools/project.mjs'), import('../../../examples/game-studio/motor-works/Motor-Works.js?raw')]),
  offshore: () => Promise.all([import('../../../examples/game-studio/offshore/tools/project.mjs'), import('../../../examples/game-studio/offshore/Offshore.js?raw')]),
  'parcel-express': () => Promise.all([import('../../../examples/game-studio/parcel-express/tools/project.mjs'), import('../../../examples/game-studio/parcel-express/Parcel-Express.js?raw')]),
  skyport: () => Promise.all([import('../../../examples/game-studio/skyport/tools/project.mjs'), import('../../../examples/game-studio/skyport/Skyport.js?raw')]),
  'snowcap-sprint': () => Promise.all([import('../../../examples/game-studio/snowcap-sprint/tools/project.mjs'), import('../../../examples/game-studio/snowcap-sprint/Snowcap-Sprint.js?raw')]),
  'tilt-garden': () => Promise.all([import('../../../examples/game-studio/tilt-garden/tools/project.mjs'), import('../../../examples/game-studio/tilt-garden/Tilt-Garden.js?raw')]),
};
export type MadeGame = keyof typeof makers;
export const makeAssets = async (game: MadeGame): Promise<unknown> => (await makers[game]()).assets();

function assetsOf(game: MadeGame): Promise<unknown> {
  if (typeof Worker === 'undefined') return makeAssets(game);
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./madeGames.worker.ts', import.meta.url), { type: 'module' });
    const end = (then: () => void) => { worker.terminate(); then(); };
    worker.onmessage = ({ data }: MessageEvent<{ made?: unknown; error?: string }>) =>
      end(() => data.made ? resolve(data.made) : reject(new Error(data.error ?? 'The example could not be made.')));
    worker.onerror = e => end(() => reject(new Error(e.message || 'The example could not be made.')));
    worker.postMessage(game);
  });
}

export async function madeGame(game: MadeGame): Promise<GameProject> {
  const [made, [{ author }, { default: code }]] = await Promise.all([assetsOf(game), authors[game]()]);
  return (author as (made: unknown, code: string) => GameProject)(made, code);
}
