export type EditorHost = 'Agent' | 'Builder';

// The separate Vite apps share a hostname in development. Never accept an
// origin from a query parameter or send a project to an unvalidated window.
export function editorHost(url: URL, dev: boolean) {
  const builder = url.searchParams.has('builder');
  const agent = url.searchParams.has('studio');
  if (builder === agent || url.origin === 'null') return;
  const name: EditorHost = builder ? 'Builder' : 'Agent';
  const allowed = new Set([url.origin]);
  if (dev && url.port === '1425') {
    const host = new URL(url.origin);
    host.port = builder ? '1422' : '1423';
    allowed.add(host.origin);
  }
  return { name, accepts: (origin: string) => allowed.has(origin) };
}
