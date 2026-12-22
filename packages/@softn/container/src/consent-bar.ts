/**
 * Lightweight, Zero-React Capability Consent Bar rendered inside `<softn-app>`'s ShadowRoot.
 * Non-blocking: the app renders and stays interactive below the bar while the visitor decides.
 */

import { ASK_GUARD_MS, permissionAsk, type AskPart, type Capability } from '@softn/bundle-format/capabilities';

/**
 * The bars' look. Inline and literal: a bar is host chrome in a shadow root of its own, and
 * nothing of the app's or the page's may colour it. The colours are the brand's dark ones
 * (packages/@softn/brand/src/tokens.css), as the runtime's permission bar has them.
 */
const BAR_STYLE = [
  'display:flex',
  'align-items:center',
  'justify-content:space-between',
  'flex-wrap:wrap',
  'gap:0.5rem 0.75rem',
  'padding:0.5rem 0.875rem',
  'background:#161a20',
  'color:#f2f0ec',
  'border-bottom:1px solid #333b47',
  'font-size:0.8125rem',
  'line-height:1.4',
  'font-family:"IBM Plex Sans",system-ui,-apple-system,sans-serif',
].join(';');

/** One look for every answer: neither yes nor no is drawn as the one to press. */
const BUTTON_STYLE =
  'box-sizing:border-box;min-width:4.5rem;padding:0 0.75rem;border-radius:8px;border:1px solid #333b47;background:#1d222a;color:#f2f0ec;font:inherit;font-weight:600;white-space:nowrap;cursor:pointer';

function barButton(label: string): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  // A finger needs 44 pixels.
  const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
  button.style.cssText = `${BUTTON_STYLE};height:${coarse ? 44 : 32}px`;
  return button;
}

function actionsOf(...buttons: HTMLElement[]): HTMLElement {
  const actions = document.createElement('div');
  actions.style.cssText = 'display:flex;gap:0.5rem;align-items:center;margin-left:auto;flex:none';
  actions.append(...buttons);
  return actions;
}

/** The question's words as nodes: the host's as text, the app's each in an element of its own. */
function wordsOf(parts: readonly AskPart[]): Array<string | HTMLElement> {
  return parts.map((part) => (typeof part === 'string' ? part : ownWord(part.own, true)));
}

export function renderConsentBar(
  requested: readonly Capability[],
  appName: string,
  onDecision: (granted: boolean) => void,
  /** The app's `permission.json`: which sites it may reach and who sees the records it saves are read from it. */
  declared: { permissions?: object }
): HTMLElement {
  const bar = document.createElement('div');
  bar.setAttribute('data-softn-consent-bar', '');
  bar.setAttribute('role', 'region');
  bar.setAttribute('aria-label', 'Permission request');
  bar.style.cssText = `${BAR_STYLE};z-index:2147483647`;

  // A page that shows an app keeps its records on whatever server the page names, not always its own.
  const ask = permissionAsk(appName, requested, declared, { storedAt: 'online' });
  const words = document.createElement('div');
  // What is asked is never cut: more of it than fits is scrolled to, and the buttons stay in sight.
  words.style.cssText = `flex:1 1 ${ask.items.length > 0 ? 18 : 11}rem;min-width:0;max-height:40vh;overflow:auto;overflow-wrap:anywhere`;
  const question = document.createElement('span');
  question.append(...wordsOf(ask.question));
  words.append(question);
  if (ask.items.length > 0) {
    const list = document.createElement('ul');
    list.style.cssText = 'display:flex;flex-wrap:wrap;gap:0 1.5rem;margin:0.125rem 0 0;padding:0 0 0 1rem';
    for (const item of ask.items) {
      const line = document.createElement('li');
      line.append(...wordsOf(item));
      list.append(line);
    }
    words.append(list);
  }

  const denyBtn = barButton('Not now');
  const allowBtn = barButton('Allow');
  const answer = (granted: boolean) => () => {
    bar.remove();
    onDecision(granted);
  };
  denyBtn.addEventListener('click', answer(false));
  allowBtn.addEventListener('click', answer(true));
  // The bar comes up where the app is, or was. A press on its way to the app is no answer,
  // and here neither answer can be taken back.
  for (const button of [denyBtn, allowBtn]) button.disabled = true;
  setTimeout(() => {
    for (const button of [denyBtn, allowBtn]) button.disabled = false;
  }, ASK_GUARD_MS);

  bar.append(words, actionsOf(denyBtn, allowBtn));
  return bar;
}

/**
 * A word of the app's own (its name, a file's name) among the bar's words: kept to itself,
 * so that whichever way it reads, the bar's words before and after it read their own way.
 */
