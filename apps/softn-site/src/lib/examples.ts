import { BUILDER_HREF, STUDIO_HREF, WEB_HREF } from './appUrls';

export function exampleLinks(bundle: string, back: string) {
  const query = `?open=${encodeURIComponent(bundle)}`;
  return {
    runtime: `${WEB_HREF}${query}&back=${encodeURIComponent(back)}`,
    builder: `${BUILDER_HREF}${query}`,
    studio: `${STUDIO_HREF}${query}`,
  };
}
