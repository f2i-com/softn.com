// Run npm run demo:game from the repository root.
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { strToU8, zipSync } from 'fflate';

const dir = new URL('./', import.meta.url);
const result = await build({
  entryPoints: [fileURLToPath(new URL('App.tsx', dir))],
  bundle: true,
  write: false,
  minify: true,
  format: 'esm',
  target: 'es2020',
  // Resolve the built SDK just like an installed package, without local path aliases.
  tsconfigRaw: { compilerOptions: { jsx: 'react-jsx' } },
  external: ['three'],
  define: { __SOFTN_GAME_GUEST__: 'true' },
});

const files = {
  'studio-render.json': strToU8(JSON.stringify({api:'auto',post:false})),
  'manifest.json': strToU8(JSON.stringify({
    engine: 2, name: 'Maple Shrine React', version: '1.0.0', main: 'index.html', theme: 'dark',
  })),
  'index.html': strToU8(`<!doctype html><html lang="en">
    <head><meta charset="utf-8"><title>Maple Shrine React</title>
    <style>
      html,body,#root,canvas{display:block;margin:0;width:100%;height:100%;overflow:hidden}
      body{background:#252a35;color:white;font:14px system-ui,sans-serif}
      output,p{position:absolute;padding:10px 16px;background:#111720de;border-radius:8px}
      output{top:16px;left:16px;color:#ffca61;font-weight:bold}
      p{bottom:8px;left:50%;transform:translateX(-50%);text-align:center}
    </style></head>
    <body><div id="root"></div><script type="module" src="./app.js"></script></body>
  </html>`),
  'app.js': result.outputFiles[0].contents,
};
const path = new URL('dist/Maple-Shrine-React.softn', dir);
await mkdir(new URL('dist/', dir), { recursive: true });
await writeFile(path, zipSync(files, { level: 6 }));
console.log(fileURLToPath(path));
