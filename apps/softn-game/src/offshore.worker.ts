import { assets } from '../../../examples/game-studio/offshore/tools/assets.mjs';

self.onmessage = () => {
  try {
    self.postMessage({ made: assets() });
  } catch (e) {
    self.postMessage({ error: e instanceof Error ? e.message : String(e) });
  }
};
