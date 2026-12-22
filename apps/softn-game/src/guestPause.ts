// The pause that Escape, a gamepad's Start or a lost mouse begins, and the buttons that a gamepad presses.
import type { Game, GamepadButtonName } from '@softn/game';
import type { MouseCapture } from './guestCapture';

// Added when it is first needed. The page of most games never pauses.
const pauseCss = `
  .paused{position:absolute;inset:0;z-index:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;padding:24px;text-align:center;font:14px system-ui,sans-serif;color:#fff;background:#0b0f16c9;cursor:pointer}
  .paused [hidden],.paused[hidden]{display:none}
  .paused h1{margin:0;font-size:clamp(28px,7vmin,60px);line-height:1.1}
  .paused p{margin:0;font-size:17px;color:#dbe2ee}
  .paused small{margin-top:10px;font-size:13px;line-height:1.7;color:#aab4c4;white-space:pre-wrap}
  .paused button{position:static;min-width:190px;padding:13px 30px;font:inherit;font-size:17px;font-weight:600;border:0;border-radius:9px;background:#72e4c4;color:#0d2019;cursor:pointer}
  .paused button:hover{background:#a4f3dc}
  .paused button+button{background:#ffffff1f;color:#fff}
  .paused button+button:hover{background:#ffffff38}
  .paused button:focus-visible{outline:2px solid #72e4c4;outline-offset:2px}
  #restart[inert]{opacity:.3}
  button.chosen,.hud button.chosen,.paused button.chosen{outline:3px solid #fff;outline-offset:3px}
`;

export interface PauseOptions {
  canvas: HTMLElement;
  session: { game: Game; pause(): void; resume(): void };
  /** The display of the game, whose open screen comes before everything else. */
  display?: { readonly button?: HTMLElement; answer(): boolean };
  /** There is no picture yet, or Logic has stopped at a breakpoint. */
  busy(): boolean;
  /** The run is over and nothing on the screen has a button for the next one. */
  over(): boolean;
  /** What the keys and buttons do, unless it is on the screen already or the game has a line of its own. */
  controls(): string;
}

