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

function wheelDelta(value) {
  return Math.max(-MAX_WHEEL_PX, Math.min(value, MAX_WHEEL_PX));
}

/** Translate a decoded JSON input message into a fixed set of guest-page actions. */
export function createInput(page, viewport) {
  const { width, height } = viewport;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1) {
    throw new RangeError('Guest viewport dimensions must be positive integers');
  }
  let touchSession;
  let touching = false;

  return async function apply(message) {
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
        const { x, y, dx, dy } = message;
        if (fields.length !== 5 || !coordinate(x) || !coordinate(y)) return false;
        if (!Number.isFinite(dx) || !Number.isFinite(dy)) return false;
        await page.mouse.move(pixel(x, width), pixel(y, height));
        await page.mouse.wheel(wheelDelta(dx), wheelDelta(dy));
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
