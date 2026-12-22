#!/usr/bin/env node
// Draw the pictures of the asset library into src/assets and those of New scene into
// src/starters. Run it again after changing a built-in model or a starter:
// node scripts/draw-asset-pictures.mjs
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const app = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const { chromium } = createRequire(path.join(app, '../../e2e/package.json'))('playwright');
const server = await createServer({ root: app, logLevel: 'warn', server: { port: Number(process.env.VITE_PORT || 1463), strictPort: false } });
await server.listen();
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage();
  await page.goto(server.resolvedUrls.local[0]);
  const url = server.config.base + 'scripts/assetPictures.ts';
  const drawn = await page.evaluate(async source => {
    const { assetPictures, starterPictures } = await import(source);
    return { assets: await assetPictures(192, 152), starters: starterPictures(480, 300) };
  }, url);
  for (const [name, pictures] of Object.entries(drawn)) {
    const folder = path.join(app, 'src', name);
    fs.mkdirSync(folder, { recursive: true });
    let total = 0;
    for (const [kind, data] of Object.entries(pictures)) {
      const [type, body] = data.split(',');
      if (type !== 'data:image/webp;base64') throw new Error('This browser cannot write WebP.');
      const bytes = Buffer.from(body, 'base64');
      fs.writeFileSync(path.join(folder, kind + '.webp'), bytes);
      total += bytes.length;
    }
    console.log(name + ': ' + Object.keys(pictures).length + ' pictures, ' + total + ' bytes');
  }
} finally {
  await browser.close();
  await server.close();
}
