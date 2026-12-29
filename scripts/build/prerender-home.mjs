/**
 * The front page, drawn into the site's built index.html.
 *
 * Without this the page is empty until its script has arrived and run: on a slow phone, some seconds of nothing and
 * then everything at once. With it the first screen, and all the words below it, are in the file the server sends.
 * React then takes over the markup that is there (main.tsx) rather than drawing it again.
 *
 * What is written stands where index.html says a few words for readers without scripts, between the two
 * `softn:ssr` comments, and that is where the API puts another page's text when it serves /apps, /publish, /runtimes
 * or an app's page from the same file. The inline scripts are not touched: the page's policy names each by its hash.
 *
 *   node scripts/build/prerender-home.mjs [site-dist] [--assets <folder>]
 *
 * for a site built on its own, with the environment it was built in. The site build calls prerenderHome().
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { sharedAssetsBase, sharedRenderBuiltUrl } from './shared-assets.mjs';

const site = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../apps/softn-site');
const SLOT = /<!--softn:ssr-->[\s\S]*?<!--\/softn:ssr-->/;

/** The front page's markup, from the same sources and settings as the site's build, so its files have the same names. */
async function renderHome() {
  const { build } = await import('vite');
  const { default: react } = await import('@vitejs/plugin-react');
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'softn-prerender-'));
  try {
    await build({
      root: site,
      configFile: false,
      logLevel: 'warn',
      plugins: [react()],
      experimental: { renderBuiltUrl: sharedRenderBuiltUrl },
      // One file with everything in it: it runs from a folder that has no node_modules beside it.
      ssr: { noExternal: true },
      build: { ssr: 'src/prerender.tsx', outDir: out, emptyOutDir: true, copyPublicDir: false, target: 'node20', minify: false },
    });
    const { renderHome: render, SHELF_URL } = await import(pathToFileURL(path.join(out, fs.readdirSync(out).find((name) => /^prerender\.m?js$/.test(name)))).href);
    return { markup: render(), shelf: SHELF_URL };
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
}

/**
 * The first thing the page asks the directory for: the shelf on the first screen. Asked for with the page itself, it
 * is there when the script is, and the shelf's first picture can start. The API leaves it out of its other pages.
 */
const preload = (shelf) => `<link rel="preload" data-softn-home as="fetch" crossorigin href="${shelf.replaceAll('&', '&amp;')}" />`;

/**
 * Puts `markup` into the page, and the address `shelf` to be asked for with it. Throws where the page, or the markup,
 * is not what React and the API will look for.
 */
export function fillHome(html, markup, shelf) {
  if (!SLOT.test(html)) throw new Error('index.html has no <!--softn:ssr--> for the front page to stand in');
  if (/<!--\/?softn:ssr-->/.test(markup)) throw new Error('The front page contains the comment that ends it');
  // `boot` says that no script has drawn the page yet, for the notice that takes its place if none can
  // (script-policy.mjs). App takes it off again.
  const marked = markup.replace(/<a class="skip-link"/, '<a id="boot" class="skip-link"');
  if (marked === markup) throw new Error('The front page has no skip link to mark');
  return html
    // Nothing but the markup: React counts a space here as something it did not draw.
    .replace(/(<div id="root">)\s*<!--softn:ssr-->[\s\S]*?<!--\/softn:ssr-->\s*(<\/div>)/, (_, open, close) => `${open}<!--softn:ssr-->${marked}<!--/softn:ssr-->${close}`)
    .replace(/\s*<link rel="preload" data-softn-home[^>]*>/, '')
    .replace('</head>', () => `  ${preload(shelf)}\n  </head>`)
    .replace(/<html(?: data-softn-prerendered)?\b/, '<html data-softn-prerendered');
}

/** Every file of the site's own that `markup` asks for. */
export function builtFiles(markup, base) {
  return [...new Set([...markup.matchAll(/\s(?:src|href|poster)="([^"]+)"/g)].map((match) => match[1]).filter((url) => url.startsWith(base)))];
}

/**
 * Draws the front page into `siteDist`/index.html. `assets` is the folder the built files are in, which is
 * `siteDist`/assets until the site build has moved them to the shared folder.
 */
export async function prerenderHome(siteDist, assets = path.join(siteDist, 'assets')) {
  const file = path.join(siteDist, 'index.html');
  const { markup, shelf } = await renderHome();
  const base = sharedAssetsBase() ?? '/assets/';
  const named = builtFiles(markup, base);
  const missing = named.filter((url) => !fs.existsSync(path.join(assets, url.slice(base.length))));
  if (named.length === 0 || missing.length > 0) throw new Error(`The front page asks for files the site was not built with: ${missing.join(', ') || 'none found'}`);
  const html = fillHome(fs.readFileSync(file, 'utf8'), markup, shelf);
  fs.writeFileSync(file, html);
  console.log(`The front page is in index.html: ${(markup.length / 1024).toFixed(0)} KB of markup, ${named.length} of the site's pictures named`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const at = args.indexOf('--assets');
  const assets = at < 0 ? undefined : path.resolve(args.splice(at, 2)[1]);
  await prerenderHome(args[0] ? path.resolve(args[0]) : path.join(site, 'dist'), assets);
}
