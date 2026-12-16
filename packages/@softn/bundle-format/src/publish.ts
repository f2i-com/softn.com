/**
 * Configure the directory as a push-only remote. The public slug is the Git
 * username, so credential helpers can keep each app's password separate.
 * Never embed an edit key in these commands or in a remote address.
 *
 * The commands are pasted into shells. Accept only a directory slug and a
 * safe web origin, and keep HTTP for local development. Even URL.host can
 * contain shell metacharacters on a syntactically valid URL.
 */
export function gitCommands(slug: string, origin: string): string {
  if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(slug)) return '';
  let site: URL;
  try {
    site = new URL(origin);
  } catch {
    return '';
  }
  if (site.origin !== origin || !/^[a-z0-9.-]+$/i.test(site.hostname)) return '';
  const local = site.hostname === 'localhost' || site.hostname === '127.0.0.1';
  if (site.protocol !== 'https:' && !(local && site.protocol === 'http:')) return '';
  return [
    `git remote add softn ${site.protocol}//${slug}@${site.host}/api/git/${slug}.git`,
    // A fetch refspec leaves a stale tracking ref after the first push.
    'git config --unset remote.softn.fetch',
    'git config remote.softn.push HEAD:refs/heads/main',
    'git config remote.softn.skipFetchAll true',
    // Avoid chunked uploads, which some PHP FastCGI hosts drop.
    'git config http.postBuffer 64M',
    'git push softn',
  ].join('\n');
}

/** Only retain the cache revision for this listing, never a server-provided origin. */
export function thumbnailUrl(site: string, slug: string, receipt: unknown): string {
  const route = '/api/apps/' + slug + '/thumbnail';
  const query = typeof receipt === 'string' && receipt.startsWith(route) ? receipt.slice(route.length) : '';
  return site + route + (/^\?v=\d{1,19}$/.test(query) ? query : '');
}

/** Decode a local picture and fit it to a directory card, without enlarging it. */
export async function fitImage(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 1280 / bitmap.width, 800 / bitmap.height);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const type = file.type === 'image/jpeg' ? 'image/jpeg' : 'image/png';
    return await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b ?? file), type, 0.9));
  } finally {
    bitmap.close();
  }
}
