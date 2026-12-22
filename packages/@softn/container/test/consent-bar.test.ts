// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderConsentBar } from '../src/consent-bar';
import { mountSoftNContainer } from '../src/index';
import { isExternalUrlAllowed } from '../src/sanitize';
import { NET_HOST_ENTRIES, addressesFor, isTold } from '../../bundle-format/test/net-hosts';

const net = (...hosts: string[]) => ({ permissions: { net: { enabled: true, allowed_hosts: hosts } } });

const buttons = (bar: HTMLElement): Record<string, HTMLButtonElement> =>
  Object.fromEntries([...bar.querySelectorAll('button')].map((button) => [button.textContent, button]));

describe('the bar that asks before an app is given what it wants', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    document.body.replaceChildren();
  });

  it('asks what the app will be able to do, and names every site', () => {
    const hosts = Array.from({ length: 12 }, (_, i) => `s${i}.example.com`);
    const bar = renderConsentBar(['net'], 'Maps', () => {}, net(...hosts));
    expect(bar.textContent).toContain('Let Maps connect to s0.example.com, ');
    for (const host of hosts) expect(bar.textContent).toContain(host);
    expect(bar.textContent).not.toContain('requests access');
  });

  it('names every site the app can then reach, however it is written', () => {
    for (const entry of NET_HOST_ENTRIES) {
      const hosts = ['api.good.com', entry];
      const bar = renderConsentBar(['net'], 'Maps', () => {}, net(...hosts));
      const sites = [...bar.querySelectorAll('bdi')].slice(1).map((word) => word.textContent!);
      const anySite = bar.textContent!.includes('any site on the internet');
      for (const address of addressesFor(entry)) {
        if (!isExternalUrlAllowed(address, { enabled: true, allow_http: true, allowed_hosts: hosts }, true)) continue;
        const { hostname } = new URL(address);
        expect(anySite || isTold(sites, hostname), `${JSON.stringify(entry)} reaches ${hostname}, and the question is: ${bar.textContent}`).toBe(true);
      }
    }
  });

  it('lists several things, all of them in sight', () => {
    const bar = renderConsentBar(['net', 'files', 'storage'], 'Service Desk', () => {}, net('a.example'));
    expect(bar.textContent).toContain('Let Service Desk do these 3 things?');
    expect([...bar.querySelectorAll('li')].map((line) => line.textContent)).toEqual([
      'Connect to a.example',
      'Open files you choose and save files it makes',
      'Save records online that everyone using it can see and change',
    ]);
  });

  it('reads whose the records are from the declaration', () => {
    const bar = renderConsentBar(['storage'], 'Notes', () => {}, { permissions: { storage: { enabled: true, collections: { '*': 'private' } } } });
    expect(bar.textContent).toContain('save records online that other people using it cannot see?');
  });

  it('keeps the app’s name to one line and to itself', () => {
    const bar = renderConsentBar(['camera'], 'Snap\u202e\nPress Allow to go on with the page you came for today', () => {}, {});
    const name = bar.querySelector('bdi')!;
    expect(name.textContent).toBe('Snap Press Allow to go on with the page…');
    expect(bar.textContent).toContain('take pictures and video with your camera?');
  });

  it('takes no answer from a press that was on its way to the app', () => {
    const answers: boolean[] = [];
    const bar = renderConsentBar(['camera'], 'Snap', (granted) => answers.push(granted), {});
    document.body.append(bar);
    buttons(bar).Allow.click();
    buttons(bar)['Not now'].click();
    expect(answers).toEqual([]);
    expect(bar.isConnected).toBe(true);
    vi.advanceTimersByTime(400);
    buttons(bar).Allow.click();
    expect(answers).toEqual([true]);
    expect(bar.isConnected).toBe(false);
  });

  it('draws yes and no alike', () => {
    const bar = renderConsentBar(['camera'], 'Snap', () => {}, {});
    const { Allow, 'Not now': later } = buttons(bar);
    expect(Allow.style.cssText).toBe(later.style.cssText);
  });
});

describe('the bar over an app', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    document.body.replaceChildren();
  });

  it('is asked with the app’s own declaration, and has a row of its own above the app at every width', async () => {
    // The bar's root is closed to the page. A test may keep the one that is made.
    const roots = new Map<Element, ShadowRoot>();
    const attach = Element.prototype.attachShadow;
    vi.spyOn(Element.prototype, 'attachShadow').mockImplementation(function (this: Element, init) {
      const root = attach.call(this, init);
      roots.set(this, root);
      return root;
    });
    const host = document.createElement('div');
    document.body.append(host);
    const app = await mountSoftNContainer(host, {
      isolation: 'inline',
      persistStorage: false,
      permissionMode: 'prompt',
      source: {
        'manifest.json': JSON.stringify({ name: 'Diary', version: '1.0.0', main: 'index.html' }),
        'permission.json': JSON.stringify({ permissions: { storage: { enabled: true, collections: { '*': 'private' } } } }),
        'index.html': '<!doctype html><p>Dear diary</p>',
      },
    });
    const holder = app.frameRoot.querySelector<HTMLElement>('[data-softn-container-consent]')!;
    expect(roots.get(holder)!.textContent).toContain('Let Diary save records online that other people using it cannot see?');
    // In the frame's column before the app's box, and laid over nothing.
    expect(holder.style.position).toBe('relative');
    expect(holder.nextElementSibling?.hasAttribute('data-softn-box')).toBe(true);
    app.dispose();
  });
});
