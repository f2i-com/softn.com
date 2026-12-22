// @vitest-environment jsdom
/**
 * The consent bar the React hosts share: what it asks, where focus goes, and
 * that a press meant for the app is no answer. The words of the question are
 * bundle-format's (test/permission-ask.test.ts); the grant rules are pinned by
 * the hosts' own tests (apps/softn-web, apps/softn-loader, single-shell).
 */
import { act, useRef, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PermissionBar, DESKTOP_WORDING } from '../src/PermissionBar';
import { PermissionSlot } from '../src/permissionSlot';
import { declarationKey, diffCapabilities, grantCovers, grantKey, grantRecord, hasSavedGrant, saveGrant } from '../src/consent';
import { describeNetDestination } from '@softn/core/web-host';
import { NET_HOST_ENTRIES, addressesFor, isTold } from '../../bundle-format/test/net-hosts';

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const config = { permissions: { net: { enabled: true } } };

/** A host: an app with a text field, and the bar above it until Allow. */
function Host({ onAllowed }: { onAllowed?: () => void }) {
  const [pending, setPending] = useState(true);
  const appRoot = useRef<HTMLDivElement>(null);
  return (
    <div ref={appRoot} tabIndex={-1} data-testid="app-root">
      {pending && (
        <PermissionBar
          appName="Notes"
          config={config}
          capabilities={['net']}
          appRootRef={appRoot}
          onAllow={() => {
            setPending(false);
            onAllowed?.();
          }}
        />
      )}
      <input aria-label="Title" defaultValue="hello world" />
      <button type="button">Other</button>
    </div>
  );
}

/** The moment a new question takes no yes in, over. */
const settle = (): void => act(() => { vi.advanceTimersByTime(400); });

function button(text: string): HTMLButtonElement {
  const found = [...host.querySelectorAll('button')].find((b) => b.textContent === text);
  if (!found) throw new Error(`no button "${text}"`);
  return found;
}

/** Press Details, and wait for the dialog to be fetched. */
const openDetails = (): Promise<void> =>
  act(async () => {
    button('Details').click();
    await import('../src/PermissionPrompt');
  });

