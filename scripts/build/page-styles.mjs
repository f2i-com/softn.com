/**
 * A page of the site with its styles in it.
 *
 * Nothing is drawn until every stylesheet the page names has come, and the browser learns of them from the page: one
 * more journey to the server before the first word. They are 6 to 17 KB compressed, and the pages are kept by address
 * and asked for again only when they have changed, so they travel with the page.
 *
 * Only what the page itself names. The styles of a part that is fetched later come with that part, as before; some of
 * those name the page's own as well, and Vite looks for its link before it adds one, which would put the page's styles
 * after the part's and undo them. So the link stays where it was, switched off: found, and never fetched.
 */
import { sharedAssetsBase } from './shared-assets.mjs';

const LINK = /<link rel="stylesheet"([^>]*?) href="([^"]+)"([^>]*)>/g;

/** `html` with each built stylesheet it links to in its place. `read(name)` gives a stylesheet by its name under `base`, or nothing. */
export function withStyles(html, base, read) {
  return html.replace(LINK, (link, before, href, after) => {
    if (!href.startsWith(base)) return link;
    const css = read(href.slice(base.length));
    if (css === undefined) throw new Error(`The page links to ${href}, which this build has not made`);
    if (/<\/style/i.test(css)) throw new Error(`${href} holds the end of a style element`);
    // An address beside the stylesheet would now be read as one beside the page.
    const beside = /url\(\s*["']?(?!["']?(?:data:|https?:|[/#]))[^)]*\)|@import\b[^;]*/i.exec(css);
    if (beside) throw new Error(`${href} names a file by where it stands: ${beside[0].slice(0, 80)}`);
    return `<style>${css.replace(/^@charset "[^"]*";/, '').trim()}</style>\n    <link rel="stylesheet"${before} href="${href}"${after.replace(/\s*\/$/, '')} disabled>`;
  });
}

/** Vite: that, for the pages the site build writes. Any other build keeps its links. */
export function pageStylesPlugin() {
  return {
    name: 'softn-page-styles',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(html, { bundle } = {}) {
        const base = sharedAssetsBase();
        if (!base || !bundle) return html;
        return withStyles(html, base, (name) => {
          const file = bundle[`assets/${name}`];
          return file && (typeof file.source === 'string' ? file.source : Buffer.from(file.source).toString('utf8'));
        });
      },
    },
  };
}