export function bindPause({ canvas, session, display, busy, over, controls }: PauseOptions) {
  const { game } = session, restart = document.getElementById('restart')!;
  let paused = false, chosen: HTMLElement | undefined, capture: MouseCapture | undefined;
  /** The last thing the player did was a press of the mouse. */
  let mouse = false;
  /** Escape went down while the game was played. A script may answer the key before it comes back up here. */
  let escaping = false, escaped = -1000;
  let layer: HTMLElement | undefined, reason: HTMLElement, button: HTMLElement, again: HTMLElement, line: HTMLElement;

  /** In play, with nothing in front of it. */
  const playing = () => !paused && !game.paused && !game.outcome && !game.disposed && !game.loadingLevel && !display?.button && !busy();
  const padded = () => game.input.device === 'gamepad';

  let dressed = false;
  function dress() {
    if (dressed) return;
    dressed = true;
    const style = document.createElement('style');
    style.textContent = pauseCss;
    document.head.appendChild(style);
  }
  function choose(next?: HTMLElement) {
    chosen?.classList.remove('chosen');
    chosen = next;
    if (!chosen) return;
    dress();
    chosen.classList.add('chosen');
    chosen.focus();
  }
  /** With a gamepad in hand, show which button A presses. */
  function mark() {
    if (!padded()) choose();
    else if (!chosen) choose(paused ? button : display?.button);
  }
  function build() {
    dress();
    layer = document.createElement('div');
    layer.className = 'paused';
    layer.setAttribute('role', 'dialog');
    layer.setAttribute('aria-label', 'Paused');
    const add = (name: string, text = '') => {
      const element = document.createElement(name);
      element.textContent = text;
      layer!.appendChild(element);
      return element;
    };
    add('h1', 'Paused');
    reason = add('p');
    button = add('button');
    again = add('button', 'Restart');
    line = add('small');
    again.addEventListener('click', () => { goOn(); game.restart(); });
    layer.addEventListener('click', goOn);
    document.body.appendChild(layer);
  }
  function write(why?: string) {
    if (why !== undefined) reason.textContent = why;
    reason.hidden = !reason.textContent;
    button.textContent = capture && game.input.device === 'keys' ? 'Click to go on' : 'Go on';
    again.hidden = restart.hidden;
    line.textContent = controls();
    line.hidden = !line.textContent;
  }
  function show(open: boolean) {
    layer!.hidden = !open;
    // The pause has a Restart of its own.
    for (const element of [canvas, document.getElementById('pad')!, restart]) {
      if (open) element.setAttribute('inert', '');
      else element.removeAttribute('inert');
    }
    tell();
  }
  function pause(why = '') {
    if (!playing()) return;
    paused = true;
    session.pause();
    capture?.free();
    if (!layer) build();
    write(why);
    show(true);
    choose();
    button.focus();
    mark();
  }
  function goOn() {
    if (!paused) return;
    paused = false;
    choose();
    show(false);
    session.resume();
    canvas.focus();
  }

  let told: string | undefined;
  /** For Game Studio around the game, whose own button and Escape pause it as well: nothing before
   * the game has begun and once it is over, `held` while a script keeps it still. */
  function tell() {
    const state = paused ? 'paused' : game.outcome || game.disposed || display?.button || busy() ? undefined : playing() ? 'playing' : 'held';
    if (state === told) return;
    told = state;
    if (state) canvas.setAttribute('data-game-state', state);
    else canvas.removeAttribute('data-game-state');
  }
  canvas.addEventListener('softn:game-pause', () => pause());
  canvas.addEventListener('softn:game-resume', goOn);
  // Escape in the Studio, whose toolbar may have the focus. The game often hears the key as well, a moment before or after.
  canvas.addEventListener('softn:game-escape', () => setTimeout(() => { if (performance.now() - escaped > 400) pause(); }, 100));

  window.addEventListener('pointerdown', event => { mouse = event.pointerType === 'mouse'; choose(); }, true);
  // Before the game hears the key itself, as with a screen of the display.
  window.addEventListener('keydown', event => {
    mouse = false;
    escaping = event.key === 'Escape' && playing();
    if (event.key === 'Escape') escaped = performance.now();
    if (!paused || event.repeat || event.ctrlKey || event.altKey || event.metaKey) return;
    // A restart that prepares its physics waits for the clock.
    if (event.key.toLowerCase() === 'r') return goOn();
    if ((event.key !== 'Enter' && event.key !== ' ') || !/^(|html|body|canvas)$/i.test((event.target as HTMLElement | null)?.tagName ?? '')) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    goOn();
  }, true);
  // After a script that has a menu of its own on this key, and says so by opening it or with preventDefault.
  window.addEventListener('keydown', event => {
    if (event.key !== 'Escape' || event.repeat || event.defaultPrevented) return;
    if (paused) goOn();
    else if (escaping) pause();
  });
  // Whoever starts or goes on with the mouse has clicked already. A button of the display keeps the pointer.
  window.addEventListener('click', event => {
    if (mouse && (event.target as Element | null)?.closest?.('.paused,.hud-screen,#restart')) capture?.take();
  });
  // Who plays with a gamepad has no key to let go of, and the game would go on without them.
  window.addEventListener('blur', () => { if (padded()) pause(); });
  if (game.project.controls?.gamepad !== false) {
    window.addEventListener('gamepaddisconnected', () => {
      if (!padded()) return;
      if (paused) write('Gamepad disconnected');
      else pause('Gamepad disconnected');
    });
    window.addEventListener('gamepadconnected', () => { if (paused) write(''); });
  }

  /** The buttons that a person could press now, in the order of the page. */
  const buttons = () => [...document.querySelectorAll<HTMLElement>(paused ? 'button' : 'button.hud-item')]
    .filter(b => !b.closest('[hidden],[inert],#pad,#logic-debug'));
  function step(by: number) {
    const all = buttons(), from = all.indexOf(chosen ?? button);
    choose(all[from < 0 ? by > 0 ? 0 : all.length - 1 : (from + by + all.length) % all.length]);
  }

  return {
    playing, pause, goOn, tell,
    capture(value: MouseCapture) { capture = value; },
    /** The game moves on. Walking leaves the buttons alone again. */
    update() { if (chosen && (game.input.moveX || game.input.moveY)) { choose(); canvas.focus(); } },
    /** A screen of the display has opened or closed. */
    screen() { choose(); mark(); tell(); },
    /** The player has gone over to something else. */
    device() { mark(); if (paused) write(); },
    /** What a gamepad's button does to a screen, a pause or the display. True where it is not for the game. */
    press(name: GamepadButtonName, own?: () => boolean | void): boolean {
      mouse = false;
      if (busy()) return true;
      const across = { up: -1, left: -1, down: 1, right: 1 }[name as string];
      if (paused) {
        if (across) step(across);
        else if (name === 'start' || name === 'east') goOn();
        else if (name === 'south') (chosen ?? button).click();
        return true;
      }
      if (display?.button) {
        if (name === 'south' || name === 'start') display.answer();
        return true;
      }
      if (own?.()) return true;
      if (name === 'start') {
        if (over()) game.restart();
        else pause();
        return true;
      }
      if (across && playing() && buttons().length) { step(across); return true; }
      if (name !== 'south' || !chosen) return false;
      chosen.click();
      return true;
    },
  };
}