function ownWord(text: string, strong = false): HTMLElement {
  const word = document.createElement('bdi');
  word.textContent = text;
  word.style.cssText = strong ? 'font-weight:600' : '';
  return word;
}

/** The most of a file's name the bar shows. */
const SHOWN_NAME_LENGTH = 64;

/**
 * A file's name as the bar shows it: all of it when it is short, and its beginning and its
 * end when it is long. The end is the part that says what the file is, so it is never the
 * part left out.
 */
export function shownFileName(name: string): string {
  const letters = Array.from(name);
  if (letters.length <= SHOWN_NAME_LENGTH) return name;
  return `${letters.slice(0, SHOWN_NAME_LENGTH - 25).join('')}…${letters.slice(-24).join('')}`;
}

/** A size as a person reads one. */
function sizeLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} bytes`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * The bar that asks before an app saves a file to the person's disk.
 *
 * A file saved from a page is saved in the page's name: the browser says it came from the
 * site the app is embedded in. So the embedding page asks, in words of its own that name
 * the app and the file, and nothing is saved until the person says so. Drawn in a shadow
 * root of its own, as the consent bar is, where no stylesheet of the app's reaches it.
 */
export function renderSaveBar(appName: string, fileName: string, bytes: number, onDecision: (save: boolean) => void): HTMLElement {
  const bar = document.createElement('div');
  bar.setAttribute('data-softn-save-bar', '');
  bar.setAttribute('role', 'alertdialog');
  bar.setAttribute('aria-label', 'Save a file');
  bar.style.cssText = BAR_STYLE;

  const msg = document.createElement('span');
  msg.style.cssText = 'overflow-wrap:anywhere;min-width:0';
  // The app's name and the file's are the app's words: each is kept to itself and shown as
  // text, the file's between marks so it reads as one.
  msg.append(ownWord(appName), ' wants to save a file to this device: “', ownWord(shownFileName(fileName), true), `” (${sizeLabel(bytes)})`);

  // The bar appears where the app was a moment ago. A click that was on its way to the app
  // lands on the bar: it may say no, and may not say yes.
  const shownAt = performance.now();
  const answer = (save: boolean) => () => {
    if (save && performance.now() - shownAt < ASK_GUARD_MS) return;
    bar.remove();
    onDecision(save);
  };

  const saveBtn = barButton('Save');
  saveBtn.setAttribute('data-softn-save-allow', '');
  saveBtn.addEventListener('click', answer(true));

  const denyBtn = barButton('Not now');
  denyBtn.setAttribute('data-softn-save-deny', '');
  denyBtn.addEventListener('click', answer(false));

  bar.append(msg, actionsOf(denyBtn, saveBtn));
  return bar;
}

/** The most of the reason the stopped bar shows: the rest is in the console. */
const SHOWN_REASON_LENGTH = 240;

/**
 * The bar that says an app has stopped, and why, with a way to start it again.
 *
 * An app stops when what runs it can go no further: a turn of its script that does not end,
 * a ceiling the engine keeps that the app passed. The page it drew stays as it was, and
 * stays still: without a word on the page, a person saw an app that no longer answered
 * them, and the reason was only in the developer's console.
 */
export function renderStoppedBar(appName: string, reason: string, onRestart: () => void): HTMLElement {
  const bar = document.createElement('div');
  bar.setAttribute('data-softn-stopped-bar', '');
  bar.setAttribute('role', 'alert');
  bar.style.cssText = [
    'display:flex',
    'align-items:center',
    'justify-content:space-between',
    'flex-wrap:wrap',
    'gap:0.75rem',
    'padding:0.55rem 0.9rem',
    'background:#450a0a',
    'color:#fef2f2',
    'border-bottom:1px solid #7f1d1d',
    'font-size:0.8125rem',
    'font-family:system-ui,-apple-system,sans-serif',
  ].join(';');
  const msg = document.createElement('span');
  msg.style.cssText = 'overflow-wrap:anywhere;min-width:0';
  const shown = Array.from(reason.replace(/^The app stopped:\s*/i, ''));
  const text = shown.length > SHOWN_REASON_LENGTH ? `${shown.slice(0, SHOWN_REASON_LENGTH - 1).join('')}…` : shown.join('');
  msg.append(ownWord(appName), ' stopped: ', ownWord(text));
  const again = document.createElement('button');
  again.type = 'button';
  again.textContent = 'Start again';
  again.setAttribute('data-softn-stopped-restart', '');
  again.style.cssText = 'padding:0.28rem 0.7rem;border-radius:6px;border:none;background:#fef2f2;color:#450a0a;font-size:0.78rem;font-weight:600;cursor:pointer';
  again.addEventListener('click', () => {
    bar.remove();
    onRestart();
  });
  bar.append(msg, again);
  return bar;
}