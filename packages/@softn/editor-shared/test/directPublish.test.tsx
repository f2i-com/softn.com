// @vitest-environment jsdom
/**
 * Direct publishing from AI Studio and SoftN Builder:
 * - infers sensible starting categories & subcategories from manifest / project hints
 * - publishes a new app straight to POST /api/apps and persists edit keys in the shared store
 * - automatically switches to "A new version" when the same project is re-opened and posts to
 *   POST /api/apps/:slug/versions with X-Edit-Key
 * - asks what the publish page asks, and says when the directory cannot be reached
 */

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { gitCommands } from '@softn/bundle-format/publish';
import {
  AUTHOR_STORAGE_KEY,
  EDIT_KEYS_STORAGE_KEY,
  inferCategorySuggestion,
  savedEditorEditKeys,
  updateThumbnailDirect,
  type DirectoryCategory,
} from '../src/directPublish';
import { PublishModal } from '../src/PublishModal';

const CATEGORIES: DirectoryCategory[] = [
  {
    id: 'games',
    name: 'Games',
    emoji: '🎮',
    description: 'Playable games',
    status: 'approved',
    suggested: false,
    apps: 12,
    subcategories: [
      { id: 'games/arcade', slug: 'arcade', parent: 'games', name: 'Arcade', emoji: '🕹️', description: '', status: 'approved', suggested: false, apps: 6 },
      { id: 'games/3d', slug: '3d', parent: 'games', name: '3D', emoji: '🧊', description: '', status: 'approved', suggested: false, apps: 3 },
    ],
  },
  {
    id: 'business',
    name: 'Business',
    emoji: '💼',
    description: 'Business tools',
    status: 'approved',
    suggested: false,
    apps: 8,
  },
  {
    id: 'tools',
    name: 'Tools',
    emoji: '🛠️',
    description: 'Utilities',
    status: 'approved',
    suggested: false,
    apps: 5,
  },
];

function makeBundle(manifest: Record<string, unknown>, extraFiles: Record<string, string> = {}): Uint8Array {
  const entries: Record<string, Uint8Array> = {
    'manifest.json': strToU8(JSON.stringify({ name: 'Demo', version: '1.0.0', description: 'A demo app', main: 'ui/main.ui', ...manifest }), true),
    'ui/main.ui': strToU8('<App/>', true),
  };
  for (const [k, v] of Object.entries(extraFiles)) {
    entries[k] = strToU8(v, true);
  }
  return zipSync(entries);
}

async function settle(rounds = 8): Promise<void> {
  for (let i = 0; i < rounds; i++) {
    await act(async () => {
      await new Promise((r) => setTimeout(r, 0));
    });
  }
}

describe('inferCategorySuggestion', () => {
  it('prefers explicit manifest category and subcategory', () => {
    expect(
      inferCategorySuggestion(CATEGORIES, {
        name: 'Invoice Helper',
        manifestCategory: 'games',
        manifestSubcategory: '3d',
      }),
    ).toEqual({ category: 'games', subcategory: '3d' });
  });

  it('infers games/3d and business+backend heuristics when manifest omits category', () => {
    expect(
      inferCategorySuggestion(CATEGORIES, {
        name: 'Voxel 3D Racer Game',
        description: 'Fast 3d arcade racing game',
      }),
    ).toEqual({ category: 'games', subcategory: '3d' });

    expect(
      inferCategorySuggestion(CATEGORIES, {
        name: 'Shop Orders',
        description: 'Track customer orders',
        backendRuntime: 'php',
      }),
    ).toEqual({ category: 'business', subcategory: '' });
  });
});

