// The mouse held by a game whose view turns with it.

interface CaptureOptions {
  /** Whether the game wants the mouse now. A screen, a pause and a script's own menu need the pointer. */
  wanted(): boolean;
  look(x: number, y: number): void;
  /** Looking by dragging, for as long as the browser keeps the mouse to itself. */
  drag: { begin(event: PointerEvent): void; end(): void };
  /** Something other than the game gave the mouse back: Escape, another window or a question. */
  lost(): void;
}
export type MouseCapture = ReturnType<typeof captureMouse>;

/** A mouse that is held never runs out of screen. It turns less for each pixel than a drag, to aim by. */
const heldTurn = 0.4;
/** After Escape a browser refuses the mouse for a little over a second. */
const refusedFor = 1400;

export function captureMouse(canvas: HTMLElement, { wanted, look, drag, lost }: CaptureOptions) {
  let holds = false, able = typeof canvas.requestPointerLock === 'function';
  /** The game itself is letting go. */
  let own = false;
  /** The press that asks for the mouse is not the game's. Where asking has not helped it is both. */
  let keep = false, refused = false;
  /** The player has tried to drag. */
  let dragged = false;
  /** Firefox reports how it moves the pointer to the middle, first of all. */
  let first = false;
  let retry: ReturnType<typeof setTimeout> | undefined, watch: ReturnType<typeof setInterval> | undefined;

  function take(again = false) {
    clearTimeout(retry);
    if (!able || holds || !wanted()) return;
    Promise.resolve(canvas.requestPointerLock()).catch((error: Error | undefined) => {
      if (error?.name === 'NotSupportedError') able = false;
      else if (again) refused = true;
      else retry = setTimeout(take, refusedFor, true);
    });
  }
  function free() {
    clearTimeout(retry);
    if (holds) document.exitPointerLock();
  }

  if (able) {
    const exit = document.exitPointerLock.bind(document);
    // A script that lets go of the mouse for a menu of its own does not want a pause.
    document.exitPointerLock = () => { own = holds; exit(); };
    document.addEventListener('pointerlockchange', () => {
      if (holds === (document.pointerLockElement === canvas)) return;
      holds = !holds;
      clearInterval(watch);
      if (holds) {
        first = true;
        own = refused = false;
        drag.end();
        watch = setInterval(() => { if (!wanted()) free(); }, 100);
        return;
      }
      const meant = own;
      own = false;
      if (!meant && wanted()) lost();
    });
    // Before the game hears of the press, or the click that takes the mouse would fire as well.
    window.addEventListener('pointerdown', event => {
      keep = false;
      if ((!able || refused) && event.target === canvas) dragged = true;
      if (!able || holds || event.target !== canvas || event.pointerType !== 'mouse' || event.button || !wanted()) return;
      keep = !refused;
      if (keep) {
        event.stopImmediatePropagation();
        canvas.focus();
        drag.begin(event);
      }
      take();
    }, true);
    for (const type of ['mousedown', 'pointerup', 'mouseup', 'click'] as const) window.addEventListener(type, event => {
      if (!keep || event.target !== canvas) return;
      event.stopImmediatePropagation();
      if (type === 'click') keep = false;
    }, true);
    window.addEventListener('mousemove', event => {
      if (holds && !first) look(event.movementX * heldTurn, event.movementY * heldTurn);
      first = false;
    }, true);
  }
  return { take, free,
    /** What the player does for the view to turn, while the mouse does not turn it. */
    get asks() { return holds ? '' : able && !refused ? 'Click to look around' : dragged ? '' : 'Drag to look around'; } };
}
