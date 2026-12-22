/**
 * An app is drawn in the page of the site that shows it, so a browser's password manager
 * takes a password field of the app's for the site's own and fills in the login saved for
 * the site, which the app then reads (`:bind`, a change handler, a page's script).
 * The fields say `new-password` instead, which browsers fill nothing for, however the
 * field was made and whatever the app asked for.
 *
 * What Chromium does with a login that is really saved: e2e/tests/app-isolation.spec.ts.
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { SoftNRenderer, type SoftNRendererProps } from '../src/loader/SoftNRenderer';
import { registerComponent, type SoftNComponent } from '../src/renderer/registry';
import { Input } from '../../components/src/form/Input';
import { SmartForm } from '../../components/src/smart/SmartForm';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const HINTS = ['autocomplete', 'data-1p-ignore', 'data-bwignore', 'data-lpignore'];
const WITHHELD = ['new-password', '', 'true', 'true'];
const hints = (el: Element | null) => HINTS.map((name) => el?.getAttribute(name) ?? null);

let root: Root | null = null;
let container: HTMLElement;

beforeAll(() => {
  registerComponent('Input', Input as unknown as SoftNComponent);
  registerComponent('SmartForm', SmartForm as unknown as SoftNComponent);
});

/** Draw the app, and wait for its logic where it has some: `#b` is drawn on once it runs. */
async function draw(source: string, props: Partial<SoftNRendererProps> = {}): Promise<HTMLElement> {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => root!.render(<SoftNRenderer source={source} appId="saved-logins" scriptExecutionMode="main" {...props} />));
  const ready = () => !source.includes('<logic>') || container.querySelector('#ready')?.textContent === 'boolean';
  for (let i = 0; i < 150 && !ready(); i++) await act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
  return container;
}
const press = async (selector: string) => {
  await act(async () => container.querySelector<HTMLElement>(selector)!.click());
  await act(async () => new Promise((resolve) => setTimeout(resolve, 60)));
};

afterEach(async () => {
  if (root) await act(async () => root!.unmount());
  root = null;
  container?.remove();
});

describe('a login saved for the site is not filled into an app’s field', () => {
  it('whatever the page asked for', async () => {
    const page = await draw(
      '<form><input id="u" autocomplete="section-a username webauthn"><input id="mail" autocomplete="email">' +
        '<input id="p" type="password" autocomplete="current-password" data-lpignore="false"></form>'
    );
    expect(hints(page.querySelector('#p'))).toEqual(WITHHELD);
    expect(page.querySelector('#u')!.getAttribute('autocomplete')).toBe('section-a');
    expect(hints(page.querySelector('#mail'))).toEqual(['email', null, null, null]);
  });

  it('with a button that shows and hides the password', async () => {
    const page = await draw(
      `<logic>
let shown = false
function turn() { shown = !shown }
</logic>
<div><input id="p" type={shown ? 'text' : 'password'} autocomplete={shown ? 'username' : 'current-password'} />
<button id="b" @click={() => turn()}>Show</button><p id="ready">{typeof shown}</p></div>`
    );
    const field = page.querySelector<HTMLInputElement>('#p')!;
    expect([field.type, ...hints(field)]).toEqual(['password', ...WITHHELD]);
    await press('#b');
    expect([field.type, ...hints(field)]).toEqual(['text', ...WITHHELD]);
    await press('#b');
    expect([field.type, ...hints(field)]).toEqual(['password', ...WITHHELD]);
  });

  it('in a field that is drawn later, and in those the components draw', async () => {
    const page = await draw(
      `<logic>
let open = false
let fields = [{ name: 'user', type: 'text' }, { name: 'secret', type: 'password' }]
function show() { open = true }
</logic>
<div><button id="b" @click={() => show()}>Sign in</button><p id="ready">{typeof open}</p>
#if (open)
  <section><input id="p" type="password" /><Input id="c" type="password" autoComplete="current-password" /><SmartForm id="f" fields={fields} /></section>
#end
</div>`
    );
    expect(page.querySelector('#p')).toBeNull();
    await press('#b');
    expect(hints(page.querySelector('#p'))).toEqual(WITHHELD);
    expect(hints(page.querySelector('#c'))).toEqual(WITHHELD);
    expect(hints(page.querySelector('.softn-smart-form-field[type="password"]'))).toEqual(WITHHELD);
  });

  it('in a field a page’s script made or changed', async () => {
    const page = await draw(`<div id="d"></div><input id="t" autocomplete="username">
<script>
  const made = document.createElement('input');
  made.id = 'p';
  made.type = 'password';
  made.setAttribute('autocomplete', 'current-password');
  document.getElementById('d').appendChild(made);
  document.getElementById('t').type = 'password';
</script>`);
    await act(async () => new Promise((resolve) => setTimeout(resolve, 200)));
    expect(hints(page.querySelector('#p'))).toEqual(WITHHELD);
    expect(page.querySelector<HTMLInputElement>('#t')!.type).toBe('password');
    expect(hints(page.querySelector('#t'))).toEqual(WITHHELD);
  });

  it('is for the host to switch back on, where the site is one app’s own', async () => {
    const page = await draw('<div><input id="u" autocomplete="username"><input id="p" type="password" autocomplete="current-password"></div>', { savedLogins: 'allow' });
    expect(hints(page.querySelector('#p'))).toEqual(['current-password', null, null, null]);
    expect(page.querySelector('#u')!.getAttribute('autocomplete')).toBe('username');
  });
});
