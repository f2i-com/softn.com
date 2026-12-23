import { makeAssets, type MadeGame } from './madeGames';

self.onmessage = async ({ data }: MessageEvent<MadeGame>) => {
  try {
    self.postMessage({ made: await makeAssets(data) });
  } catch (e) {
    self.postMessage({ error: e instanceof Error ? e.message : String(e) });
  }
};
