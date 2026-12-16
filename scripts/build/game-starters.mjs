import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { gameRuntimePlugin, gameSdk } from './game-runtime.mjs';
import { skyboundSource } from '../../examples/game-studio/skybound/tools/package.mjs';

const site = new URL('../../apps/softn-site/public/examples/', import.meta.url);
const catalog = new URL('../../examples/game-studio/starters.json', import.meta.url);

// Use the real editor export path. Only the built archives go to the site.
// Loading the landing page must never download a renderer or run a game.
export async function gameStarters() {
  const { createServer } = await import('vite');
  const starters = JSON.parse(await readFile(catalog, 'utf8'));
  const server = await createServer({
    root: fileURLToPath(new URL('../../apps/softn-game/', import.meta.url)),
    configFile: false, envDir: false, appType: 'custom',
    server: { middlewareMode: true, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true, include: [] },
    plugins: [gameRuntimePlugin()],
    resolve: { alias: { '@softn/game': gameSdk } },
  });
  try {
    const { examples } = await server.ssrLoadModule('/src/examples.ts');
    const { bundleGame } = await server.ssrLoadModule('/src/bundle.ts');
    const files = new Map();
    for (const { name, file, source } of starters) {
      const item = examples.find(example => example.name === name);
      if (!item) throw new Error('Missing Game Studio example ' + name);
      files.set(file + '.softn', bundleGame(await item.load()));
      if (source === 'Skybound-Source.zip') files.set(source, skyboundSource());
    }
    return files;
  } finally {
    await server.close();
  }
}

export function gameStartersPlugin() {
  return {
    name: 'softn-game-starters',
    apply: 'build',
    async generateBundle() {
      for (const [file, source] of await gameStarters()) {
        this.emitFile({ type: 'asset', fileName: 'examples/' + file, source });
      }
    },
  };
}

// In split-port dev, ?open=/examples/... resolves on the receiving app's
// origin. Serve the same local files there without permitting cross-origin URLs.
export function localExamplesPlugin() {
  let games;
  return {
    name: 'softn-local-examples',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const match = /^\/examples\/([a-zA-Z0-9_-]+\.softn|Skybound-Source\.zip)$/.exec(req.url?.split('?')[0] ?? '');
        if (!match || !['GET', 'HEAD'].includes(req.method)) return next();
        try {
          const file = match[1];
          let data;
          try {
            data = await readFile(new URL(file, site));
          } catch (err) {
            if (err.code !== 'ENOENT') throw err;
            const starters = JSON.parse(await readFile(catalog, 'utf8'));
            if (!starters.some(item => item.file + '.softn' === file || item.source === file)) return next();
            games ??= gameStarters().catch(error => { games = undefined; throw error; });
            data = (await games).get(file);
          }
          res.setHeader('Content-Type', file.endsWith('.zip') ? 'application/zip' : 'application/octet-stream');
          res.setHeader('Content-Length', data.byteLength);
          res.end(req.method === 'HEAD' ? undefined : data);
        } catch (error) { next(error); }
      });
    },
  };
}