describe('PermissionBar', () => {
  it('takes no focus on arrival', () => {
    act(() => root.render(<Host />));
    expect(document.activeElement).toBe(document.body);
  });

  it('puts focus back in the field the app had, caret included, after Allow', () => {
    act(() => root.render(<Host />));
    const input = host.querySelector('input')!;
    act(() => input.focus());
    input.setSelectionRange(3, 5);
    settle();
    act(() => button('Allow').focus());
    act(() => button('Allow').click());
    expect(host.querySelector('.softn-consent-bar')).toBeNull();
    expect(document.activeElement).toBe(input);
    expect([input.selectionStart, input.selectionEnd]).toEqual([3, 5]);
  });

  it('falls back to the app root, not <body>, when nothing in the app had focus', () => {
    act(() => root.render(<Host />));
    settle();
    act(() => button('Allow').focus());
    act(() => button('Allow').click());
    expect(document.activeElement).toBe(host.querySelector('[data-testid="app-root"]'));
  });

  it('moves no focus when it goes away for any reason other than Allow', () => {
    act(() => root.render(<Host />));
    const other = button('Other');
    act(() => other.focus());
    act(() => root.render(<div />));
    expect(document.activeElement).toBe(document.body);
  });

  it('asks what the app will be able to do, by the app’s name', () => {
    act(() => root.render(<Host />));
    const bar = host.querySelector('.softn-consent-bar')!;
    expect(bar.textContent).toContain('Let Notes connect to any site on the internet?');
    expect(bar.querySelector('bdi')?.textContent).toBe('Notes');
  });

  it('lists several things, with every site it names', () => {
    const hosts = Array.from({ length: 9 }, (_, i) => `s${i}.example.com`);
    act(() =>
      root.render(
        <PermissionBar appName="Service Desk" config={{ permissions: { net: { enabled: true, allowed_hosts: hosts }, files: { enabled: true } } }} capabilities={['net', 'files']} onAllow={() => {}} />,
      ),
    );
    expect(host.textContent).toContain('Let Service Desk do these 2 things?');
    const lines = [...host.querySelectorAll('.softn-consent-items li')].map((line) => line.textContent ?? '');
    expect(lines).toHaveLength(2);
    for (const name of hosts) expect(lines[0]).toContain(name);
    expect(lines[1]).toBe('Open files you choose and save files it makes');
  });

  it('names every site the app can then reach, however it is written', () => {
    for (const entry of NET_HOST_ENTRIES) {
      const net = { enabled: true, allow_http: true, allowed_hosts: ['api.good.com', entry] };
      act(() => root.render(<PermissionBar appName="Notes" config={{ permissions: { net } }} capabilities={['net']} onAllow={() => {}} />));
      const question = host.querySelector('.softn-consent-msg')!;
      const sites = [...question.querySelectorAll('bdi')].slice(1).map((word) => word.textContent!);
      const anySite = question.textContent!.includes('any site on the internet');
      for (const address of addressesFor(entry)) {
        if (!describeNetDestination(address, net).allowed) continue;
        const { hostname } = new URL(address);
        expect(anySite || isTold(sites, hostname), `${JSON.stringify(entry)} reaches ${hostname}, and the question is: ${question.textContent}`).toBe(true);
      }
    }
  });

  it('takes no yes from a press that was on its way to the app', () => {
    const allowed = vi.fn();
    act(() => root.render(<Host onAllowed={allowed} />));
    act(() => button('Allow').click());
    expect(allowed).not.toHaveBeenCalled();
    settle();
    act(() => button('Allow').click());
    expect(allowed).toHaveBeenCalledOnce();
  });

  it('is as new when it is brought back, and holds its yes again', () => {
    const allowed = vi.fn();
    act(() => root.render(<Host onAllowed={allowed} />));
    settle();
    act(() => button('Not now').click());
    act(() => button('Review permissions').click());
    act(() => button('Allow').click());
    expect(allowed).not.toHaveBeenCalled();
  });

  it('puts its mark in the host’s own bar, and its way back there after Not now', () => {
    const slot = document.createElement('span');
    document.body.append(slot);
    const show = (to: Element | null, away = false) =>
      act(() => root.render(<PermissionSlot.Provider value={to}><PermissionBar appName="Notes" config={config} capabilities={['net']} onAllow={() => {}} offScreen={away} /></PermissionSlot.Provider>));
    show(slot);
    expect(slot.querySelector('button')?.getAttribute('aria-label')).toBe('Permission request');
    act(() => slot.querySelector('button')!.click());
    expect(document.activeElement).toBe(button('Not now'));
    act(() => button('Not now').click());
    // No strip takes a row from the app.
    expect(host.querySelector('.softn-consent-bar, .softn-consent-chip-strip')).toBeNull();
    expect(slot.querySelector('button')?.getAttribute('aria-label')).toBe('Review permissions');
    expect(document.activeElement).toBe(slot.querySelector('button'));
    // The host's bar folded away takes the way back with it: the strip is there instead.
    show(null);
    expect(host.querySelector('.softn-consent-chip-strip')).not.toBeNull();
    show(slot);
    act(() => slot.querySelector('button')!.click());
    expect(host.querySelector('.softn-consent-bar')).not.toBeNull();
    // An app that is not the one under the host's bar puts nothing in it.
    show(slot, true);
    expect(slot.childElementCount).toBe(0);
    slot.remove();
  });

  it('folds to a labelled strip on Not now, and back', () => {
    act(() => root.render(<Host />));
    act(() => button('Not now').click());
    expect(host.querySelector('.softn-consent-bar')).toBeNull();
    const chip = button('Review permissions');
    expect(document.activeElement).toBe(chip);
    act(() => chip.click());
    expect(host.querySelector('.softn-consent-bar')).not.toBeNull();
    expect(document.activeElement).toBe(button('Not now'));
  });

  it('opens the detail dialog with focus on Not now, and Allow there grants and returns focus', async () => {
    const allowed = vi.fn();
    act(() => root.render(<Host onAllowed={allowed} />));
    await openDetails();
    const dialog = host.querySelector('[role="dialog"]')!;
    expect(dialog).not.toBeNull();
    expect(dialog.textContent).toContain('Send data to other sites and get data from them.');
    expect(document.activeElement?.textContent).toBe('Not now');
    const allow = [...dialog.querySelectorAll('button')].find((b) => b.textContent === 'Allow')!;
    act(() => allow.click());
    expect(allowed).toHaveBeenCalledOnce();
    expect(host.querySelector('[role="dialog"]')).toBeNull();
    expect(document.activeElement).toBe(host.querySelector('[data-testid="app-root"]'));
  });

  it('opens no dialog over the app when Not now was pressed before it had loaded', async () => {
    act(() => root.render(<Host />));
    await act(async () => {
      button('Details').click();
      button('Not now').click();
      await import('../src/PermissionPrompt');
    });
    expect(host.querySelector('[role="dialog"]')).toBeNull();
  });

  it('says so when the details cannot be loaded, and still takes an answer', async () => {
    vi.resetModules();
    vi.doMock('../src/PermissionPrompt', () => { throw new Error('offline'); });
    try {
      const { PermissionBar: Bar } = await import('../src/PermissionBar');
      const allowed = vi.fn();
      act(() => root.render(<Bar appName="Notes" config={{ permissions: { net: { enabled: true } } }} capabilities={['net']} onAllow={allowed} />));
      await act(async () => {
        button('Details').click();
        await import('../src/PermissionPrompt').catch(() => {});
      });
      expect(host.querySelector('[role="dialog"]')).toBeNull();
      expect(host.textContent).toContain('The details could not be loaded. Check your connection and try again.');
      settle();
      act(() => button('Allow').click());
      expect(allowed).toHaveBeenCalledOnce();
    } finally {
      vi.doUnmock('../src/PermissionPrompt');
      vi.resetModules();
    }
  });

  it('leaves the keyboard to the app on screen while its tab is hidden', async () => {
    // A runtime keeps a tab it is not showing mounted under display: none.
    // The detail dialog left open there took the next Escape on the page, and
    // the app being looked at never saw it.
    act(() => root.render(<Host />));
    await openDetails();
    host.style.display = 'none';
    const other = document.createElement('button');
    document.body.append(other);
    other.focus();
    const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    act(() => other.dispatchEvent(escape));
    expect(escape.defaultPrevented).toBe(false);
    expect(host.querySelector('[role="dialog"]')).not.toBeNull();
    other.remove();
  });

  it("speaks the host's words where they differ", async () => {
    act(() =>
      root.render(
        <PermissionBar
          appName="Notes"
          config={{ permissions: { storage: { enabled: true }, camera: { enabled: true } } }}
          capabilities={['storage', 'camera']}
          wording={DESKTOP_WORDING}
          onAllow={() => {}}
        />,
      ),
    );
    expect(host.textContent).toContain('Save records online that everyone using it can see and change');
    expect(host.textContent).not.toContain('on this site');
    await openDetails();
    expect(host.textContent).toContain('Your system may ask you separately');
    expect(host.textContent).not.toContain('Your browser');
  });

  it('says what an update newly asks for', () => {
    act(() =>
      root.render(
        <PermissionBar
          appName="Notes"
          config={{ permissions: { net: { enabled: true }, files: { enabled: true } } }}
          capabilities={['net', 'files']}
          previous={{ version: '1.0.0', capabilities: ['net'] }}
          onAllow={() => {}}
        />,
      ),
    );
    expect(host.textContent).toContain('New since v1.0.0: open files you choose and save files it makes.');
  });

  it('says what an update no longer asks for, and not which sites the build before named', () => {
    act(() =>
      root.render(
        <PermissionBar appName="Notes" config={{ permissions: { files: { enabled: true } } }} capabilities={['files']} previous={{ version: '1.0.0', capabilities: ['net', 'files'] }} onAllow={() => {}} />,
      ),
    );
    expect(host.textContent).toContain('It no longer asks to connect to the internet, as v1.0.0 did.');
  });

  // The same names were "the same" whatever each covered: a v2 that dropped v1's host list
  // asks for "the internet" too, and reaches any host.
  it('says "the same" of an update only when its declaration is', () => {
    const bar = (previous: { version: string; capabilities: string[]; sameDeclaration?: boolean }) =>
      act(() =>
        root.render(
          <PermissionBar appName="Weather" config={{ permissions: { net: { enabled: true } } }} capabilities={['net']} previous={previous} onAllow={() => {}} />,
        ),
      );
    bar({ version: '1.0.0', capabilities: ['net'], sameDeclaration: false });
    expect(host.textContent).not.toContain('The same as v1.0.0');
    expect(host.textContent).toContain('What it may reach has changed since v1.0.0.');
    bar({ version: '1.0.0', capabilities: ['net'] });
    expect(host.textContent).not.toContain('The same as v1.0.0');
    expect(host.textContent).not.toContain('has changed');
    bar({ version: '1.0.0', capabilities: ['net'], sameDeclaration: true });
    expect(host.textContent).toContain('The same as v1.0.0.');
  });
});

