/**
 * What a page of the site needs beside the site's own script, asked for with the page.
 *
 * Every address of the site is answered with the same index.html, whose script then looks at the address, fetches the
 * page it stands for (an app's page, Publish, Runtimes: each a file of its own) and only then asks the directory what
 * to put in it. On a slow line that is two journeys one after the other with nothing to see. The address is known from
 * the start, so a few lines in the page's head ask for both at once.
 *
 * It is a script and not a set of tags because the file is the same for every address, and because a host without the
 * API serves it as it is. The page's policy names it by its hash, like the others in the head (script-policy.mjs).
 */
import path from 'node:path';
import { sharedAssetsBase } from './shared-assets.mjs';

/** The pages that are files of their own (React.lazy in apps/softn-site/src/App.tsx), by the first part of their address. */
export const PAGES = { app: 'AppPage', publish: 'PublishPage', runtimes: 'RuntimesPage' };

/** The first thing the Apps page asks the directory for, when its address asks for nothing in particular. */
export const DIRECTORY_FIRST = '/api/apps?sort=trending&perPage=24';

/** The files of each page that the site's entry does not bring with it, as `{ page: [name, …] }`. */
export function pageFiles(bundle, pages = PAGES) {
  const chunks = Object.values(bundle).filter((file) => file.type === 'chunk');
  const byName = new Map(chunks.map((chunk) => [chunk.fileName, chunk]));
  const reach = (from, seen = new Set()) => {
    const chunk = byName.get(from);
    if (!chunk || seen.has(from)) return seen;
    seen.add(from);
    for (const next of chunk.imports) reach(next, seen);
    return seen;
  };
  const entry = new Set();
  for (const chunk of chunks) if (chunk.isEntry) reach(chunk.fileName, entry);
  const styles = (names) => [...names].flatMap((name) => [...(byName.get(name).viteMetadata?.importedCss ?? [])]);
  const known = new Set([...entry, ...styles(entry)]);
  const out = {};
  for (const [page, name] of Object.entries(pages)) {
    const start = chunks.find((chunk) => chunk.facadeModuleId && path.posix.basename(chunk.facadeModuleId.replaceAll('\\', '/').split('?')[0]) === `${name}.tsx`);
    if (!start) throw new Error(`The site's build has no file of its own for ${name}`);
    const files = reach(start.fileName);
    out[page] = [...new Set([...files, ...styles(files)])].filter((file) => !known.has(file));
  }
  return out;
}

/** The lines for the page's head: `files` are the addresses for each page. */
export function preloadScript(files) {
  return `(function () {
  var files = ${JSON.stringify(files)};
  var path = location.pathname.replace(/\\/+$/, '');
  var app = /^\\/app\\/([a-z0-9][a-z0-9-]*)$/.exec(path);
  var page = app ? 'app' : path === '/app' ? '' : path.slice(1);
  function ask(href, as) {
    var link = document.createElement('link');
    link.rel = as ? 'preload' : 'modulepreload';
    if (as) link.as = as;
    link.crossOrigin = '';
    link.href = href;
    document.head.appendChild(link);
  }
  if (Object.prototype.hasOwnProperty.call(files, page)) files[page].forEach(function (file) { ask(file, /\\.css$/.test(file) ? 'style' : ''); });
  if (app) ask('/api/apps/' + app[1], 'fetch');
  if (path === '/apps' && !location.search) ask(${JSON.stringify(DIRECTORY_FIRST)}, 'fetch');
})();`;
}

/** Vite: those lines, in the page the site's build writes. */
export function pagePreloadsPlugin() {
  return {
    name: 'softn-page-preloads',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(_html, { bundle }) {
        // The same sources are also built to draw the front page (prerender-home.mjs), which has no page of its own.
        if (!bundle) return [];
        const shared = sharedAssetsBase();
        const address = (file) => (shared && file.startsWith('assets/') ? shared + file.slice('assets/'.length) : `/${file}`);
        const files = Object.fromEntries(Object.entries(pageFiles(bundle)).map(([page, names]) => [page, names.map(address)]));
        // First in the head: a script that stands after a stylesheet waits for it.
        return [{ tag: 'script', children: preloadScript(files), injectTo: 'head-prepend' }];
      },
    },
  };
}
