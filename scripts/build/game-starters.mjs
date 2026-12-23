import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { gameRuntimePlugin, gameSdk } from './game-runtime.mjs';
import { skyboundSource } from '../../examples/game-studio/skybound/tools/package.mjs';

const site = new URL('../../apps/softn-site/public/examples/', import.meta.url);
const catalog = new URL('../../examples/game-studio/starters.json', import.meta.url);

// The front page's games, and three smaller ones that it had: Runtime's shelf opens the first, and links to all are out there.
async function starterFiles() {
  return [...JSON.parse(await readFile(catalog, 'utf8')),
    ...['Maple Shrine', 'Amber Run', 'Manta School'].map(name => ({ name, file: name.replace(' ', '-') }))];
}

// Use the real editor export path. Only the built archives go to the site.
// Loading the landing page must never download a renderer or run a game.
/** The archives by name, or `only` the one that is asked for. */
export async function gameStarters(only) {
  const { createServer } = await import('vite');
  const starters = await starterFiles();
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
      if (!only || only === file + '.softn') files.set(file + '.softn', bundleGame(await item.load()));
      if (source === 'Skybound-Source.zip' && (!only || only === source)) files.set(source, skyboundSource());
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
  const games = new Map();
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
            const starters = await starterFiles();
            if (!starters.some(item => item.file + '.softn' === file || item.source === file)) return next();
            if (!games.has(file)) games.set(file, gameStarters(file).catch(error => { games.delete(file); throw error; }));
            data = (await games.get(file)).get(file);
          }
          res.setHeader('Content-Type', file.endsWith('.zip') ? 'application/zip' : 'application/octet-stream');
          res.setHeader('Content-Length', data.byteLength);
          res.end(req.method === 'HEAD' ? undefined : data);
        } catch (error) { next(error); }
      });
    },
  };
}
