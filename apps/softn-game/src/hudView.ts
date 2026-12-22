// The display of a game, built the same way in Play, in an export and in the
// editor's preview. Every word goes in as text, never as HTML.
import { hudLevel, hudText, type GameHud, type HudItem, type HudScreenName, type HudValues } from '@softn/game';

/** Where the message line goes on an upright phone with the touch stick, which is higher than the arrow buttons.
 * The items at the bottom of the display make room for it. */
export const aboveStick = '--above-pad:148px';

export const hudCss = `
  .hud{position:absolute;inset:0;z-index:2;pointer-events:none;font:14px system-ui,sans-serif;color:#fff}
  .hud-stack{position:absolute;display:flex;flex-direction:column;gap:8px;max-width:calc(50% - 24px)}
  .hud-stack[data-at$=left]{left:16px;align-items:flex-start}
  .hud-stack[data-at$=right]{right:16px;align-items:flex-end}
  .hud-stack[data-at^=top]{top:16px}
  .hud-stack[data-at^=bottom]{bottom:16px}
  .hud-stack[data-at=left],.hud-stack[data-at=right],.hud-stack[data-at=center]{top:50%;transform:translateY(-50%)}
  .hud-stack[data-at=top],.hud-stack[data-at=bottom],.hud-stack[data-at=center]{left:50%;transform:translateX(-50%);align-items:center;width:max-content;max-width:calc(100% - 32px)}
  .hud-stack[data-at=center]{transform:translate(-50%,-50%)}
  .hud.restarts .hud-stack[data-at=top-right]{top:66px}
  .hud-stack[data-at=bottom]{bottom:66px}
  .hud.touch .hud-stack[data-at^=bottom]{bottom:calc(var(--above-pad,92px) + 52px)}
  .hud.touch .hud-stack[data-at=bottom]{bottom:calc(var(--above-pad,120px) + 52px)}
  .hud-item{box-sizing:border-box;max-width:100%;padding:.45em .8em;border-radius:9px;background:#10151ed9;line-height:1.25;overflow-wrap:anywhere;font-weight:600}
  .hud-item.plain{padding:0;background:none;text-shadow:0 1px 3px #000c,0 0 1px #000}
  .hud-bar b{display:block;font-weight:600;margin-bottom:.3em}
  .hud-bar b:empty{display:none}
  .hud-bar span{display:block;width:9em;max-width:100%;height:.6em;border-radius:1em;background:#ffffff2e;overflow:hidden}
  .hud-bar i{display:block;height:100%;border-radius:1em}
  .hud button{position:static;font:inherit;font-weight:600;color:inherit;border:1px solid #ffffff33;border-radius:9px;background:#10151ed9;cursor:pointer;pointer-events:auto;touch-action:manipulation;user-select:none}
  .hud button.hud-item{min-width:44px;min-height:44px}
  .hud button:hover{background:#297663}
  .hud button:focus-visible{outline:2px solid #72e4c4;outline-offset:2px}
  .hud-screen{position:absolute;inset:0;z-index:5;display:flex;flex-direction:column;align-items:center;justify-content:safe center;gap:14px;padding:24px;overflow:auto;text-align:center;background:#0b0f16c9;pointer-events:auto}
  .hud-screen[hidden]{display:none}
  .hud-screen h1{margin:0;font-size:clamp(28px,7vmin,60px);line-height:1.1;overflow-wrap:anywhere;max-width:100%}
  .hud-screen p{margin:0;font-size:17px;line-height:1.5;max-width:34em;color:#dbe2ee}
  .hud-screen button{margin-top:10px;padding:13px 30px;font-size:17px;background:#72e4c4;color:#0d2019;border-color:transparent}
  .hud-screen button:hover{background:#a4f3dc}
  .hud-screen small{color:#aab4c4;font-size:13px;line-height:1.7;white-space:pre-wrap}
  .hud-screen small:empty{display:none}
`;

export interface HudActions {
  press(button: string): void;
  play(): void;
  restart(): void;
}
const buttonText = { title: 'Play', win: 'Play again', lose: 'Try again' };

