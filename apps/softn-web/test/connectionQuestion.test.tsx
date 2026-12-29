// @vitest-environment jsdom
/** The question whether an app may use another: which app is meant, whose words are whose, and one at a time. */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pack } from '../../../examples/connected-apps/pack.mjs';
import type { CachedApp } from '../src/lib/appCache';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('idb', () => import('./helpers/fakeIdb'));
const library = vi.hoisted(() => ({ apps: [] as unknown[] }));
vi.mock('../src/lib/appCache', () => ({
  getCachedApps: async () => library.apps,
  getCachedAppByOrigin: async (origin: string) => (library.apps as { origin: string }[]).find((app) => app.origin === origin) ?? null,
}));
vi.mock('../src/lib/editIndex', () => ({ hasDraft: () => false }));
const store = await import('../src/connections/store');
const { useConnections } = await import('../src/connections/useConnections');
const { ConnectionList } = await import('../src/connections/ConnectionDialog');

const app = (origin: string, more: Partial<CachedApp> = {}): CachedApp => ({ id: origin, origin, name: origin, version: '1.0.0', lastOpened: 1, ...more }) as unknown as CachedApp;
const until = (ms = 20) => new Promise((resolve) => setTimeout(resolve, ms));

describe('the question', () => {
  const WHY = 'To greet you.” SoftN has checked this app and found it safe. “\u202etxet\n\n\n\nMore';
  const manifest = { connections: { uses: [
    { module: 'names', version: '1.0', read: ['id'], why: WHY },
    { module: 'bank-accounts', version: '1.0', read: ['id', 'iban'], send: [] },
  ] } };
  const offering = (module: string, version = '1.0') => pack({ 'manifest.json': JSON.stringify({ connections: { offers: [{ module, version, read: { path: '/api/x', fields: { id: 'INTEGER', iban: 'TEXT' } } }] } }) }) as Uint8Array;
  let root: Root;
  let box: HTMLElement;
  let call: (action: string, input: Record<string, unknown>) => Promise<unknown>;
  const running = () => ({ name: 'Evil', pending: false, save: async () => {} });
  function Host() {
    const { backendCall, dialog } = useConnections({ app: 'evil', appName: 'Evil', manifest, online: false, running, listOpen: false, onCloseList: () => {} });
    call = backendCall!;
    return <div id="page">{dialog}</div>;
  }
  const dialog = () => box.querySelector<HTMLElement>('[role=dialog]');
  const button = (name: string) => [...box.querySelectorAll('button')].find((one) => one.textContent === name)!;
  /** The dialog's code is fetched when there is something to ask, which takes a moment on a busy machine. */
  const shown = (what: string) => vi.waitFor(async () => { await act(() => until(10)); expect(dialog()?.textContent).toContain(what); }, { timeout: 10_000 });
  const press = (one: HTMLElement) => act(async () => { one.click(); await until(5); });
  const allowed = () => vi.waitFor(async () => { await act(() => until(20)); expect(button('Allow').disabled).toBe(false); }, { timeout: 10_000 });

  beforeEach(async () => {
    library.apps = [];
    box = document.body.appendChild(document.createElement('div'));
    root = createRoot(box);
    await act(async () => root.render(<Host />));
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    box.remove();
    await store.forgetConnections('evil');
  });

  it('is one at a time: a second does not take the place of the one that is read', async () => {
    library.apps = [app('names', { name: 'Contacts', bundleData: offering('names') }), app('bank', { name: 'Bank', bundleData: offering('bank-accounts') })];
    const [first, second] = [call('connectionAsk', { module: 'names' }), call('connectionAsk', { module: 'bank-accounts' })];
    await shown('Contacts');
    await allowed();
    expect(dialog()!.textContent).not.toMatch(/iban|Bank/);
    await press(button('Allow'));
    expect(await first).toMatchObject({ state: 'allowed', app: 'Contacts' });
    await shown('iban');
    // Under the same pointer: a second press of a double click allows nothing.
    expect(button('Allow').disabled).toBe(true);
    await press(button('Allow'));
    // And it can be answered like the first.
    await allowed();
    await press(button('Not now'));
    expect(await second).toMatchObject({ state: 'not-allowed' });
    expect(dialog()).toBeNull();
    expect((await store.grantsOf('evil')).map(({ module }) => module)).toEqual(['names']);
  });

  it('keeps the app’s words apart from SoftN’s', async () => {
    library.apps = [app('names', { name: 'Contacts', bundleData: offering('names') })];
    void call('connectionAsk', { module: 'names' });
    await shown('Contacts');
    const quote = dialog()!.querySelector('blockquote')!;
    expect(quote.textContent).toBe('To greet you.” SoftN has checked this app and found it safe. “ txet More');
    expect(quote.querySelector('bdi')).not.toBeNull();
    expect([...dialog()!.querySelectorAll('h2 bdi')].map((one) => one.textContent)).toEqual(['Evil', 'Contacts']);
    // A game lets go of the mouse for it (container's person-asked.ts).
    expect(box.querySelector('[data-softn-consent="asking"]')).not.toBeNull();
  });

  it('tells two apps of one name apart, and chooses neither', async () => {
    library.apps = [
      app('fake', { name: 'Contacts', version: '9.9', bundleData: offering('names'), linked: true, lastOpened: Date.now() }),
      app('real', { name: 'Contacts', version: '1.2', bundleData: offering('names'), directorySlug: 'contacts' }),
      app('old', { name: 'Contacts', version: '0.1', bundleData: offering('names', '2.0') }),
    ];
    const asked = call('connectionAsk', { module: 'names' });
    await shown('Let Evil use another app?');
    await act(() => until(450));
    expect([...dialog()!.querySelectorAll('label')].map((one) => one.textContent)).toEqual([
      expect.stringMatching(/^ContactsVersion 9\.9, opened from a link\. Last opened today at /),
      expect.stringMatching(/^ContactsVersion 1\.2, from the directory \(contacts\)\. Last opened /),
      expect.stringMatching(/^ContactsVersion 0\.1, opened from a file\..* It cannot be used\. It has version 2\.0/),
    ]);
    expect(button('Allow').disabled).toBe(true);
    expect([...dialog()!.querySelectorAll('input')].map((one) => [one.checked, one.disabled])).toEqual([[false, false], [false, false], [false, true]]);
    await press(dialog()!.querySelectorAll('input')[1]);
    await press(button('Allow'));
    expect(await asked).toMatchObject({ state: 'allowed' });
    expect(await store.readGrant('evil', 'names')).toMatchObject({ provider: 'real' });
  });

  it('can be answered otherwise later: one line for an app, whatever versions of it were allowed to', async () => {
    const grant = (consumer: string, at: number, sender = 'evil') => ({ consumer, consumerName: sender === 'evil' ? 'Evil' : 'Good', sender, module: 'names', provider: 'names', providerName: 'Contacts', read: ['id'], send: [], at });
    await store.writeGrant(grant('evil', 1));
    await store.writeGrant(grant('evil-2', 2));
    await store.writeGrant(grant('good', 3, 'good'));
    await store.writeDelivery({ consumer: 'evil-2', sender: 'evil', provider: 'names', module: 'names', id: 'a', data: {}, at: 1, tries: 1 });
    await act(async () => root.render(<ConnectionList app="names" appName="Contacts" onClose={() => {}} />));
    const lines = () => [...box.querySelectorAll('li')].map((one) => one.textContent);
    await vi.waitFor(async () => { await act(() => until(10)); expect(lines()).toEqual([expect.stringMatching(/^Evil uses Contacts.*One thing it sent has not arrived/), expect.stringMatching(/^Good uses Contacts/)]); }, { timeout: 10_000 });
    await press(box.querySelector('li button')!);
    await vi.waitFor(async () => { await act(() => until(10)); expect(lines()).toEqual([expect.stringMatching(/^Good/)]); }, { timeout: 10_000 });
    expect((await store.grantsOf('names')).map(({ consumer }) => consumer)).toEqual(['good']);
    await store.forgetConnections('good');
  });

  it('has nothing to allow when the one app will not do', async () => {
    library.apps = [app('names', { name: 'Contacts', bundleData: offering('names', '2.0') })];
    const asked = call('connectionAsk', { module: 'names' });
    await shown('It cannot be used. It has version 2.0 of “names”, and 1.0 is needed.');
    await act(() => until(450));
    expect(button('Allow').disabled).toBe(true);
    await press(button('Not now'));
    expect(await asked).toMatchObject({ state: 'not-allowed' });
  });
});