describe('PublishModal', () => {
  let host: HTMLDivElement;
  let root: Root;
  let fetchMock: ReturnType<typeof vi.fn>;
  const origFetch = globalThis.fetch;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    localStorage.clear();
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
    fetchMock = vi.fn();
    globalThis.fetch = fetchMock as unknown as typeof fetch;
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    globalThis.fetch = origFetch;
  });

  function button(label: string): HTMLButtonElement {
    const el = [...host.querySelectorAll('button')].find(b => b.textContent?.trim() === label);
    expect(el, label).toBeDefined();
    return el!;
  }

  /** The picture on the card, or on the new version. */
  const picture = () => host.querySelector('.softn-pub-card-picture[data-own] img, img.softn-pub-shot')?.getAttribute('src') ?? null;

  function mockImages() {
    const create = vi.fn(() => 'blob:test-preview');
    const revoke = vi.fn();
    vi.stubGlobal('URL', class extends URL {
      static createObjectURL = create;
      static revokeObjectURL = revoke;
    });
    const close = vi.fn();
    const drawImage = vi.fn();
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue({ width: 2560, height: 1600, close }));
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage } as unknown as ReturnType<HTMLCanvasElement['getContext']>);
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation((callback, type) => callback(new Blob(['resized'], { type })));
    return { create, revoke, close, drawImage };
  }

  /** The field a label's words belong to. */
  function field(label: string): HTMLInputElement {
    const found = [...host.querySelectorAll('label')].find((el) => el.querySelector('.softn-pub-label')?.textContent === label);
    expect(found, label).toBeDefined();
    return found!.querySelector<HTMLInputElement>('input, textarea, select')!;
  }

  function type(el: HTMLInputElement, value: string) {
    act(() => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!.call(el, value);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }

  async function chooseImage(type = 'image/jpeg') {
    const field = host.querySelector<HTMLInputElement>('input[type=file]')!;
    Object.defineProperty(field, 'files', { configurable: true, value: [new File(['picture'], 'private-filename.jpg', { type })] });
    await act(async () => { field.dispatchEvent(new Event('change', { bubbles: true })); });
  }

  const app = { slug: 'test-app', name: 'Test app', category: 'tools', version: 1, urls: { page: '/app/test-app', run: '/play/test-app' } };

  async function open(manifest = {}, extraFiles = {}) {
    const bytes = makeBundle({ category: 'tools', ...manifest }, extraFiles);
    fetchMock.mockResolvedValueOnce(Response.json({ ok: true, categories: CATEGORIES }));
    await act(async () => root.render(
      <PublishModal isOpen onClose={() => {}} projectName="Test app" buildBundle={() => ({ bytes, fileName: 'test.softn' })} />,
    ));
  }

  it('fits, previews and clears a thumbnail, then retries a storage failure without creating a second app', async () => {
    const { close, drawImage, revoke } = mockImages();
    await open();
    await chooseImage();
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 1280, 800);
    expect(close).toHaveBeenCalledTimes(1);
    expect(picture()).toBe('blob:test-preview');
    act(() => button('Remove picture').click());
    expect(revoke).toHaveBeenCalledWith('blob:test-preview');
    expect(picture()).toBeNull();
    await chooseImage();
    const editKey = '1'.repeat(40);
    fetchMock.mockResolvedValueOnce(Response.json({ ok: true, app, editKey, warning: 'Could not store the picture.' }));
    await act(async () => button('Publish').click());
    const upload = fetchMock.mock.calls[1][1].body as FormData;
    expect(upload.get('thumbnail')).toMatchObject({ type: 'image/jpeg', name: 'thumbnail.jpeg', size: 7 });
    expect(host.textContent).not.toContain(editKey);
    expect(host.textContent).toContain('Could not store the picture.');
    fetchMock.mockResolvedValueOnce(Response.json({ ok: true, app }));
    await act(async () => button('Send the picture again').click());
    expect(fetchMock.mock.calls.map(([path]) => path)).toEqual(['/api/categories', '/api/apps', '/api/apps/test-app/thumbnail']);
    const retry = fetchMock.mock.calls[2][1];
    expect(retry).toMatchObject({ method: 'POST', headers: { 'X-Edit-Key': editKey }, redirect: 'error', mode: 'same-origin' });
    expect([...retry.body.keys()]).toEqual(['thumbnail']);
    expect(host.textContent).toContain('The picture is saved.');
  });

  it('uploads only the picture when requested and includes a replacement on a version push', async () => {
    mockImages();
    const editKey = '2'.repeat(40);
    localStorage.setItem(EDIT_KEYS_STORAGE_KEY, JSON.stringify({ [app.slug]: editKey }));
    await open();
    await chooseImage();
    act(() => button('A new version').click());
    // No listing is chosen for them: the first in the list may be another app's.
    const listing = host.querySelector('select')!;
    expect(listing.value).toBe('');
    expect(button('Publish the new version').disabled).toBe(true);
    expect(host.textContent).not.toContain('git push softn');
    act(() => { listing.value = app.slug; listing.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(button('Publish the new version').disabled).toBe(false);
    expect(picture()).toBeNull();
    expect(host.textContent).not.toContain(editKey);
    expect(host.textContent).toContain('git push softn');
    await chooseImage();
    fetchMock.mockResolvedValueOnce(Response.json({ ok: true, app }));
    await act(async () => button('Change only the picture').click());
    expect(fetchMock.mock.calls[1][0]).toBe('/api/apps/test-app/thumbnail');
    expect([...fetchMock.mock.calls[1][1].body.keys()]).toEqual(['thumbnail']);
    expect(host.textContent).toContain('The app is the version it was.');
    await chooseImage('image/webp');
    fetchMock.mockResolvedValueOnce(Response.json({ ok: true, app: { ...app, version: 2 } }));
    await act(async () => button('Publish the new version').click());
    expect(fetchMock.mock.calls[2][0]).toBe('/api/apps/test-app/versions');
    const version = fetchMock.mock.calls[2][1];
    expect(version).toMatchObject({ headers: { 'X-Edit-Key': editKey }, redirect: 'error' });
    expect([...version.body.keys()]).toEqual(['bundle', 'thumbnail']);
    expect(version.body.get('thumbnail')).toMatchObject({ type: 'image/png', name: 'thumbnail.png' });
    expect(host.textContent).toContain('Test app v2 is live');
  });

  it('shows an embedded thumbnail, blocks broken selections, and restores the manifest preview when cleared', async () => {
    mockImages();
    const gif = atob('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==');
    await open({ thumbnail: 'assets/thumb.gif' }, { 'assets/thumb.gif': gif });
    expect(picture()).toMatch(/^data:image\/gif;base64,/);
    await chooseImage('image/svg+xml');
    expect(host.textContent).toContain('Choose a PNG');
    expect(button('Publish').disabled).toBe(true);
    vi.mocked(createImageBitmap).mockRejectedValueOnce(new Error('invalid'));
    await chooseImage('image/jpeg');
    expect(host.textContent).toContain('This picture could not be read');
    expect(button('Publish').disabled).toBe(true);
    act(() => button('Remove picture').click());
    expect(button('Publish').disabled).toBe(false);
    expect(picture()).toMatch(/^data:image\/gif;base64,/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('keeps Git commands free of shell fragments and insecure remote credentials', () => {
    expect(gitCommands('demo', 'https://softn.com')).toContain('https://demo@softn.com/api/git/demo.git');
    for (const origin of ['https://user:key@softn.com', 'http://softn.com', 'https://bad;echo', 'https://x&x', 'file:///test', 'null']) {
      expect(gitCommands('demo', origin)).toBe('');
    }
    expect(gitCommands('$(echo)', 'https://softn.com')).toBe('');
  });

  it('ignores a replaced image that finishes decoding late and blocks malformed listing paths before sending an edit key', async () => {
    const { create } = mockImages();
    let finish!: (value: ImageBitmap) => void;
    vi.mocked(createImageBitmap).mockReturnValueOnce(new Promise<ImageBitmap>(resolve => { finish = resolve; }));
    await open();
    await chooseImage('image/jpeg');
    expect(button('Publish').disabled).toBe(true);
    await chooseImage('image/png');
    expect(button('Publish').disabled).toBe(false);
    const close = vi.fn();
    await act(async () => finish({ width: 80, height: 40, close } as unknown as ImageBitmap));
    expect(close).toHaveBeenCalledOnce();
    expect(create).toHaveBeenCalledOnce();
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ type: 'image/png' }));
    const picture = new Blob(['card'], { type: 'image/png' });
    await expect(updateThumbnailDirect('..', 'secret', picture)).rejects.toThrow('Choose a valid listing.');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('packages the bundle, publishes a new app directly, saves edit key, and auto-selects update on reopen', async () => {
    const editKey = 'a'.repeat(40);
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === '/api/categories') {
        return new Response(JSON.stringify({ ok: true, categories: CATEGORIES }), { status: 200 });
      }
      if (url === '/api/apps' && init?.method === 'POST') {
        const fd = init.body as FormData;
        expect(fd.get('name')).toBe('Star Hopper');
        expect(fd.get('category')).toBe('games');
        expect(fd.get('subcategory')).toBe('arcade');
        return new Response(
          JSON.stringify({
            ok: true,
            app: {
              slug: 'star-hopper',
              name: 'Star Hopper',
              category: 'games',
              subcategory: 'arcade',
              version: 1,
              urls: { page: '/app/star-hopper', run: '/play/star-hopper' },
            },
            editKey,
            page: '/app/star-hopper',
          }),
          { status: 201 },
        );
      }
      if (url === '/api/apps/star-hopper/versions' && init?.method === 'POST') {
        expect((init.headers as Record<string, string>)['X-Edit-Key']).toBe(editKey);
        return new Response(
          JSON.stringify({
            ok: true,
            app: {
              slug: 'star-hopper',
              name: 'Star Hopper',
              category: 'games',
              subcategory: 'arcade',
              version: 2,
              urls: { page: '/app/star-hopper', run: '/play/star-hopper' },
            },
          }),
          { status: 201 },
        );
      }
      return new Response(JSON.stringify({ ok: false, error: `Unexpected ${url}` }), { status: 404 });
    });

    const bytes = makeBundle({
      name: 'Star Hopper',
      description: 'Jump across stars',
      category: 'games',
      subcategory: 'arcade',
      author: 'Alex',
    });
    const onPublished = vi.fn();

    act(() =>
      root.render(
        <PublishModal
          isOpen={true}
          onClose={() => {}}
          projectKey="studio:proj-1"
          projectName="Star Hopper"
          projectDescription="Jump across stars"
          buildBundle={() => ({ bytes, fileName: 'star-hopper.softn' })}
          onPublished={onPublished}
        />,
      ),
    );
    await settle();

    const submitBtn = [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === 'Publish')!;
    expect(submitBtn).toBeDefined();
    expect(submitBtn.disabled).toBe(false);

    await act(async () => {
      submitBtn.click();
    });
    await settle();

    expect(host.textContent).toContain('Star Hopper is live');
    expect(host.textContent).toContain('/app/star-hopper');
    expect(host.textContent).not.toContain(editKey);
    act(() => button('Show edit key').click());
    expect(host.textContent).toContain(editKey);
    expect(host.querySelector('pre')?.textContent).not.toContain(editKey);
    act(() => button('Hide key').click());
    expect(host.textContent).not.toContain(editKey);
    expect(savedEditorEditKeys()['star-hopper']).toBe(editKey);
    expect(localStorage.getItem(AUTHOR_STORAGE_KEY)).toBe('Alex');
    expect(JSON.parse(localStorage.getItem(EDIT_KEYS_STORAGE_KEY) ?? '{}')['star-hopper']).toBe(editKey);
    expect(onPublished).toHaveBeenCalledWith(expect.objectContaining({ slug: 'star-hopper', version: 1 }), false);

    // Close and re-open for the same projectKey: should default to "A new version"
    act(() =>
      root.render(
        <PublishModal
          isOpen={false}
          onClose={() => {}}
          projectKey="studio:proj-1"
          projectName="Star Hopper"
          buildBundle={() => ({ bytes, fileName: 'star-hopper.softn' })}
          onPublished={onPublished}
        />,
      ),
    );
    act(() =>
      root.render(
        <PublishModal
          isOpen={true}
          onClose={() => {}}
          projectKey="studio:proj-1"
          projectName="Star Hopper"
          buildBundle={() => ({ bytes, fileName: 'star-hopper.softn' })}
          onPublished={onPublished}
        />,
      ),
    );
    await settle();

    const pushBtn = [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === 'Publish the new version')!;
    expect(pushBtn).toBeDefined();
    expect(pushBtn.disabled).toBe(false);

    await act(async () => {
      pushBtn.click();
    });
    await settle();

    expect(host.textContent).toContain('Star Hopper v2 is live');
    expect(onPublished).toHaveBeenCalledWith(expect.objectContaining({ slug: 'star-hopper', version: 2 }), true);
  });

  /** Open the dialog for a copy of trail-log; the directory answers for that app as `parent` says. */
  async function openRemix(parent: () => Response, props: Partial<React.ComponentProps<typeof PublishModal>> = {}) {
    const bytes = makeBundle({ category: 'tools' });
    fetchMock.mockImplementation(async (url: string) => {
      if (url === '/api/categories') return Response.json({ ok: true, categories: CATEGORIES });
      if (url === '/api/apps/trail-log') return parent();
      return Response.json({ ok: true, app, editKey: '3'.repeat(40) });
    });
    const render = (remixOf: string | null) => root.render(
      <PublishModal isOpen onClose={() => {}} projectName="Test app" buildBundle={() => ({ bytes, fileName: 'test.softn' })} remixOf={remixOf} onRemoveRemix={() => render(null)} {...props} />,
    );
    await act(async () => render('trail-log'));
    await settle();
  }
  const sentParent = () => (fetchMock.mock.calls.find(([url]) => url === '/api/apps')![1].body as FormData).get('parent');

  it('names the app a copy was made from, and publishes the copy as a remix of it', async () => {
    await openRemix(() => Response.json({ ok: true, app: { name: 'Trail log' } }), { notice: 'app.js has changes you have not saved.' });
    expect(host.textContent).toContain('Remix of Trail log');
    expect(host.querySelector('a[href="/app/trail-log"]')).not.toBeNull();
    expect(host.textContent).toContain('app.js has changes you have not saved.');
    await act(async () => button('Publish remix').click());
    expect(sentParent()).toBe('trail-log');
  });

  it('takes the credit off when asked, leaving the keyboard in the form', async () => {
    await openRemix(() => Response.json({ ok: true, app: { name: 'Trail log' } }));
    act(() => button('Remove credit').click());
    expect(host.textContent).not.toContain('Remix of');
    expect((document.activeElement as HTMLInputElement).value).toBe('Test app');
    await act(async () => button('Publish').click());
    expect(sentParent()).toBeNull();
  });

  it('publishes a copy of an app that is gone without the credit, and says why', async () => {
    await openRemix(() => Response.json({ ok: false, error: 'No app is published under that name.' }, { status: 404 }));
    expect(host.textContent).toContain('is not in the directory any more, so it cannot be credited');
    await act(async () => button('Publish').click());
    expect(sentParent()).toBeNull();
  });

  it('goes by the address when the directory did not say what the app is called', async () => {
    await openRemix(() => new Response('<h1>Not found</h1>', { status: 404 }));
    expect(host.textContent).toContain('Remix of trail-log');
    await act(async () => button('Publish remix').click());
    expect(sentParent()).toBe('trail-log');
  });

  it('is not closed by Escape while the app is going up, so its edit key is shown', async () => {
    // Close and the backdrop are held while publishing; Escape was not. A
    // publish that went on after the dialog closed showed its key to nobody,
    // and reopening the dialog cleared it: with storage refusing the key, the
    // only proof the app is the author's was gone.
    const editKey = 'c'.repeat(40);
    let answer: (response: Response) => void = () => {};
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url === '/api/categories') return new Response(JSON.stringify({ ok: true, categories: CATEGORIES }), { status: 200 });
      if (url === '/api/apps' && init?.method === 'POST') return new Promise<Response>((resolve) => { answer = resolve; });
      return new Response(JSON.stringify({ ok: false, error: `Unexpected ${url}` }), { status: 404 });
    });
    const onClose = vi.fn();
    const bytes = makeBundle({ name: 'Slow Upload', category: 'games' });
    act(() =>
      root.render(
        <PublishModal isOpen={true} onClose={onClose} projectName="Slow Upload" buildBundle={() => ({ bytes, fileName: 'slow.softn' })} />,
      ),
    );
    await settle();
    const submitBtn = [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === 'Publish')!;
    await act(async () => {
      submitBtn.click();
    });
    await settle(2);
    expect(host.textContent).toContain('Publishing…');
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(onClose).not.toHaveBeenCalled();
    await act(async () => {
      answer(new Response(JSON.stringify({
        ok: true,
        app: { slug: 'slow-upload', name: 'Slow Upload', category: 'games', version: 1, urls: { page: '/app/slow-upload', run: '/play/slow-upload' } },
        editKey,
        page: '/app/slow-upload',
      }), { status: 201 }));
    });
    await settle();
    expect(host.textContent).not.toContain(editKey);
    act(() => button('Show edit key').click());
    expect(host.textContent).toContain(editKey);
    // Once it is up, Escape closes as before.
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  /** The labels of the form's questions, in the order a person meets them. */
  const questions = () => [...host.querySelectorAll('.softn-pub-fields .softn-pub-label, .softn-pub-more > summary > strong')].map((el) => el.textContent);

  it('asks what the publish page asks, in its order, with the picture by the card and no bare file control', async () => {
    await open();
    expect(host.querySelector('[role=dialog]')!.getAttribute('aria-labelledby')).toBe(host.querySelector('h2')!.id);
    expect(host.querySelector('h2')!.textContent).toBe('Publish an app');
    // The category is there twice, as chips and as a phone's list: publishModal.css shows one of them.
    expect([...new Set(questions())]).toEqual(['Name', 'Description', 'Your name', 'Category', 'More details', 'Tags', 'Notes for this version']);
    expect([...host.querySelectorAll('fieldset .softn-pub-chip')].map((el) => el.textContent)).toEqual(CATEGORIES.map((c) => c.name));
    expect(host.querySelector<HTMLDetailsElement>('.softn-pub-more')!.open).toBe(false);
    expect([...host.querySelectorAll<HTMLInputElement>('input[type=file]')].every((el) => el.hidden)).toBe(true);
    const pick = vi.spyOn(host.querySelector<HTMLInputElement>('input[type=file]')!, 'click');
    act(() => button('Choose a picture').click());
    expect(pick).toHaveBeenCalledTimes(1);
  });

  it('draws the card from the form as it is filled in', async () => {
    await open({ category: 'games', description: '' });
    const card = host.querySelector('.softn-pub-card')!;
    expect(card.textContent).toContain('Test app');
    expect(card.textContent).toContain('No description yet.');
    expect(card.textContent).toContain('Anonymous');
    expect(card.textContent).toContain('Games');
    type(field('Name'), 'Moon garden');
    type(field('Your name'), 'Ada');
    expect(card.textContent).toContain('Moon garden');
    expect(card.textContent).toContain('Ada');
  });

  it('chooses no category for an app that points to none, and says what is missing', async () => {
    await open({ category: undefined, name: 'Zq' });
    expect(host.querySelector('fieldset input:checked')).toBeNull();
    expect(button('Publish').disabled).toBe(true);
    expect(host.querySelector('[role=status]')!.textContent).toBe('Choose a category to publish.');
    act(() => host.querySelector<HTMLInputElement>('fieldset input[value=tools]')!.click());
    expect(host.querySelector('[role=status]')!.textContent).toBe('');
    type(field('Name'), ' ');
    expect(host.querySelector('[role=status]')!.textContent).toBe('Give it a name to publish.');
    expect(button('Publish').disabled).toBe(true);
  });

  it('adds a suggested category on Enter, without sending the app', async () => {
    await open({ category: undefined, name: 'Zq' });
    act(() => button('None of these fit? Suggest a category').click());
    type(field('New category'), 'Music toys');
    const made = { id: 'music-toys', name: 'Music toys', description: '', emoji: '', suggested: true };
    fetchMock.mockResolvedValueOnce(Response.json({ ok: true, category: made }));
    fetchMock.mockResolvedValueOnce(Response.json({ ok: true, categories: [...CATEGORIES, made] }));
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    await act(async () => { field('New category').dispatchEvent(enter); });
    await settle();
    expect(enter.defaultPrevented).toBe(true);
    expect(fetchMock.mock.calls.map(([path]) => path)).toEqual(['/api/categories', '/api/categories', '/api/categories']);
    expect(JSON.parse(fetchMock.mock.calls[1][1].body as string)).toEqual({ name: 'Music toys', description: '' });
    expect(host.querySelector('fieldset .softn-pub-chip:has(:checked)')!.textContent).toBe('Music toys (suggested)');
  });

  it('says when the categories cannot be had, and asks for them again without making the file again', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const bytes = makeBundle({ name: 'Offline App', category: 'games' });
    const build = vi.fn(() => ({ bytes, fileName: 'offline.softn' }));
    act(() => root.render(<PublishModal isOpen onClose={() => {}} projectName="Offline App" buildBundle={build} />));
    await settle();
    expect(host.querySelector('.softn-pub-warn[role=alert]')!.textContent).toContain('The categories could not be loaded');
    expect(button('Publish').disabled).toBe(true);
    fetchMock.mockResolvedValueOnce(Response.json({ ok: true, categories: CATEGORIES }));
    await act(async () => button('Try again').click());
    await settle();
    expect(host.querySelector('.softn-pub-warn')).toBeNull();
    expect(host.querySelector<HTMLInputElement>('fieldset input:checked')!.value).toBe('games');
    expect(button('Publish').disabled).toBe(false);
    expect(build).toHaveBeenCalledTimes(1);
  });
});
