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

/**
 * What the publishing form says. It is drawn twice, on the publish page and in
 * the editors' dialog (@softn/editor-shared's PublishModal), and a person who
 * has filled in one must find the same questions in the other.
 */
export const LISTING_FORM = {
  noAccount: 'No account needed. You get an edit key with it, for changing the app later.',
  isPublic: 'Published apps are public: anyone can play them, read their source and remix them.',
  name: { label: 'Name', placeholder: 'What it is called', missing: 'Give it a name to publish.' },
  description: { label: 'Description', placeholder: 'One or two sentences. What does it do, who is it for?' },
  author: { label: 'Your name', placeholder: 'Shown as the author' },
  category: { label: 'Category', placeholder: 'Choose one', missing: 'Choose a category to publish.' },
  subcategory: { label: 'Subcategory (optional)', none: 'None' },
  suggest: {
    open: 'None of these fit? Suggest a category',
    close: 'Never mind',
    name: 'New category',
    subName: 'New subcategory',
    namePlaceholder: 'Music toys',
    subNamePlaceholder: 'Strategy',
    about: 'What belongs in it',
    aboutPlaceholder: 'A line so others put the right apps here',
    note: 'You can use it now. It is marked as suggested until the site owner approves it.',
    add: 'Add it',
  },
  hosting: {
    label: 'Where it runs',
    browser: 'On each visitor’s device',
    hybrid: 'On a SoftN server, or on the visitor’s device',
    server: 'On a SoftN server only',
    note: 'On a server, an app with a backend shares its data between everyone who uses it. On a device, each person has their own.',
    address: 'Address of your own backend (optional)',
    addressPlaceholder: 'Leave empty to run it on SoftN',
    withhold: 'Leave the backend files out of the download',
  },
  more: { label: 'More details', hint: 'Tags, notes' },
  tags: { label: 'Tags', placeholder: 'arcade, two-player, retro', hint: 'Up to eight, with commas between them.' },
  notes: { label: 'Notes for this version', placeholder: 'What changed, what to try first' },
  /** Of a later version, where the notes are all there is to say about it. */
  changed: { label: 'What changed', placeholder: 'Shown under the version on the app page' },
  preview: 'How it will look',
  picture: {
    choose: 'Choose a picture',
    change: 'Change picture',
    remove: 'Remove picture',
    preparing: 'Preparing…',
    none: 'A screenshot, 16:10, shows people what they are opening.',
    chosen: 'Shown on the card and on the app’s page.',
  },
  noDescription: 'No description yet.',
  noAuthor: 'Anonymous',
  removeCredit: 'Remove credit',
  creditGone: 'The app this is a copy of is not in the directory any more, so it cannot be credited.',
  publish: 'Publish',
  publishRemix: 'Publish remix',
  publishVersion: 'Publish the new version',
  publishing: 'Publishing…',
} as const;
