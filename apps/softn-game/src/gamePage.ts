// Which parts of an opened game Game Studio writes itself, and which are the author's.

const play = "import { play } from './sdk.js';\nimport * as script from './game.";

/** The scripts a launcher runs before the game, or undefined when it is not one Game Studio wrote. */
export function preloadOf(launcher: string): string[] | undefined {
  const before: string[] = [];
  let rest = launcher.replace(/\r\n/g, '\n');
  for (;;) {
    const line = /^import '\.\/([^'\n]+)';\n/.exec(rest);
    if (!line) break;
    before.push(line[1]);
    rest = rest.slice(line[0].length);
  }
  return rest.startsWith(play) && rest.includes("fetch('./scene.json')") ? before : undefined;
}

const names = new Set(('view score frame-times message restart levels destinations level-error pad a w s d use jump loading loading-text ' +
  'logic-debug ready hud touch plain restarts').split(' '));
/** Parts of the display and the touch controls. */
const families = /^(?:hud|stick)-|^sticks?$/;

/** Has somebody made this page, or added to it? One that Game Studio wrote is written again instead. */
export function isOwnPage(html: string) {
  const styles = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map(match => match[1]).join('\n');
  const body = html.replace(/<style[^>]*>[\s\S]*?<\/style>/g, '');
  if (/<link\b/i.test(body)) return true;
  if ([...body.matchAll(/<script\b[^>]*>/gi)].some(([tag]) => !/src="\.\/main\.js"/.test(tag))) return true;
  if (!/<canvas id="view"/.test(body)) return true;
  if ([...body.matchAll(/\bid="([^"]*)"/g)].some(([, id]) => !names.has(id))) return true;
  // Only what stands in front of a block is a selector. A value may hold a colour like #fff.
  const selectors = styles.replace(/\/\*[\s\S]*?\*\//g, '').match(/[^{}]+(?=\{)/g) ?? [];
  return selectors.some(selector => !selector.trim().startsWith('@') &&
    [...selector.matchAll(/[#.]([a-zA-Z][\w-]*)/g)].some(([, name]) => !names.has(name) && !families.test(name)));
}

const generated = new Set(['engine', 'main', 'theme', 'agent']);
/** What an export says beyond the scene. The rest of the manifest is written from the project. */
export function manifestDetails(manifest: Record<string, unknown>, title: string, hasBackend: boolean) {
  const own = Object.fromEntries(Object.entries(manifest).filter(([key]) => !generated.has(key) && !(hasBackend && /^backend/.test(key))));
  if (own.name === title) delete own.name;
  if (manifest.theme !== undefined && manifest.theme !== 'dark') own.theme = manifest.theme;
  if (own.version === '1.0.0') delete own.version;
  if (hasBackend && Array.isArray(own.databases)) {
    // The game's own database comes with its backend.
    own.databases = (own.databases as { name?: string }[]).filter(database => database?.name !== 'game');
    if (!(own.databases as unknown[]).length) delete own.databases;
  }
  return Object.keys(own).length ? own : undefined;
}

const textKinds = /\.(?:[cm]?[jt]sx?|json|css|html?|txt|md|csv|tsv|xml|svg|glsl|vert|frag|wgsl|ui|logic|xdb|sql|obj|mtl|srt|vtt|ya?ml|toml|ini)$/i;
/** Text to edit in the Studio. The rest of the files stay bytes, and so do texts of many megabytes. */
export function readFile(name: string, content: string | Uint8Array): string | Uint8Array {
  if (typeof content === 'string' || !textKinds.test(name) || content.length > 3_000_000) return content;
  try {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(content);
    return text.includes('\0') ? content : text;
  } catch { return content; }
}
