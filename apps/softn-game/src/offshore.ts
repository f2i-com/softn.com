import type { Assets } from '../../../examples/game-studio/offshore/tools/assets.mjs';

/** The surfer, the coast, the sea's pictures and the sounds are all made by a program, which
 * weighs 60 KB instead of the 9 MB that it makes. It runs for a few seconds, so not on this thread. */
function makeAssets(): Promise<Assets> {
  if (typeof Worker === 'undefined') return import('../../../examples/game-studio/offshore/tools/assets.mjs').then(m => m.assets());
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./offshore.worker.ts', import.meta.url), { type: 'module' });
    const end = (then: () => void) => { worker.terminate(); then(); };
    worker.onmessage = ({ data }: MessageEvent<{ made?: Assets; error?: string }>) =>
      end(() => data.made ? resolve(data.made) : reject(new Error(data.error ?? 'The example could not be made.')));
    worker.onerror = e => end(() => reject(new Error(e.message || 'The example could not be made.')));
    worker.postMessage(null);
  });
}

export async function offshore() {
  const [made, { author }, { default: code }] = await Promise.all([
    makeAssets(),
    import('../../../examples/game-studio/offshore/tools/project.mjs'),
    import('../../../examples/game-studio/offshore/Offshore.js?raw'),
  ]);
  return author(made, code);
}
