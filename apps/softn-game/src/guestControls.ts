// The touch stick and looking around, for Play and exported games.
import type { GameControls } from '@softn/game';

export const controlsCss = `
  #view.looks{touch-action:none}
  .stick-zone{position:absolute;z-index:1;left:0;bottom:0;width:45%;height:55%;touch-action:none}
  .stick-base{position:absolute;box-sizing:border-box;left:24px;bottom:24px;width:112px;height:112px;border-radius:50%;border:2px solid #ffffff40;background:#10151e80;pointer-events:none}
  .stick-knob{position:absolute;box-sizing:border-box;left:28px;top:28px;width:52px;height:52px;border-radius:50%;border:1px solid #ffffff66;background:#e9f0f8b0}
  #pad.sticks{left:auto}
  #pad.sticks>:not(#jump,#use){display:none}
`;

interface Steering {
  stick(x: number, y: number): void;
  look(x: number, y: number): void;
}
const reach = 46;
const dead = 0.12;

export function bindControls(canvas: HTMLElement, settings: GameControls, input: Steering, touch: boolean) {
  const drag = settings.look && bindDrag(canvas, input);
  if (settings.stick && touch) bindStick(canvas, input);
  return drag;
}

function bindDrag(canvas: HTMLElement, input: Steering) {
  canvas.classList.add('looks');
  let pointer: number | undefined, x = 0, y = 0;
  const begin = (event: PointerEvent) => {
    if (event.button > 0 || pointer !== undefined) return;
    pointer = event.pointerId;
    x = event.clientX;
    y = event.clientY;
  };
  const stop = () => { pointer = undefined; };
  canvas.addEventListener('pointerdown', begin);
  window.addEventListener('pointermove', event => {
    if (event.pointerId !== pointer) return;
    input.look(event.clientX - x, event.clientY - y);
    x = event.clientX;
    y = event.clientY;
  });
  const end = (event: PointerEvent) => { if (event.pointerId === pointer) pointer = undefined; };
  // Heard before a press that takes the mouse is kept from the game.
  window.addEventListener('pointerup', end, true);
  window.addEventListener('pointercancel', end);
  window.addEventListener('blur', stop);
  canvas.addEventListener('softn:pause', stop);
  return { begin, end: stop };
}

function bindStick(canvas: HTMLElement, input: Steering) {
  document.getElementById('pad')!.classList.add('sticks');
  const make = (name: string, parent: Element) => {
    const element = document.createElement('div');
    element.className = name;
    parent.appendChild(element);
    return element;
  };
  const zone = make('stick-zone', document.body), base = make('stick-base', zone), knob = make('stick-knob', base);
  let thumb: number | undefined, x = 0, y = 0;
  const show = (dx: number, dy: number) => { knob.style.transform = dx || dy ? 'translate(' + dx.toFixed(1) + 'px,' + dy.toFixed(1) + 'px)' : 'none'; };
  // The stick is wherever the thumb lands, so nobody has to look for it.
  const place = () => { base.style.transform = 'translate(' + (x - 80).toFixed(1) + 'px,' + (y - innerHeight + 80).toFixed(1) + 'px)'; };
  function release() {
    thumb = undefined;
    base.style.transform = 'none';
    show(0, 0);
    input.stick(0, 0);
  }
  zone.addEventListener('pointerdown', event => {
    if (thumb !== undefined) return;
    thumb = event.pointerId;
    x = event.clientX;
    y = event.clientY;
    place();
  });
  window.addEventListener('pointermove', event => {
    if (event.pointerId !== thumb) return;
    let dx = event.clientX - x, dy = event.clientY - y;
    const far = Math.hypot(dx, dy);
    if (far > reach) {
      // Past the rim the stick comes along, so turning back answers at once.
      x += dx * (1 - reach / far);
      y += dy * (1 - reach / far);
      dx *= reach / far;
      dy *= reach / far;
      place();
    }
    show(dx, dy);
    const lean = Math.min(1, far / reach), push = lean > dead ? (lean - dead) / (1 - dead) / lean : 0;
    input.stick(dx / reach * push, -dy / reach * push);
  });
  for (const name of ['pointerup', 'pointercancel'] as const) window.addEventListener(name, event => { if (event.pointerId === thumb) release(); });
  window.addEventListener('blur', release);
  canvas.addEventListener('softn:pause', release);
}
