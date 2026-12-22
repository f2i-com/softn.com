/**
 * An app's page is drawn in the embedding page's origin, so a browser's password manager
 * takes a password field of the app's for the site's own: it filled in the login saved for the
 * site (the owner's, for agent access; one the person saved in another app of the directory)
 * and the app read it, with nothing asked. `autocomplete="new-password"` is what Chromium and
 * Firefox leave empty, `off` they do not.
 *
 * What a browser then does with the attributes is checked in e2e/tests/app-isolation.spec.ts.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { ContainerArchive } from '../src/archive';
import { HostDomPatcher } from '../src/dom-patcher';
import { hostAttributeValue, withholdSavedLoginsIn } from '../src/host-policy';
import { prepareHtmlDocument } from '../src/sanitize';
import type { ShellOp } from '../src/types';

const HINTS = ['autocomplete', 'data-1p-ignore', 'data-bwignore', 'data-lpignore'] as const;
const WITHHELD = ['new-password', '', 'true', 'true'];
const hints = (el: Element | null | undefined) => HINTS.map((name) => el?.getAttribute(name) ?? null);

async function patcher(savedLogins?: boolean) {
  const viewportEl = document.createElement('div');
  const docRootEl = document.createElement('div');
  docRootEl.append(viewportEl);
  document.body.append(docRootEl);
  const archive = await ContainerArchive.open({ 'index.html': '<!doctype html><p>x</p>' });
  const made = new HostDomPatcher({
    viewportEl,
    docRootEl,
    archive,
    entryPath: 'index.html',
    permissions: {},
    netGranted: false,
    savedLogins,
    callbacks: { onEvent: () => undefined, onSync: () => undefined },
  });
  made.nodes.set(0, docRootEl);
  made.nodes.set(1, viewportEl);
  return { made, viewportEl, field: () => viewportEl.querySelector('input')! };
}

async function firstPage(html: string, savedLogins?: boolean) {
  const archive = await ContainerArchive.open({ 'index.html': html });
  const prepared = prepareHtmlDocument(html, 'index.html', archive, {}, false, undefined, {}, savedLogins);
  const viewport = document.createElement('div');
  prepared.mountInitialDom(viewport, new Map(), document.createElement('div'));
  return { viewport, prepared };
}

describe('a login saved for the site is not filled into an app’s field', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('on the page as the archive wrote it, whatever its field asked for', async () => {
    for (const asked of ['autocomplete="current-password"', 'autocomplete="off"', '', 'autocomplete="new-password" data-lpignore="false"']) {
      const { viewport } = await firstPage(`<!doctype html><form><input name="username" autocomplete="username webauthn"><input type="PassWord" ${asked}></form>`);
      const [user, secret] = Array.from(viewport.querySelectorAll('input'));
      expect(hints(secret), asked).toEqual(WITHHELD);
      expect(user.getAttribute('autocomplete')).toBeNull();
    }
    // The app's own document has the attribute as the app wrote it.
    const { prepared } = await firstPage('<!doctype html><input type="password" autocomplete="current-password">');
    expect(JSON.stringify(prepared.seed.body)).toContain('current-password');
    expect(JSON.stringify(prepared.seed.body)).not.toContain('new-password');
  });

  it('on a field the script made, in either order of its attributes', async () => {
    const { made, field } = await patcher();
    made.applyOps([['e', 10, 'input', { autocomplete: 'current-password', type: 'password' }], ['c', 1, [10]]] as ShellOp[]);
    expect(hints(field())).toEqual(WITHHELD);
    made.applyOps([['e', 11, 'input', { type: 'password', autocomplete: 'current-password' }], ['c', 1, [11]]] as ShellOp[]);
    expect(hints(field())).toEqual(WITHHELD);
    made.dispose();
  });

  it('on a field that becomes a password field, before the browser sees that it has', async () => {
    const { made, field } = await patcher();
    made.applyOps([['e', 10, 'input', { type: 'text', autocomplete: 'username' }], ['c', 1, [10]]] as ShellOp[]);
    expect(field().getAttribute('autocomplete')).toBeNull();
    const seen: Array<string | null> = [];
    const set = field().setAttribute;
    field().setAttribute = function (this: HTMLInputElement, name: string, value: string) {
      if (name === 'type') seen.push(this.getAttribute('autocomplete'));
      set.call(this, name, value);
    };
    made.applyOps([['a', 10, 'type', 'PASSWORD']] as ShellOp[]);
    expect(field().type).toBe('password');
    expect(hints(field())).toEqual(WITHHELD);
    expect(seen).toEqual(['new-password']);
    made.dispose();
  });

  it('and stays so: the app cannot take the hints off, nor by showing the password as text', async () => {
    // Chromium goes on taking a field that has once been a password field for one.
    const { made, field } = await patcher();
    made.applyOps([['e', 10, 'input', { type: 'password' }], ['c', 1, [10]]] as ShellOp[]);
    made.applyOps([
      ['a', 10, 'autocomplete', 'current-password'],
      ['a', 10, 'data-1p-ignore', null],
      ['a', 10, 'DATA-LPIGNORE', 'false'],
      ['a', 10, 'data-bwignore', null],
    ] as ShellOp[]);
    expect(hints(field())).toEqual(WITHHELD);
    made.applyOps([['a', 10, 'type', 'text'], ['a', 10, 'autocomplete', null]] as ShellOp[]);
    expect(field().type).toBe('text');
    expect(hints(field())).toEqual(WITHHELD);
    made.dispose();
  });

  it('holds for a password field of the first page that the script changes later', async () => {
    const { viewport } = await firstPage('<!doctype html><input type="password">');
    const made = (await patcher()).made;
    made.nodes.set(10, viewport.querySelector('input')!);
    made.applyOps([['a', 10, 'type', 'text'], ['a', 10, 'autocomplete', 'username']] as ShellOp[]);
    expect(hints(viewport.querySelector('input'))).toEqual(WITHHELD);
    made.dispose();
  });

  it('leaves every other word of autocomplete, and every other field, as the app has it', async () => {
    const context = { entryPath: 'index.html', archive: await ContainerArchive.open({ 'index.html': 'x' }), permissions: {}, netGranted: false };
    const asked = (value: string, tag = 'input') => hostAttributeValue(tag, 'autocomplete', value, context);
    for (const kept of ['email', 'one-time-code', 'off', 'shipping street-address', 'section-a billing tel']) expect(asked(kept)).toBe(kept);
    expect(asked('USERNAME')).toBeNull();
    expect(asked('section-a username webauthn')).toBe('section-a');
    expect(asked('off', 'form')).toBe('off');
    const { made, field } = await patcher();
    made.applyOps([['e', 10, 'input', { type: 'email', autocomplete: 'email', 'data-lpignore': 'x' }], ['c', 1, [10]]] as ShellOp[]);
    expect(hints(field())).toEqual(['email', null, null, 'x']);
    made.dispose();
  });

  it('nor into one a guest runtime draws for itself, such as a Windows app’s password box', async () => {
    const view = document.createElement('div');
    withholdSavedLoginsIn(view);
    view.innerHTML = '<div><input type="text"><input type="password"></div>';
    await Promise.resolve();
    const [text, secret] = Array.from(view.querySelectorAll('input'));
    expect(hints(secret)).toEqual(WITHHELD);
    expect(hints(text)).toEqual([null, null, null, null]);
    text.type = 'password';
    await Promise.resolve();
    expect(hints(text)).toEqual(WITHHELD);
  });

  it('is for the page to switch back on, where the site is one app’s own', async () => {
    const { viewport } = await firstPage('<!doctype html><input autocomplete="username"><input type="password" autocomplete="current-password">', true);
    expect(Array.from(viewport.querySelectorAll('input'), (el) => el.getAttribute('autocomplete'))).toEqual(['username', 'current-password']);
    const { made, field } = await patcher(true);
    made.applyOps([['e', 10, 'input', { type: 'password', autocomplete: 'current-password' }], ['c', 1, [10]]] as ShellOp[]);
    expect(hints(field())).toEqual(['current-password', null, null, null]);
    made.dispose();
  });
});