interface HudOptions {
  touch?: boolean;
  /** The rest of the page, which an open screen covers. The first gets the focus back. */
  behind?: HTMLElement[];
}

export function createHud(document: Document, hud: GameHud, actions: HudActions, { touch = false, behind = [] }: HudOptions = {}) {
  const make = <K extends keyof HTMLElementTagNameMap>(name: K, parent: Element, className = '', text = '') => {
    const element = document.createElement(name);
    if (className) element.className = className;
    if (text) element.textContent = text;
    parent.appendChild(element);
    return element;
  };
  const root = document.createElement('div');
  root.className = 'hud' + (touch ? ' touch' : '') + (hud.restart === false ? '' : ' restarts');
  const stacks = new Map<string, HTMLElement>();
  const live: ((values: HudValues) => void)[] = [];
  /** Touch the page only when the words have changed. */
  function show(target: HTMLElement, item: HudItem) {
    let last: string | undefined;
    live.push(values => {
      const text = hudText(item, values);
      if (text !== last) target.textContent = last = text;
    });
  }
  for (const item of hud.items) {
    let stack = stacks.get(item.at);
    if (!stack) {
      stack = make('div', root, 'hud-stack');
      stack.setAttribute('data-at', item.at);
      stacks.set(item.at, stack);
    }
    const element = make(item.kind === 'button' ? 'button' : 'div', stack, 'hud-item' + (item.plain ? ' plain' : '') + (item.kind === 'bar' ? ' hud-bar' : ''));
    element.style.fontSize = (item.size ?? 18) + 'px';
    if (item.kind === 'bar') {
      show(make('b', element), item);
      const track = make('span', element), level = make('i', track);
      level.style.background = item.color ?? '#72e4c4';
      let last = -1;
      live.push(values => {
        const next = Math.round(hudLevel(item, values) * 1000) / 10;
        if (next !== last) level.style.width = (last = next) + '%';
      });
      continue;
    }
    if (item.color) element.style.color = item.color;
    show(element, item);
    if (item.kind === 'button') element.addEventListener('click', () => actions.press(item.id));
  }
  let opened = 0, open: HTMLElement | undefined, small: HTMLElement | undefined;
  const screens = new Map<HudScreenName, { box: HTMLElement; button: HTMLElement }>();
  for (const name of ['title', 'win', 'lose'] as const) {
    const screen = hud[name];
    if (!screen) continue;
    const box = make('div', root, 'hud-screen');
    box.hidden = true;
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', screen.title);
    make('h1', box, '', screen.title);
    if (screen.text) make('p', box, '', screen.text);
    const button = make('button', box, '', screen.button || buttonText[name]);
    button.addEventListener('click', () => {
      if (name === 'title') actions.play();
      // A jump at the last moment is not an answer to a screen that has just come up.
      else if (performance.now() - opened > 500) actions.restart();
    });
    if (name === 'title') small = make('small', box);
    screens.set(name, { box, button });
  }
  return { root,
    update(values: HudValues) { for (const write of live) write(values); },
    /** Put one screen up, or none. False when the project has no such screen. */
    screen(name?: HudScreenName) {
      for (const [key, { box }] of screens) box.hidden = key !== name;
      const before = open;
      open = name && screens.get(name)?.button;
      opened = performance.now();
      open?.focus();
      if (!open !== !before) {
        for (const element of [...stacks.values(), ...behind]) {
          if (open) element.setAttribute('inert', '');
          else element.removeAttribute('inert');
        }
        if (!open) behind[0]?.focus();
      }
      return !!open;
    },
    /** Press the open screen's button, for a key or a gamepad. False when no screen is up. */
    answer() {
      const button = open;
      button?.click();
      return !!button;
    },
    /** The open screen's button. */
    get button() { return open; },
    /** The controls, below the title screen's button. */
    hint(text: string) { if (small) small.textContent = text; },
    /** Give the open screen's button the focus. */
    focus() { open?.focus(); } };
}