describe('consent', () => {
  it('reads a declaration the same whatever order its keys were written in', () => {
    const a = { permissions: { net: { enabled: true, allowed_hosts: ['a.example'] }, files: { enabled: true } } };
    const b = { permissions: { files: { enabled: true }, net: { allowed_hosts: ['a.example'], enabled: true } } };
    expect(declarationKey(a)).toBe(declarationKey(b));
    expect(declarationKey(a)).not.toBe(declarationKey({ permissions: { net: { enabled: true }, files: { enabled: true } } }));
  });

  it('keys a grant by identity and declaration, under the host prefix', () => {
    const a = grantKey('abc', config, 'softn-loader:grant:');
    expect(a).toBe(`softn-loader:grant:abc:${JSON.stringify(config)}`);
    expect(grantKey('abc', { permissions: { net: { enabled: true, allowed_hosts: ['x.test'] } } }, 'p:')).not.toBe(grantKey('abc', config, 'p:'));
    expect(hasSavedGrant(a)).toBe(false);
    saveGrant(a);
    expect(hasSavedGrant(a)).toBe(true);
  });

  it('covers a request only with every capability recorded as true', () => {
    expect(grantCovers(undefined, [])).toBe(true);
    expect(grantCovers(undefined, ['net'])).toBe(false);
    expect(grantCovers({ net: 'true' }, ['net'])).toBe(false);
    expect(grantCovers(grantRecord(['net', 'files']), ['net', 'files'])).toBe(true);
    expect(grantCovers(grantRecord(['net']), ['net', 'files'])).toBe(false);
  });

  it('diffs two builds', () => {
    expect(diffCapabilities(['net', 'files'], ['net', 'camera'])).toEqual({ added: ['files'], removed: ['camera'] });
  });
});

describe('the sync capability, described', () => {
  it('names both ways an app replicates its database, directly and through its sync server', async () => {
    // `sync` covers server sync as well as peer sync since a server sync
    // started only when the bundle declares it and the person allows it. The
    // dialog called it "Peer-to-peer sync", which was no longer all of it.
    act(() =>
      root.render(
        <PermissionBar appName="Notes" config={{ permissions: { sync: { enabled: true } } }} capabilities={['sync']} appRootRef={{ current: null }} onAllow={() => {}} />
      )
    );
    await openDetails();
    const dialog = host.querySelector('[role="dialog"]')!;
    expect(dialog.textContent).not.toContain('Peer-to-peer');
    expect(dialog.textContent).toContain('Sync');
    expect(dialog.textContent).toContain('directly or through its sync server');
  });
});
