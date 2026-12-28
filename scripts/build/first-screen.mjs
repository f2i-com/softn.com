/**
 * What a section of the site shows before its script has arrived.
 *
 * Runtime, Agent, Builder and Game Studio are applications: their page was an empty one until a megabyte or more of
 * script had been downloaded and run, some seconds on a slow line. With this the built page has the section's own bar
 * in it, the way to every other section, drawn by the same component the application draws it with. It is there as
 * soon as the page and its stylesheet are, and the application takes its place with the same bar in the same place.
 *
 * Only what is the same for every visitor is drawn. What the application shows under the bar (a start page, or the
 * project somebody left open) is known to its script alone, so in its place is a line that says what is opening, and
 * that only once it has taken a second.
 *
 * The site build alone has it. An editor that FormLogic frames and the desktop apps have no bar.
 */
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sharedAssetsBase } from './shared-assets.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

/** Each section's first screen, as JSX in the component package's own terms. `wait` is the line that says what is opening. */
const SCREENS = {
  runtime: { wait: 'Opening Runtime…' },
  studio: { wait: 'Opening Agent…' },
  builder: { wait: 'Opening Builder…' },
  game: { wait: 'Opening Game Studio…' },
};

const SOURCE = `
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Mark, ProductBar, ProductMenu, resolveSiteUrls } from '@softn/brand';

const wait = (text) => h('p', { className: 'first-wait', role: 'status' }, text);
export function draw(section, text, env) {
  const { PRODUCT_URLS } = resolveSiteUrls({ dev: false, env });
  if (section !== 'game') return renderToStaticMarkup(
    h('div', { id: 'boot', className: 'first-screen' }, h(ProductBar, { current: section, urls: PRODUCT_URLS }), wait(text)));
  // Game Studio's page is its editor: the header with its logo, a panel on either side, and the line at the foot.
  const logo = h('span', { className: 'brand' }, h(Mark, { size: 30 }), h('strong', null, 'SoftN'), h('span', null, 'Game Studio'));
  return renderToStaticMarkup(h('main', { id: 'boot', 'aria-busy': true },
    h('header', null, h('div', { className: 'project-area' },
      h(ProductMenu, { className: 'sections', current: 'game', urls: PRODUCT_URLS, withHome: true, label: 'SoftN Game Studio menu' }, logo))),
    h('div', { className: 'panel tree' }),
    h('div', { className: 'stage' }, h('div', { className: 'canvas-frame first-screen' }, wait(text))),
    h('div', { className: 'panel inspector' }),
    h('footer')));
}
`;

let drawing;
/** The markup of a section's first screen, as a page has it before any script: `env` holds the VITE_*_URL addresses of the build. */
export async function firstScreen(section, env = process.env) {
  if (!Object.hasOwn(SCREENS, section)) throw new Error(`No first screen for "${section}"`);
  drawing ??= (async () => {
    const { build } = await import('esbuild');
    const { outputFiles } = await build({
      stdin: { contents: SOURCE, resolveDir: path.join(root, 'apps/softn-site'), loader: 'js' },
      bundle: true, write: false, platform: 'node', format: 'cjs', jsx: 'automatic', logLevel: 'silent',
      define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{}' },
    });
    const module = { exports: {} };
    new Function('module', 'exports', 'require', outputFiles[0].text)(module, module.exports, createRequire(import.meta.url));
    return module.exports.draw;
  })();
  return (await drawing)(section, SCREENS[section].wait, env);
}

/** The line is not for a page that opens at once: it comes after a second. The switch for the theme shows the dark theme's sign, so not in light. */
const STYLE = `
      .first-screen { height: 100%; display: flex; flex-direction: column; }
      .first-wait { margin: auto; color: var(--dim, #8b94a2); font-size: 14px; animation: first-wait 0.2s 1s both; }
      @keyframes first-wait { from { opacity: 0; } }
      html[data-theme='light'] #boot .softn-theme-toggle svg { visibility: hidden; }
      html[data-first-screen='none'] #boot { display: none; }
`;

/**
 * Runtime also plays an app in this page, full screen, and which one is in the address. Only its plain address is
 * its start page, so on any other there is no bar to begin with.
 */
const START_PAGE_ONLY = `if (location.search || location.hash || !/^\\/(?:web\\/?)?(?:index\\.html)?$/.test(location.pathname)) document.documentElement.setAttribute('data-first-screen', 'none');`;

/** Puts `markup` in the page's empty root. Throws where the page has none, or the root has something in it. */
export function fillRoot(html, markup, { startPageOnly = false } = {}) {
  const empty = /<div id="root"><\/div>/;
  if (!empty.test(html)) throw new Error('The page has no empty <div id="root"></div> for its first screen');
  return html
    // First in the head: a script that stands after a stylesheet waits for it.
    .replace(/<head(\s[^>]*)?>/i, (head) => (startPageOnly ? `${head}\n    <script>${START_PAGE_ONLY}</script>` : head))
    .replace('</head>', () => `  <style>${STYLE}    </style>\n  </head>`)
    .replace(empty, () => `<div id="root">${markup}</div>`);
}

/** Vite: the first screen of `section`, in the page the site build writes. */
export function firstScreenPlugin(section) {
  return {
    name: 'softn-first-screen',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      async handler(html) {
        // The page's inline scripts are named by hash in its policy, which is written after this (script-policy.mjs).
        if (!sharedAssetsBase()) return html;
        return fillRoot(html, await firstScreen(section), { startPageOnly: section === 'runtime' });
      },
    },
  };
}

/** The two faces that every page's first screen is set in: the headings' and the words'. */
const PRIMARY_FONT = /(?:bricolage-grotesque-latin-wght-normal|ibm-plex-sans-latin-400-normal)-[^/]+\.woff2$/;

/** Vite: asks for those faces with the page, and not once the stylesheet has been read and the first words drawn. */
export function preloadPrimaryFontsPlugin() {
  let base = '/';
  return {
    name: 'softn-preload-primary-fonts',
    apply: 'build',
    configResolved(config) {
      base = config.base || '/';
    },
    transformIndexHtml: {
      order: 'post',
      handler(_html, { bundle }) {
        const shared = sharedAssetsBase();
        return Object.values(bundle ?? {}).filter(({ fileName }) => PRIMARY_FONT.test(fileName)).map(({ fileName }) => ({
          tag: 'link',
          attrs: {
            rel: 'preload',
            href: shared && fileName.startsWith('assets/') ? shared + fileName.slice('assets/'.length) : base + fileName,
            as: 'font', type: 'font/woff2', crossorigin: '',
          },
          injectTo: 'head',
        }));
      },
    },
  };
}
