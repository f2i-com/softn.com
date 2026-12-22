// @vitest-environment jsdom
/**
 * Direct publishing from AI Studio and SoftN Builder:
 * - infers sensible starting categories & subcategories from manifest / project hints
 * - publishes a new app straight to POST /api/apps and persists edit keys in the shared store
 * - automatically switches to "Push new version" when the same project is re-opened and posts to
 *   POST /api/apps/:slug/versions with X-Edit-Key
 * - offers the standalone /publish fallback cleanly when the directory API is unreachable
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
    expect(host.querySelector('img[alt="Thumbnail preview"]')?.getAttribute('src')).toBe('blob:test-preview');
    act(() => button('Clear selection').click());
    expect(revoke).toHaveBeenCalledWith('blob:test-preview');
    expect(host.querySelector('img[alt="Thumbnail preview"]')).toBeNull();
    await chooseImage();
    const editKey = '1'.repeat(40);
    fetchMock.mockResolvedValueOnce(Response.json({ ok: true, app, editKey, warning: 'Could not store the picture.' }));
    await act(async () => button('Publish app').click());
    const upload = fetchMock.mock.calls[1][1].body as FormData;
    expect(upload.get('thumbnail')).toMatchObject({ type: 'image/jpeg', name: 'thumbnail.jpeg', size: 7 });
    expect(host.textContent).not.toContain(editKey);
    expect(host.textContent).toContain('Could not store the picture.');
    fetchMock.mockResolvedValueOnce(Response.json({ ok: true, app }));
    await act(async () => button('Retry thumbnail only').click());
    expect(fetchMock.mock.calls.map(([path]) => path)).toEqual(['/api/categories', '/api/apps', '/api/apps/test-app/thumbnail']);
    const retry = fetchMock.mock.calls[2][1];
    expect(retry).toMatchObject({ method: 'POST', headers: { 'X-Edit-Key': editKey }, redirect: 'error', mode: 'same-origin' });
    expect([...retry.body.keys()]).toEqual(['thumbnail']);
    expect(host.textContent).toContain('Thumbnail saved.');
  });

  it('uploads only the picture when requested and includes a replacement on a version push', async () => {
    mockImages();
    const editKey = '2'.repeat(40);
    localStorage.setItem(EDIT_KEYS_STORAGE_KEY, JSON.stringify({ [app.slug]: editKey }));
    await open();
    await chooseImage();
    act(() => button('Push new version').click());
    // No listing is chosen for them: the first in the list may be another app's.
    const listing = host.querySelector('select')!;
    expect(listing.value).toBe('');
    expect(button('Publish new version').disabled).toBe(true);
    expect(host.textContent).not.toContain('git push softn');
    act(() => { listing.value = app.slug; listing.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(button('Publish new version').disabled).toBe(false);
    expect(host.querySelector('img[alt="Thumbnail preview"]')).toBeNull();
    expect(host.textContent).not.toContain(editKey);
    expect(host.textContent).toContain('git push softn');
    await chooseImage();
    fetchMock.mockResolvedValueOnce(Response.json({ ok: true, app }));
    await act(async () => button('Update thumbnail only').click());
    expect(fetchMock.mock.calls[1][0]).toBe('/api/apps/test-app/thumbnail');
    expect([...fetchMock.mock.calls[1][1].body.keys()]).toEqual(['thumbnail']);
    expect(host.textContent).toContain('The app version is unchanged');
    await chooseImage('image/webp');
    fetchMock.mockResolvedValueOnce(Response.json({ ok: true, app: { ...app, version: 2 } }));
    await act(async () => button('Publish new version').click());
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
    expect(host.querySelector('img[alt="Thumbnail from manifest.json"]')?.getAttribute('src')).toMatch(/^data:image\/gif;base64,/);
    await chooseImage('image/svg+xml');
    expect(host.textContent).toContain('Choose a PNG');
    expect(button('Publish app').disabled).toBe(true);
    vi.mocked(createImageBitmap).mockRejectedValueOnce(new Error('invalid'));
    await chooseImage('image/jpeg');
    expect(host.textContent).toContain('Could not read this image');
    expect(button('Publish app').disabled).toBe(true);
    act(() => button('Clear selection').click());
    expect(button('Publish app').disabled).toBe(false);
    expect(host.querySelector('img[alt="Thumbnail from manifest.json"]')).toBeTruthy();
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
    expect(button('Publish app').disabled).toBe(true);
    await chooseImage('image/png');
    expect(button('Publish app').disabled).toBe(false);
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

    const submitBtn = [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === 'Publish app')!;
    expect(submitBtn).toBeDefined();
    expect(submitBtn.disabled).toBe(false);

    await act(async () => {
      submitBtn.click();
    });
    await settle();

    expect(host.textContent).toContain('Star Hopper is live!');
    expect(host.textContent).toContain('/app/star-hopper');
    expect(host.textContent).not.toContain(editKey);
    act(() => button('Reveal edit key').click());
    expect(host.textContent).toContain(editKey);
    expect(host.querySelector('pre')?.textContent).not.toContain(editKey);
    act(() => button('Hide key').click());
    expect(host.textContent).not.toContain(editKey);
    expect(savedEditorEditKeys()['star-hopper']).toBe(editKey);
    expect(localStorage.getItem(AUTHOR_STORAGE_KEY)).toBe('Alex');
    expect(JSON.parse(localStorage.getItem(EDIT_KEYS_STORAGE_KEY) ?? '{}')['star-hopper']).toBe(editKey);
    expect(onPublished).toHaveBeenCalledWith(expect.objectContaining({ slug: 'star-hopper', version: 1 }), false);

    // Close and re-open for the same projectKey: should default to "Push new version"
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

    const pushBtn = [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === 'Publish new version')!;
    expect(pushBtn).toBeDefined();
    expect(pushBtn.disabled).toBe(false);

    await act(async () => {
      pushBtn.click();
    });
    await settle();

    expect(host.textContent).toContain('Star Hopper v2 is live');
    expect(onPublished).toHaveBeenCalledWith(expect.objectContaining({ slug: 'star-hopper', version: 2 }), true);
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
    const submitBtn = [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === 'Publish app')!;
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
    act(() => button('Reveal edit key').click());
    expect(host.textContent).toContain(editKey);
    // Once it is up, Escape closes as before.
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('offers the standalone /publish fallback when the directory API is offline', async () => {
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    const onClose = vi.fn();
    const onOpenFull = vi.fn();
    const bytes = makeBundle({ name: 'Offline App' });

    act(() =>
      root.render(
        <PublishModal
          isOpen={true}
          onClose={onClose}
          projectName="Offline App"
          buildBundle={() => ({ bytes, fileName: 'offline.softn' })}
          onOpenFullPublishPage={onOpenFull}
        />,
      ),
    );
    await settle();

    expect(host.textContent).toContain('Directory API unavailable here');
    const fallbackBtn = [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) =>
      b.textContent?.includes('Open /publish page instead'),
    )!;
    expect(fallbackBtn).toBeDefined();
    act(() => fallbackBtn.click());
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onOpenFull).toHaveBeenCalledTimes(1);
  });
});
