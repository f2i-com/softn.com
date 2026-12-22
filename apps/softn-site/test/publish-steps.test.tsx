/**
 * The publish page asks for a file first, and for the listing once there is
 * one: an empty form with a grey Publish and no reason beside it was the
 * first thing on the page. What an editor sends with the file (a picture of
 * the app, and which app it is a copy of) is shown, sent and can be removed,
 * and leaves with the file it came with.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { strToU8, zipSync } from 'fflate';
import type { AppDetail, Category, Published, PublishFields } from '../src/lib/api';

const { getApp, getCategories, publish, suggestCategory, takeBundleHandoff } = vi.hoisted(() => ({
  getApp: vi.fn(),
  getCategories: vi.fn(),
  publish: vi.fn(),
  suggestCategory: vi.fn(),
  takeBundleHandoff: vi.fn(),
}));
vi.mock('../src/lib/api', async () => ({
  ...(await vi.importActual<typeof import('../src/lib/api')>('../src/lib/api')),
  getApp,
  getCategories,
  publish,
  suggestCategory,
}));
vi.mock('../src/lib/handoff', async () => ({
  ...(await vi.importActual<typeof import('../src/lib/handoff')>('../src/lib/handoff')),
  takeBundleHandoff,
}));

import { PublishPage } from '../src/pages/PublishPage';
import { slugTyped } from '../src/components/publish/YourApps';
import { ApiError } from '../src/lib/api';
import { useRoute } from '../src/lib/router';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const CATEGORIES = [
  { id: 'games', name: 'Games', emoji: '🎮', description: '', apps: 1, suggested: false, status: 'approved' },
  { id: 'tools', name: 'Tools', emoji: '🛠️', description: '', apps: 1, suggested: false, status: 'approved' },
] as Category[];

/** The smallest PNG header a listing picture is recognised by: 640 by 400. */
const PICTURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 2, 128, 0, 0, 1, 144, 8, 6, 0, 0, 0]);

const bytesOf = (name: string, extra: Record<string, unknown> = {}) =>
  zipSync({
    'manifest.json': strToU8(JSON.stringify({ name, version: '1.0.0', description: `${name} does things`, main: 'ui/main.ui', ...extra }), true),
    'ui/main.ui': strToU8('<App/>', true),
  });
const file = (name: string, extra?: Record<string, unknown>) => new File([bytesOf(name, extra) as BlobPart], `${name.toLowerCase()}.softn`, { type: 'application/zip' });
const app = (slug: string, name: string) =>
  ({ slug, name, category: 'games', tags: [], urls: { page: `/app/${slug}`, studio: `/studio/?open=/api/apps/${slug}/bundle`, builder: `/builder/?open=/api/apps/${slug}/bundle` } }) as unknown as AppDetail;

function Harness(): React.ReactElement {
  return <PublishPage route={useRoute()} categories={CATEGORIES} onCategories={() => {}} categoriesError={null} onRetryCategories={() => {}} />;
}

let container: HTMLElement;
let root: Root;
const settle = async () => {
  for (let i = 0; i < 8; i++) await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))));
};
const mount = async (path = '/publish') => {
  window.history.replaceState({}, '', path);
  act(() => root.render(<Harness />));
  await settle();
};
const pick = async (...files: File[]) => {
  const input = container.querySelector<HTMLInputElement>('.dropzone input[type="file"]')!;
  Object.defineProperty(input, 'files', { value: files, configurable: true });
  act(() => void input.dispatchEvent(new Event('change', { bubbles: true })));
  await settle();
};
const button = (text: string) => [...container.querySelectorAll('button')].find((b) => b.textContent === text)!;
const press = async (text: string) => {
  await act(async () => button(text).click());
  await settle();
};
const form = () => container.querySelector<HTMLFormElement>('form.publish-form');
const nameField = () => container.querySelector<HTMLInputElement>('input[placeholder="What it is called"]')!;
const reason = () => container.querySelector('.publish-missing')?.textContent;
const submit = () => container.querySelector<HTMLButtonElement>('form.publish-form button[type="submit"]')!;
const choose = (label: string) => act(() => [...container.querySelectorAll('.publish-choice-chips label')].find((l) => l.textContent?.includes(label))!.querySelector('input')!.click());
const sent = () => publish.mock.calls.at(-1)![0] as PublishFields;

