const KEYS = new Set([
  'Enter', 'Escape', 'Tab', 'Backspace', 'Delete',
  'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown',
  'Home', 'End', 'PageUp', 'PageDown',
]);
const MAX_WHEEL_PX = 1200;
const TOUCH_ACTIONS = new Map([
  ['down', 'touchStart'], ['move', 'touchMove'], ['up', 'touchEnd'], ['cancel', 'touchCancel'],
]);
const MAX_TEXT_LENGTH = 256;
const INVALID_TEXT = /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\p{Bidi_Control}]/u;

function coordinate(value) {
  return Number.isFinite(value) && value >= 0 && value <= 1;
}

function pixel(value, size) {
  return Math.min(size - 1, Math.floor(value * size));
}

/** A scroll distance within what this many wheel messages may come to. */
function wheelDelta(value, messages = 1) {
  const limit = MAX_WHEEL_PX * messages;
  return Math.max(-limit, Math.min(value, limit));
}

function isWheel(message) {
  return message?.type === 'wheel' && Object.keys(message).length === 5 &&
    coordinate(message.x) && coordinate(message.y) &&
    Number.isFinite(message.dx) && Number.isFinite(message.dy);
}

/**
 * Add a message to those waiting. Every action on the page takes it a frame, so a visitor who
 * scrolls would fill the queue: a wheel message that finds another waiting joins it, as far as both
 * scroll and at the later one's place. It moves the pointer there too, so a hover before it goes.
 * Only valid messages are joined, for a malformed one has to be seen and end the session.
 */
export function enqueue(queue, message) {
  let last = queue.at(-1);
  const drop = () => { queue.pop(); last = queue.at(-1); };
  if (isWheel(message)) {
    if (last?.message.type === 'pointer' && last.message.action === 'move') drop();
    if (isWheel(last?.message)) {
      const { message: { dx, dy }, count } = last;
      drop();
      queue.push({ count: count + 1, message: { ...message,
        dx: wheelDelta(dx, count) + wheelDelta(message.dx),
        dy: wheelDelta(dy, count) + wheelDelta(message.dy) } });
      return;
    }
  } else if ((message.type === 'pointer' || message.type === 'touch') && message.action === 'move' &&
      last?.message.type === message.type && last.message.action === 'move') drop();
  queue.push({ message, count: 1 });
}

/** Translate a decoded JSON input message into a fixed set of guest-page actions. */
export function createInput(page, viewport) {
  const { width, height } = viewport;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) {
    throw new RangeError('Guest viewport dimensions must be positive integers');
  }
  let touchSession;
  let touching = false;

  // `count` is how many wheel messages this one was made of, by the host itself (`enqueue`).
  return async function apply(message, count = 1) {
    // Preserve the current touch contact and its CDP session across resizes.
    const { width, height } = viewport;
    if (!message || typeof message !== 'object' || Array.isArray(message)) return false;
    const proto = Object.getPrototypeOf(message);
    if (proto !== Object.prototype && proto !== null) return false;
    const fields = Object.keys(message);
    if (!fields.includes('type')) return false;

    switch (message.type) {
      case 'pointer': {
        const { action, x, y } = message;
        if (fields.length !== 4 || !coordinate(x) || !coordinate(y)) return false;
        if (action !== 'move' && action !== 'down' && action !== 'up') return false;
        await page.mouse.move(pixel(x, width), pixel(y, height));
        if (action === 'down') await page.mouse.down({ button: 'left' });
        if (action === 'up') await page.mouse.up({ button: 'left' });
        return true;
      }
      case 'touch': {
        const { action, x, y } = message;
        if (fields.length !== 4 || !coordinate(x) || !coordinate(y)) return false;
        const type = TOUCH_ACTIONS.get(action);
        if (!type || (action === 'down' ? touching : !touching)) return false;
        // Chromium expects the remaining contacts, so end and cancel have none.
        const active = action === 'down' || action === 'move';
        const touchPoints = active ? [{ x: pixel(x, width), y: pixel(y, height) }] : [];
        touchSession ??= await page.context().newCDPSession(page);
        await touchSession.send('Input.dispatchTouchEvent', { type, touchPoints });
        touching = active;
        return true;
      }
      case 'wheel': {
        if (!isWheel(message)) return false;
        const { x, y, dx, dy } = message;
        await page.mouse.move(pixel(x, width), pixel(y, height));
        await page.mouse.wheel(wheelDelta(dx, count), wheelDelta(dy, count));
        return true;
      }
      case 'key':
        if (fields.length !== 2 || !KEYS.has(message.key)) return false;
        await page.keyboard.press(message.key);
        return true;
      case 'text': {
        const { text } = message;
        if (fields.length !== 2 || typeof text !== 'string' || text.length === 0 ||
            text.length > MAX_TEXT_LENGTH || INVALID_TEXT.test(text)) return false;
        await page.keyboard.insertText(text);
        return true;
      }
      default:
        return false;
    }
  };
}
