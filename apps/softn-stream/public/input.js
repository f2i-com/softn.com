const keys = new Set([
  'Enter', 'Escape', 'Tab', 'Backspace', 'Delete', 'ArrowLeft', 'ArrowRight',
  'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown',
]);
const invalidText = /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\p{Bidi_Control}]/u;
const clamp = (n, min, max) => Math.max(min, Math.min(max, n));
// The host streams 30 frames a second at most and takes 140 messages a second. A 144 or 240 Hz
// screen would send it one or two for each of its own frames, and be cut off for flooding.
const sendInterval = 12;

// The surface bounds are the picture bounds, including in fullscreen mode.
export function bindInput(surface, send, signal, keyboardButton) {
  if (signal.aborted) return;
  const doc = surface.ownerDocument;
  const win = doc.defaultView;
  const on = (target, type, handler, options) =>
    target.addEventListener(type, handler, { ...options, signal });
  const prevent = event => event.preventDefault();
  let pointer = null;
  let lastPoint;
  let move, wheel, frame, sent = -Infinity;
  let input;
  // Option is a character key on Apple's keyboards: `@` on a German one, `[` on a French one.
  // Elsewhere Alt with a letter is a command of the browser or the system.
  const optionTypes = /^(?:mac|ip)/i.test(win.navigator?.userAgentData?.platform || win.navigator?.platform);

  function position(event) {
    const { left, top, width, height } = surface.getBoundingClientRect();
    if (!width || !height) return null;
    return {
      x: clamp((event.clientX - left) / width, 0, 1),
      y: clamp((event.clientY - top) / height, 0, 1),
    };
  }

  // Keep the latest pointer position and accumulate scroll distance per frame.
  // Drain both before button transitions so a drag cannot arrive after its up.
  function flush() {
    if (frame != null) win.cancelAnimationFrame(frame);
    frame = null;
    sent = performance.now();
    const scroll = wheel && (wheel.dx || wheel.dy) ? wheel : null;
    // A wheel message moves the guest's pointer to its place as well, so one says both.
    if (scroll && move?.type === 'pointer') Object.assign(scroll, { x: move.x, y: move.y });
    else if (move) send(move);
    if (scroll) send(scroll);
    move = wheel = null;
  }
  function tick() {
    frame = null;
    if (performance.now() - sent < sendInterval) schedule();
    else flush();
  }
  function schedule() {
    frame ??= win.requestAnimationFrame(tick);
  }

  on(surface, 'contextmenu', prevent);
  on(surface, 'dragstart', prevent);
  on(surface, 'pointerdown', event => {
    if (!event.isPrimary || event.button !== 0 || pointer != null) return;
    const point = position(event);
    if (!point) return;
    event.preventDefault();
    if (doc.activeElement !== input) surface.focus({ preventScroll: true });
    flush();
    // Preserve native touch gestures so the guest can pan a scrollable panel
    // or drag a map according to the element under the visitor's finger.
    const type = event.pointerType === 'touch' ? 'touch' : 'pointer';
    if (!send({ type, action: 'down', ...point })) return;
    pointer = { id: event.pointerId, type };
    lastPoint = point;
    surface.setPointerCapture(pointer.id);
  });
  on(surface, 'pointermove', event => {
    if (!event.isPrimary || (pointer && pointer.id !== event.pointerId)) return;
    if (!pointer && (event.buttons !== 0 || event.pointerType === 'touch')) return;
    const point = position(event);
    if (!point) return;
    lastPoint = point;
    move = { type: pointer?.type ?? 'pointer', action: 'move', ...point };
    schedule();
  });
  function release(event) {
    if (!pointer || (event && pointer.id !== event.pointerId)) return;
    const { id, type } = pointer;
    pointer = null;
    const point = event?.type === 'pointerup' ? position(event) : null;
    flush();
    const action = type === 'touch' && !point ? 'cancel' : 'up';
    send({ type, action, ...(point || lastPoint) });
    if (surface.hasPointerCapture(id)) surface.releasePointerCapture(id);
  }
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) on(surface, type, release);
  on(win, 'blur', () => release());

  on(surface, 'wheel', event => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const point = position(event);
    if (!point) return;
    event.preventDefault();
    if (move?.type === 'pointer') Object.assign(move, point);
    const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? surface.clientHeight : 1;
    wheel = {
      type: 'wheel', ...point,
      dx: clamp((wheel?.dx || 0) + event.deltaX * scale, -1200, 1200),
      dy: clamp((wheel?.dy || 0) + event.deltaY * scale, -1200, 1200),
    };
    schedule();
  }, { passive: false });

  function typeText(text) {
    if (text && text.length <= 256 && !invalidText.test(text)) send({ type: 'text', text });
  }
  function keydown(event) {
    const { key } = event;
    if (event.isComposing || event.ctrlKey || event.metaKey) return;
    if (event.altKey && (!optionTypes || keys.has(key))) return;
    if (keys.has(key)) {
      // Tab also follows the local focus order. Shift+Tab stays local.
      if (key === 'Tab' && event.shiftKey) return;
      if (key !== 'Tab') event.preventDefault();
      send({ type: 'key', key });
    } else if (event.target === surface && [...key].length === 1) {
      event.preventDefault();
      typeText(key);
    }
  }
  on(surface, 'keydown', keydown);

  if (keyboardButton) {
    // Mobile keyboards often emit only input events. A single space lets
    // Backspace work even before the visitor types anything in this session.
    input = doc.createElement('input');
    input.className = 'stream-keyboard-input';
    input.setAttribute('aria-label', 'Type in the streamed app');
    input.tabIndex = -1;
    input.autocomplete = 'off';
    input.autocapitalize = 'off';
    input.spellcheck = false;
    input.setAttribute('autocorrect', 'off');
    input.value = ' ';
    keyboardButton.after(input);
    keyboardButton.setAttribute('aria-pressed', 'false');
    on(keyboardButton, 'pointerdown', prevent);
    on(keyboardButton, 'click', () => {
      if (doc.activeElement === input) surface.focus({ preventScroll: true });
      else input.focus({ preventScroll: true });
    });
    on(input, 'focus', () => keyboardButton.setAttribute('aria-pressed', 'true'));
    on(input, 'blur', () => keyboardButton.setAttribute('aria-pressed', 'false'));
    for (const type of ['paste', 'copy', 'cut', 'drop']) on(input, type, prevent);
    on(input, 'keydown', keydown);
    on(input, 'compositionend', event => {
      typeText(event.data);
      input.value = ' ';
    });
    on(input, 'input', event => {
      if (event.isComposing) return;
      if (event.inputType === 'insertText') typeText(event.data);
      if (event.inputType === 'deleteContentBackward') send({ type: 'key', key: 'Backspace' });
      if (event.inputType === 'deleteContentForward') send({ type: 'key', key: 'Delete' });
      input.value = ' ';
    });
  }

  signal.addEventListener('abort', () => {
    move = wheel = null;
    flush();
    release();
    input?.remove();
    keyboardButton?.removeAttribute('aria-pressed');
  }, { once: true });
}
