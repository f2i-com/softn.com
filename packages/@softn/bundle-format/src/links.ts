/**
 * What a link from one section of the site to another may carry, besides a
 * bundle (./handoff): an idea typed on the home page, for Agent, and the app a
 * copy was opened from, so that publishing the copy credits it.
 *
 * Both arrive in an address, and anyone can write an address. An idea only ever
 * fills a box: the page that takes it must not act on it, because a run would
 * spend the visitor's own AI account on somebody else's words. The parent is a
 * directory name and nothing more; the server decides whether it may be one.
 */

/**
 * The smaller copies the directory makes of a picture (`Images::WIDTHS` in
 * apps/softn-api/lib/http.php), under a name that ends as a picture's does:
 * Cloudflare and its like keep files by their ending and pass the rest on to
 * the site. The picture itself is not among them. Every phone and most laptops
 * have two or three pixels to one of the page's, and were sent it: 300 KB
 * where the widest copy is 60. Only for the directory's own pictures: any other
 * address is a file nobody made smaller copies of.
 */
export function thumbSrcSet(url: string): string | undefined {
  const [, address, query] = /^(\/api\/apps\/[^/?#]+\/thumbnail)(?:\?([^#]*))?$/.exec(url) ?? [];
  if (!address) return undefined;
  return [200, 320, 640, 960].map((width) => `${address}.webp?${query ? query + '&' : ''}w=${width} ${width}w`).join(', ');
}

export type IdeaKind = 'app' | 'game';
export interface Idea {
  text: string;
  kind: IdeaKind;
}

/** Longer than anyone types into the box, and short enough for any browser's address. */
export const MAX_IDEA_LENGTH = 2000;
export const REMIX_PARAM = 'remix';

/** Text as it may stand in the box: no control characters but line breaks, and an end. */
export function cleanIdea(text: string): string {
  return text
    .replace(/\r\n?/g, '\n')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, ' ')
    .trim()
    .slice(0, MAX_IDEA_LENGTH);
}

/**
 * Agent's address for an idea. It is in the fragment, which browsers do not
 * send: what a person wants to make is not written in a server's log.
 */
export function ideaUrl(studioBase: string, idea: Idea): string {
  const fragment = new URLSearchParams({ idea: cleanIdea(idea.text) });
  if (idea.kind === 'game') fragment.set('kind', 'game');
  return `${studioBase.replace(/\/+$/, '')}/#${fragment}`;
}

/** The idea in an address's fragment, or null when it carries none. */
export function ideaFromHash(hash: string): Idea | null {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  const text = cleanIdea(params.get('idea') ?? '');
  return text ? { text, kind: params.get('kind') === 'game' ? 'game' : 'app' } : null;
}

/** A directory name (the server's own rule, Catalog::validSlug), or null. */
export function appSlug(value: unknown): string | null {
  return typeof value === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(value) ? value : null;
}

/** The app a page was opened to make a copy of. */
export function remixFrom(search: string): string | null {
  return appSlug(new URLSearchParams(search).get(REMIX_PARAM));
}

/** An editor's address that also says which app the copy comes from. */
export function withRemix(url: string, slug: string): string {
  const checked = appSlug(slug);
  if (!checked) return url;
  const [address, fragment] = url.split('#', 2);
  return `${address}${address.includes('?') ? '&' : '?'}${REMIX_PARAM}=${checked}${fragment === undefined ? '' : `#${fragment}`}`;
}
