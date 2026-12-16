import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GUEST_LEGACY_V1_SOURCE } from '../src/guest-legacy-v1';

// Use the worker's actual v1 components and hook scheduler. Jsdom doesn't lay
// out elements, so supply the rectangles that the host attaches to pointerdown.
interface Guest {
  __softnUiH(name: string, props: object, child?: string): unknown;
  __softnUiRender(node: unknown, root: HTMLElement): void;
}
let root: HTMLElement;
let guest: Guest;
afterEach(() => { vi.unstubAllGlobals(); });
beforeEach(() => {
  root = document.body.appendChild(document.createElement('div'));
  guest = new Function('globalThis', GUEST_LEGACY_V1_SOURCE + '\nreturn globalThis;')({document});
  return () => {
    guest.__softnUiRender(null, root);
    root.remove();
  };
});

async function mount(name: string, props: object) {
  guest.__softnUiRender(guest.__softnUiH(name, props, 'Tile'), root);
  await Promise.resolve(); // Install the component's window listeners.
  return root.firstElementChild as HTMLElement;
}

async function pointer(target: Element, type: string, clientX: number, clientY: number, pointerId = 7, extra = {}) {
  const event = new MouseEvent(type, {clientX, clientY, bubbles: true, buttons: type === 'pointerup' ? 0 : 1});
  Object.assign(event, {pointerId, pointerType: 'touch', isPrimary: true, ...extra});
  target.dispatchEvent(event);
  await Promise.resolve();
}

const board = {left: 39, top: 218, width: 312, height: 200};
async function drag(tile: HTMLElement, parentRect: typeof board, [left, top]: [number, number], [dx, dy]: [number, number]) {
  const dragRect = {left: parentRect.left + left, top: parentRect.top + top, width: 84, height: 56};
  const x = dragRect.left + 20, y = dragRect.top + 15;
  await pointer(tile, 'pointerdown', x, y, 7, {dragRect, parentRect});
  await pointer(tile, 'pointermove', x + dx, y + dy);
  await pointer(tile, 'pointerup', x + dx, y + dy);
}

function expectOffset(tile: HTMLElement, x: number, y: number) {
  expect(tile.style.transform.replaceAll(' ', '')).toBe('translate3d(' + x + 'px,' + y + 'px,0)');
}

describe('legacy Draggable', () => {
  it.each([
    {axis: 'both', left: 10, top: 12, x: 40, y: 30},
    {axis: 'x', left: 102, top: 74, x: 40, y: 0},
    {axis: 'y', left: 194, top: 12, x: 0, y: 30},
  ])('uses parent-local bounds for the $axis axis', async ({axis, left, top, x, y}) => {
    const tile = await mount('Draggable', {bounds: 'parent', axis: axis === 'both' ? undefined : axis});
    await drag(tile, board, [left, top], [40, 30]);
    expectOffset(tile, x, y);
  });

  it('recomputes bounds after scrolling and clamps repeated drags four pixels inside each edge', async () => {
    const tile = await mount('Draggable', {bounds: 'parent'});
    await drag(tile, board, [10, 12], [40, 30]);
    expectOffset(tile, 40, 30);

    const scrolled = {...board, left: 121, top: -15};
    await drag(tile, scrolled, [50, 42], [20, 40]);
    expectOffset(tile, 60, 70);

    await drag(tile, scrolled, [70, 82], [800, 800]);
    expectOffset(tile, board.width - 84 - 4 - 10, board.height - 56 - 4 - 12);
    await drag(tile, scrolled, [224, 140], [-800, -800]);
    expectOffset(tile, 4 - 10, 4 - 12);
  });

  it('ignores moves and releases from another finger', async () => {
    const tile = await mount('Draggable', {});
    await pointer(tile, 'pointerdown', 10, 20);
    await pointer(tile, 'pointermove', 80, 90, 8);
    await pointer(tile, 'pointerup', 80, 90, 8);
    expectOffset(tile, 0, 0);
    await pointer(tile, 'pointermove', 19, 30);
    await pointer(tile, 'pointerup', 19, 30);
    await pointer(tile, 'pointermove', 90, 90);
    expectOffset(tile, 9, 10);
  });

  it('clamps on resize but ignores late position-only measurements during a fast drag', async () => {
    let measure!: () => void;
    const disconnect = vi.fn();
    vi.stubGlobal('ResizeObserver', class {
      constructor(callback: () => void) { measure = callback; }
      observe() {}
      disconnect = disconnect;
    });
    const tile = await mount('Draggable', {bounds: 'parent'});
    const rect = new DOMRect(board.left + 10, board.top + 12, 84, 56);
    tile.getBoundingClientRect = () => rect;
    root.getBoundingClientRect = () => new DOMRect(board.left, board.top, board.width, board.height);
    measure();
    await pointer(tile, 'pointerdown', 60, 240, 7, {dragRect: rect, parentRect: board});
    await pointer(tile, 'pointermove', 240, 270);
    // The host measures a translated box a frame behind the finger.
    rect.x += 120;
    measure();
    await pointer(tile, 'pointermove', 300, 280);
    expectOffset(tile, 214, 40);
    rect.x = board.left + 10 + 214;
    rect.y += 40;
    root.getBoundingClientRect = () => new DOMRect(board.left, board.top, 240, board.height);
    measure();
    await Promise.resolve();
    expectOffset(tile, 142, 40);
    await pointer(tile, 'pointermove', 294, 281);
    expectOffset(tile, 136, 41);
    guest.__softnUiRender(null, root);
    expect(disconnect).toHaveBeenCalledOnce();
  });
});

it('includes the row gap when deciding how many sortable rows a drag crosses', async () => {
  const onReorder = vi.fn();
  const list = await mount('SortableList', {items: ['A', 'B', 'C'], onReorder});
  const handle = list.querySelector('.softn-drag-handle')!;
  await pointer(handle, 'pointerdown', 10, 40, 7, {itemHeight: 52, itemStride: 60});
  await pointer(handle, 'pointermove', 10, 124);
  await pointer(handle, 'pointerup', 10, 124);
  expect(onReorder).toHaveBeenCalledExactlyOnceWith(['B', 'A', 'C']);
});

it('cancelling a legacy SortableList drag restores the order and leaves the next drag usable', async () => {
  const onReorder = vi.fn();
  const list = await mount('SortableList', {items: ['A', 'B', 'C'], onReorder});
  const handle = list.querySelector('.softn-drag-handle')!;
  const begin = () => pointer(handle, 'pointerdown', 10, 40, 7, {itemHeight: 52});
  await begin();
  await pointer(handle, 'pointermove', 10, 160);
  expect(list.querySelector('[data-drop-target="true"]')?.textContent).toContain('C');
  await pointer(handle, 'pointercancel', 10, 160);
  expect(list.querySelector('[data-dragging="true"]')).toBeNull();
  expect(onReorder).not.toHaveBeenCalled();

  await begin();
  await pointer(handle, 'pointermove', 10, 160);
  await pointer(handle, 'pointerup', 10, 160, 8);
  expect(onReorder).not.toHaveBeenCalled();
  await pointer(handle, 'pointerup', 10, 160);
  expect(onReorder).toHaveBeenCalledExactlyOnceWith(['B', 'C', 'A']);
});
