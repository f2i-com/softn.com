/**
 * Optional first-party editor frames, built locally from adjacent repositories.
 * They are isolated from the player runtime tree, SDK packages and site entry
 * chunks. A partial checkout can build SoftN without installing either IDE.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { npmCommand } from '../lib/npm.mjs';
import { repoRoot } from '../lib/paths.mjs';

const editors = {
  flash: {
    repo: 'zipp-flash',
    needs: [
      'scripts/build-softn-editor.mjs', 'ide/node_modules/vite/bin/vite.js',
      'web/pkg/zipp_flash_wasm_bg.wasm', 'web/pkg-decompiler/zipp_flash_decompiler_wasm_bg.wasm',
    ],
  },
  mqvb: {
    repo: 'mqvb.com',
    needs: [
      'src/integrations/softnEditor.ts', 'node_modules/vite/bin/vite.js', 'node_modules/typescript/bin/tsc',
      'src/contracts/runtime-profile.json', 'public/vendor/zipp-dotnet/v1/zipp-dotnet.js',
      'public/vendor/zipp-dotnet-compiler/v1/compiler-client.js',
    ],
  },
};

export function selectEditorPacks(env, root = repoRoot) {
  if (env.SOFTN_EXTENSIONS_PROFILE === 'core' || env.SOFTN_WITH_EXTENSIONS === '0' ||
      (env.SOFTN_WITH_EXTENSIONS !== '1' && env.SOFTN_EXTENSIONS_PROFILE !== 'extended')) return [];
  const requested = env.SOFTN_EDITOR_PACKS?.trim();
  if (requested === 'none') return [];
  const names = requested ? [...new Set(requested.split(',').map(name => name.trim()))] : Object.keys(editors);
  return names.filter(name => {
    if (!Object.hasOwn(editors, name)) throw new Error('SOFTN_EDITOR_PACKS must be none, flash, mqvb or flash,mqvb.');
    const { repo, needs } = editors[name];
    const missing = needs.find(file => !fs.existsSync(path.resolve(root, '..', repo, file)));
    if (missing && requested) throw new Error(`Requested ${name} editor is missing ../${repo}/${missing}.`);
    return !missing;
  });
}

/** outDir is the new directory mounted at /editors/, never an existing build. */
export function stageEditorAssets({ outDir, env = process.env }) {
  const names = selectEditorPacks(env);
  outDir = path.resolve(outDir);
  fs.mkdirSync(path.dirname(outDir), { recursive: true });
  fs.mkdirSync(outDir);
  for (const name of names) {
    const cwd = path.resolve(repoRoot, '..', editors[name].repo);
    const destination = path.join(outDir, name);
    const [bin, args, options] = name === 'flash'
      ? [process.execPath, ['scripts/build-softn-editor.mjs', destination], {}]
      : npmCommand(['run', 'build', '--', '--outDir', destination]);
    execFileSync(bin, args, { ...options, cwd, env, stdio: 'inherit' });
    if (!fs.existsSync(path.join(destination, 'index.html'))) throw new Error(`Missing ${name} editor entry point.`);
  }
  if (names.length) {
    fs.copyFileSync(path.join(repoRoot, 'packages/@softn/editor-shared/src/authoring/sdk.js'), path.join(outDir, 'sdk.js'));
  }
  const catalogue = { version: 1, editors: names };
  fs.writeFileSync(path.join(outDir, 'catalogue.json'), JSON.stringify(catalogue) + '\n');
  console.log(`[editors] ${names.join(', ') || 'No editor packs staged'}`);
  return catalogue;
}

const types = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.wasm': 'application/wasm', '.json': 'application/json', '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2', '.png': 'image/png', '.ttf': 'font/ttf',
};

// Vite must serve these built frames verbatim, without transforming the
// compiler worker's imports or answering a missing asset with the site HTML.
export function editorAssetsPlugin(directory = process.env.SOFTN_DEV_EDITORS_DIR) {
  return {
    name: 'softn-editor-packs',
    apply: 'serve',
    configureServer(server) {
      const files = new Map();
      function index(dir, route) {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
          if (entry.name.startsWith('.')) continue;
          const file = path.join(dir, entry.name);
          if (entry.isDirectory()) index(file, route + entry.name + '/');
          else if (entry.isFile()) files.set(route + entry.name, file);
        }
      }
      if (directory) index(directory, '/editors/');
      server.middlewares.use((req, res, next) => {
        const route = req.url?.split('?')[0] ?? '';
        if (!route.startsWith('/editors/')) return next();
        if (req.method !== 'GET' && req.method !== 'HEAD') { res.statusCode = 405; return res.end(); }
        let file;
        try {
          file = files.get(decodeURIComponent(route) + (route.endsWith('/') ? 'index.html' : ''));
        } catch {
          res.statusCode = 400;
          return res.end();
        }
        if (!file) { res.statusCode = 404; return res.end(); }
        res.setHeader('Content-Type', types[path.extname(file)] ?? 'application/octet-stream');
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
        res.setHeader('Cross-Origin-Embedder-Policy', 'credentialless');
        if (req.method === 'HEAD') return res.end();
        fs.createReadStream(file).on('error', next).pipe(res);
      });
    },
  };
}