/** The page as Agent opens it, with `extras` beside the file. */
const handedOver = async (extras: { picture?: Uint8Array; remixOf?: string }) => {
  takeBundleHandoff.mockResolvedValue({ ok: true, handoff: { id: 'abcdefghijklmnop', bytes: bytesOf('Peeler', { category: 'games' }), name: 'Peeler', from: 'studio', to: 'publish', digest: '', stagedAt: Date.now(), ...extras } });
  await mount('/publish?from=handoff&handoff=abcdefghijklmnop');
};

beforeEach(() => {
  localStorage.clear();
  for (const mock of [getApp, getCategories, publish, suggestCategory, takeBundleHandoff]) mock.mockReset();
  getApp.mockImplementation(async (slug: string) => app(slug, 'Potato Peeler'));
  publish.mockResolvedValue({ app: { slug: 'peeler', name: 'Peeler', category: 'games', urls: { page: '/app/peeler', run: '/play/peeler' } }, editKey: 'a'.repeat(40), page: '/app/peeler' } as unknown as Published);
  window.scrollTo = vi.fn() as unknown as typeof window.scrollTo;
  URL.createObjectURL = vi.fn(() => 'blob:picture');
  URL.revokeObjectURL = vi.fn();
  Object.defineProperty(File.prototype, 'arrayBuffer', {
    configurable: true,
    writable: true,
    value(this: File) {
      return new Promise<ArrayBuffer>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result as ArrayBuffer);
        reader.onerror = () => reject(reader.error);
        reader.readAsArrayBuffer(this);
      });
    },
  });
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  delete (File.prototype as unknown as { arrayBuffer?: unknown }).arrayBuffer;
  window.history.replaceState({}, '', '/');
});

describe('the file comes first', () => {
  it('starts with the drop area, one line for who has no file, and no form', async () => {
    await mount();
    expect(form()).toBeNull();
    expect(container.querySelector('.publish-preview')).toBeNull();
    expect(container.querySelector('.publish-nofile')?.textContent).toContain('No file yet? Make one in Agent, Builder or Game Studio.');
    // Nothing stands between the heading and the drop area but its line.
    expect(container.querySelector('.publish-top')!.children[2].className).toContain('dropzone');
    expect(container.querySelector<HTMLDetailsElement>('.publish-ways')!.open).toBe(false);
  });

  it('shows the listing once a file is read, filled in from it, and keeps it while another is read', async () => {
    await mount();
    await pick(file('Snake'));
    expect(nameField().value).toBe('Snake');
    expect(container.querySelector('.publish-preview')?.textContent).toContain('Snake does things');
    expect(container.querySelector('.publish-preview')?.textContent).toContain('Asks for no permissions.');
    await pick(new File(['not a zip'], 'broken.softn'));
    expect(nameField().value).toBe('Snake');
    expect(reason()).toBe('This file cannot be published. Choose another.');
  });

  it('says what is wrong with a file nobody can publish, once, and shows no form for it', async () => {
    await mount();
    await pick(new File(['not a zip'], 'broken.softn'));
    expect(form()).toBeNull();
    expect(container.querySelectorAll('.form-error')).toHaveLength(1);
    expect(container.querySelector('.prepublish')).toBeNull();
  });

  it('opens by hand, with the first field ready to type in', async () => {
    await mount();
    await press('Fill in by hand');
    expect(document.activeElement).toBe(nameField());
    expect(button('Fill in by hand')).toBeUndefined();
  });

  it('opens straight for a remix, whose links to the editors carry what it is a copy of', async () => {
    await mount('/publish?remix=potato-peeler');
    expect(form()).not.toBeNull();
    expect(container.querySelector('h1')?.textContent).toBe('Publish a remix of Potato Peeler');
    const links = [...container.querySelectorAll('.publish-nofile a')].map((a) => a.getAttribute('href'));
    expect(links).toEqual(['/studio/?open=/api/apps/potato-peeler/bundle&remix=potato-peeler', '/builder/?open=/api/apps/potato-peeler/bundle&remix=potato-peeler']);
  });
});

