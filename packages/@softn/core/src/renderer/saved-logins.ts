/**
 * Keep the logins a browser has saved for the site out of the fields of an app drawn in it.
 *
 * An app's page is drawn in the page of the site that shows it, so to a password manager its
 * password field is the site's own. The login saved for the site (the owner's, or one the
 * person saved in another app there) was filled in, with nothing asked, and the app read it as
 * it reads any field. `autocomplete="off"` is passed over on a password field; for
 * `new-password` Chromium and Firefox fill nothing. 1Password, Bitwarden and LastPass each
 * read an attribute of their own.
 *
 * Done on the drawn page and not on the props of an element: a component draws fields of its
 * own (`<Input>`, `<SmartForm>`), and a field that shows its password as text is still a
 * password field to the browser, which no single drawing of it can know. The web container
 * has the same rule (@softn/container host-policy.ts).
 */
const LOGIN_HINTS: Readonly<Record<string, string>> = {
  autocomplete: 'new-password',
  'data-1p-ignore': '',
  'data-bwignore': 'true',
  'data-lpignore': 'true',
};

/** The words of `autocomplete` that ask for a login saved for the site, on a field of any kind. */
const LOGIN_WORDS = new Set(['username', 'current-password', 'webauthn']);

/** The fields that are, or have once been, password fields. */
const passwordFields = new WeakSet<Element>();

function withhold(field: HTMLInputElement): void {
  if (field.type === 'password') passwordFields.add(field);
  if (passwordFields.has(field)) {
    for (const [name, value] of Object.entries(LOGIN_HINTS)) {
      if (field.getAttribute(name) !== value) field.setAttribute(name, value);
    }
    return;
  }
  const asked = field.getAttribute('autocomplete');
  if (!asked) return;
  const words = asked.trim().split(/\s+/);
  const kept = words.filter((word) => !LOGIN_WORDS.has(word.toLowerCase()));
  if (kept.length === words.length) return;
  if (kept.length > 0) field.setAttribute('autocomplete', kept.join(' '));
  else field.removeAttribute('autocomplete');
}

const withholdIn = (node: Node): void => {
  if (node.nodeType !== 1) return;
  if ((node as Element).localName === 'input') withhold(node as HTMLInputElement);
  else for (const field of (node as Element).getElementsByTagName('input')) withhold(field);
};

/**
 * Do so in everything drawn in `root`, from now until the returned function is called. What
 * changes is seen as the code that changed it ends, before the browser looks for fields to fill.
 */
export function withholdSavedLogins(root: Element): () => void {
  withholdIn(root);
  if (typeof MutationObserver !== 'function') return () => {};
  const watch = new MutationObserver((changes) => {
    for (const { type, target, addedNodes } of changes) {
      if (type === 'attributes') withholdIn(target);
      else addedNodes.forEach(withholdIn);
    }
  });
  watch.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['type', ...Object.keys(LOGIN_HINTS)] });
  return () => watch.disconnect();
}