describe('an app published before', () => {
  const opened = () => container.querySelector<HTMLDetailsElement>('.use-key')!;
  const typeIn = (input: HTMLInputElement, text: string) => act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });

  it('is one line under the drop area for a browser that holds no key, and leads to its update page', async () => {
    // Which page it leads to is the point here, not what that page shows.
    getApp.mockReturnValue(new Promise(() => {}));
    await mount();
    expect(opened().open).toBe(false);
    expect(opened().closest('.publish-top')).not.toBeNull();
    expect(opened().querySelector('summary')?.textContent).toBe('Changing an app you published? Use its edit key');
    expect(container.querySelector('.publish-yours')).toBeNull();
    typeIn(opened().querySelector<HTMLInputElement>('input[type="text"]')!, 'https://softn.com/app/snake');
    await press('Continue');
    expect(window.location.search).toBe('?update=snake');
  });

  it('is the list as soon as a key is there, restored ones included, with the focus on it', async () => {
    await mount();
    const backup = opened().querySelector<HTMLInputElement>('input[type="file"]')!;
    const text = JSON.stringify({ format: 'softn-edit-keys', version: 1, keys: { snake: 'a'.repeat(40) } });
    const chosen = new File([text], 'keys.json');
    chosen.text = async () => text;
    Object.defineProperty(backup, 'files', { value: [chosen], configurable: true });
    act(() => void backup.dispatchEvent(new Event('change', { bubbles: true })));
    await settle();
    expect(opened()).toBeNull();
    expect(container.querySelector('.publish-yours h2')?.textContent).toBe('Your apps');
    expect(document.activeElement).toBe(container.querySelector('.publish-yours'));
  });
});

describe('what Publish is waiting for', () => {
  it('is said beside it, one thing at a time, until there is nothing left', async () => {
    await mount();
    await press('Fill in by hand');
    expect([submit().disabled, reason()]).toEqual([true, 'Choose a .softn file to publish.']);
    await pick(file('Snake'));
    expect([submit().disabled, reason()]).toEqual([true, 'Choose a category to publish.']);
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    act(() => {
      setter.call(nameField(), ' ');
      nameField().dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(reason()).toBe('Give it a name to publish.');
    act(() => {
      setter.call(nameField(), 'Snake');
      nameField().dispatchEvent(new Event('input', { bubbles: true }));
    });
    choose('Tools');
    expect([submit().disabled, reason()]).toEqual([false, '']);
    // The list a phone shows is hidden here: were it `required`, the browser would refuse to send the form and could not say why.
    expect(container.querySelector('form.publish-form :is(select, input)[required]')).toBeNull();
  });

  it('does not publish on Enter in the fields for suggesting a category', async () => {
    suggestCategory.mockResolvedValue({ id: 'toys', slug: 'toys', name: 'Toys', emoji: '', description: '', apps: 0, suggested: true, status: 'suggested' });
    getCategories.mockResolvedValue([]);
    await mount();
    await pick(file('Snake', { category: 'games' }));
    await press('None of these fit? Suggest a category');
    const field = container.querySelector<HTMLInputElement>('.suggest input[type="text"]')!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    act(() => {
      setter.call(field, 'Toys');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    await act(async () => void field.dispatchEvent(enter));
    await settle();
    // Unprevented, the browser goes on to send the form the field is in.
    expect(enter.defaultPrevented).toBe(true);
    expect(suggestCategory).toHaveBeenCalledTimes(1);
    // Three words about it, and no picture sign: nothing here draws one.
    expect(suggestCategory).toHaveBeenCalledWith('Toys', '', undefined);
    expect(publish).not.toHaveBeenCalled();
  });
});

describe('what an editor sends with the file', () => {
  it('is shown and sent: the picture as it came, and the app it is a copy of', async () => {
    await handedOver({ picture: PICTURE, remixOf: 'potato-peeler' });
    expect(container.querySelector('.publish-preview img')?.getAttribute('src')).toBe('blob:picture');
    expect(container.querySelector('.publish-picture')?.textContent).toContain('This picture came with the app from Agent.');
    expect(container.querySelector('.publish-credit')?.textContent).toContain('Remix of Potato Peeler');
    await act(async () => submit().click());
    await settle();
    expect(sent()).toMatchObject({ name: 'Peeler', parent: 'potato-peeler' });
    expect([sent().thumbnail?.type, sent().thumbnail?.size]).toEqual(['image/png', PICTURE.length]);
  });

  it('can be taken off, each on its own', async () => {
    await handedOver({ picture: PICTURE, remixOf: 'potato-peeler' });
    await press('Remove picture');
    expect(container.querySelector('.publish-preview img')).toBeNull();
    expect(document.activeElement?.textContent).toBe('Choose a picture');
    expect(container.querySelector('.publish-credit')).not.toBeNull();
    await press('Remove credit');
    expect(container.querySelector('.publish-credit')).toBeNull();
    expect(container.querySelector('h1')?.textContent).toBe('Publish an app');
    await act(async () => submit().click());
    await settle();
    expect(sent()).toMatchObject({ parent: undefined, thumbnail: null });
  });

  it('leaves with the file it came with', async () => {
    await handedOver({ picture: PICTURE, remixOf: 'potato-peeler' });
    await pick(file('Snake', { category: 'games' }));
    expect(container.querySelector('.publish-preview img')).toBeNull();
    expect(container.querySelector('.publish-credit')).toBeNull();
    await act(async () => submit().click());
    await settle();
    expect(sent()).toMatchObject({ name: 'Snake', parent: undefined, thumbnail: null });
  });

  it('credits no app the directory does not have: it would refuse the whole thing', async () => {
    getApp.mockRejectedValue(new ApiError(404, 'No such app.'));
    await handedOver({ remixOf: 'unpublished-since' });
    expect(container.querySelector('.publish-credit')).toBeNull();
    expect(form()?.textContent).toContain('is not in the directory any more, so it cannot be credited');
    await act(async () => submit().click());
    await settle();
    expect(sent().parent).toBeUndefined();
  });

  it('keeps the credit when the lookup only failed', async () => {
    getApp.mockRejectedValue(new ApiError(500, 'The directory answered 500.'));
    await handedOver({ remixOf: 'potato-peeler' });
    expect(container.querySelector('.publish-credit')?.textContent).toContain('Remix of potato-peeler');
    await act(async () => submit().click());
    await settle();
    expect(sent().parent).toBe('potato-peeler');
  });
});

describe('from one step to the next', () => {
  const heading = () => container.querySelector('h1')!;

  it('goes on from the new heading, since the button that was pressed is gone', async () => {
    await mount();
    await pick(file('Peeler', { category: 'games' }));
    act(() => submit().focus());
    await act(async () => submit().click());
    await settle();
    expect(heading().textContent).toBe('Peeler is published.');
    expect(document.activeElement).toBe(heading());
    await act(async () => [...container.querySelectorAll('a')].find((a) => a.textContent === 'Publish another')!.click());
    await settle();
    expect(heading().textContent).toBe('Publish an app');
    expect(document.activeElement).toBe(heading());
  });

  it('does the same for several files', async () => {
    await mount();
    await pick(file('Peeler'), file('Snake'));
    expect(heading().textContent).toBe('Publish 2 apps');
    expect(document.activeElement).toBe(heading());
    choose('Tools');
    act(() => submit().focus());
    await act(async () => submit().click());
    await settle();
    expect(heading().textContent).toBe('2 apps are published.');
    expect(document.activeElement).toBe(heading());
  });

  it('says of files none of which could be read that nothing was published, and nothing about keys', async () => {
    await mount();
    await pick(new File(['no'], 'a.softn'), new File(['no'], 'b.softn'));
    expect(heading().textContent).toBe('Nothing was published.');
    expect(container.querySelector('.band-sub')?.textContent).toBe('Each row says why.');
  });
});

describe('the address of an app already published', () => {
  it.each([
    ['my-app', 'my-app'],
    ['/app/my-app/', 'my-app'],
    ['app/my-app', 'my-app'],
    ['https://softn.com/app/my-app?from=mail#comments', 'my-app'],
    ['https://softn.com/play/my-app', 'my-app'],
    ['  My Notes ', 'My Notes'],
    ['/', ''],
  ])('%s', (typed, slug) => expect(slugTyped(typed)).toBe(slug));
});
