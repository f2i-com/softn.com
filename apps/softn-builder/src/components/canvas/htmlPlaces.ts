/**
 * Where the elements of an HTML page are on the canvas, and where among them
 * a drop would go.
 *
 * The canvas's own boxes lie one under another, and each works out for
 * itself whether the pointer is above or below its middle. A page's elements
 * lie as its stylesheet puts them, side by side as often as not, so it is
 * worked out here for all of them, from the boxes the browser laid out.
 */

import type { CanvasElement, DropIndicator } from '../../types/builder';
import { branchEnd, canDropInto, isTextNode, takesInline } from '../../utils/blocks';

type Elements = Map<string, CanvasElement>;

/** The mark the drawing of an element carries, by which it is found again. */
export const MARK = 'data-canvas-node';
/** How near an edge the pointer is, in pixels, for a drop to go beside what would also take it. */
const EDGE = 14;

/** Finds the drawing of an element, within the page it is drawn in. */
export type NodeOf = (id: string) => Element | null | undefined;

export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

const around = (a: Box, b: Box): Box => ({ left: Math.min(a.left, b.left), top: Math.min(a.top, b.top), right: Math.max(a.right, b.right), bottom: Math.max(a.bottom, b.bottom) });
const hasSize = (box: Box): boolean => box.right - box.left > 0 || box.bottom - box.top > 0;

/**
 * The box of an element as it is seen: its own, or, for a block and for an
 * element that draws no box itself (`display: contents`), the box around what
 * it holds. Null for one that is not to be seen.
 */
export function boxOf(id: string, elements: Elements, nodeOf: NodeOf): Box | null {
  const own = nodeOf(id)?.getBoundingClientRect();
  if (own && hasSize(own)) return own;
  let box: Box | null = null;
  for (const child of elements.get(id)?.children ?? []) {
    const held = boxOf(child, elements, nodeOf);
    if (held) box = box ? around(box, held) : held;
  }
  return box;
}

const besideEachOther = (a: Box, b: Box): boolean => Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > Math.min(a.bottom - a.top, b.bottom - b.top) / 2;

/** Whether what `parentId` holds lies side by side: seen from what is there, or, with less than two, from its style. */
export function liesInRow(parentId: string, elements: Elements, nodeOf: NodeOf): boolean {
  const boxes: Box[] = [];
  for (const id of elements.get(parentId)?.children ?? []) {
    const box = boxOf(id, elements, nodeOf);
    if (box && boxes.push(box) === 2) return besideEachOther(boxes[0], boxes[1]);
  }
  let current: CanvasElement | undefined = elements.get(parentId);
  while (current?.block) current = current.parentId ? elements.get(current.parentId) : undefined;
  const node = current && nodeOf(current.id);
  if (!node) return false;
  const style = getComputedStyle(node);
  return /flex/.test(style.display) && !/column/.test(style.flexDirection);
}

/** Where among what `parentId` holds the point falls: before the first that is after it, reading as the page lies. */
function placeAmong(parent: CanvasElement, x: number, y: number, elements: Elements, nodeOf: NodeOf): number {
  const row = liesInRow(parent.id, elements, nodeOf);
  const end = branchEnd(parent, elements);
  for (let i = 0; i < end; i++) {
    const box = boxOf(parent.children[i], elements, nodeOf);
    if (!box) continue;
    if (row ? y < box.top || (y <= box.bottom && x < (box.left + box.right) / 2) : y < (box.top + box.bottom) / 2) return i;
  }
  return end;
}

/**
 * Where a drop at this point of the page goes, asked of the innermost element
 * under it and then of each around it: into one that takes it, away from its
 * edges, and beside it otherwise. Null where nothing up to the page has a
 * place for it, or up to `top`, where the elements around it are not of an
 * HTML page and answer for themselves.
 */
export function placeAt(
  under: string,
  x: number,
  y: number,
  dragged: { type: string; id: string | null },
  elements: Elements,
  rootId: string,
  nodeOf: NodeOf,
  top?: string
): DropIndicator | null {
  const context = { elements, draggedId: dragged.id };
  let id: string | null = under;
  while (id) {
    const self = elements.get(id);
    if (!self) return null;
    const into = canDropInto(self, dragged.type, context) && self.componentType !== 'svg';
    if (id === rootId) return into ? { parentId: id, index: placeAmong(self, x, y, elements, nodeOf) } : null;
    const parent: CanvasElement | undefined = self.parentId ? elements.get(self.parentId) : undefined;
    const box = boxOf(id, elements, nodeOf);
    if (!parent) return null;
    if (box) {
      const beside = canDropInto(parent, dragged.type, context) && parent.componentType !== 'svg';
      const row = liesInRow(parent.id, elements, nodeOf);
      const [at, from, to] = row ? [x, box.left, box.right] : [y, box.top, box.bottom];
      const edge = Math.min(EDGE, (to - from) / 4);
      const inside = at > from + edge && at < to - edge;
      // Its words and nothing else: an Icon goes among them, on the side the pointer is.
      const words = takesInline(self, dragged.type) && !isTextNode(self);
      if (into && !words && (inside || !beside)) return { parentId: id, index: placeAmong(self, x, y, elements, nodeOf) };
      if (words && (inside || !beside)) return { parentId: id, index: 0, side: x < (box.left + box.right) / 2 ? 'start' : 'end' };
      // An `#else` is no place to be beside: what goes after it goes in it.
      if (beside) return { parentId: parent.id, index: Math.min(parent.children.indexOf(id) + (at < (from + to) / 2 ? 0 : 1), branchEnd(parent, elements)) };
    }
    if (id === top) return null;
    id = parent.id;
  }
  return null;
}

/** The line that shows a place between elements, as a box to draw: null where the place is an empty element's inside. */
export function lineAt(place: DropIndicator, elements: Elements, nodeOf: NodeOf): Box | null {
  const parent = elements.get(place.parentId);
  if (!parent) return null;
  const row = liesInRow(place.parentId, elements, nodeOf);
  if (place.side) {
    const box = boxOf(place.parentId, elements, nodeOf);
    if (!box) return null;
    const x = place.side === 'start' ? box.left : box.right;
    return { left: x - 1.5, right: x + 1.5, top: box.top, bottom: box.bottom };
  }
  const held = (from: number, step: number): Box | null => {
    for (let i = from; i >= 0 && i < parent.children.length; i += step) {
      const box = boxOf(parent.children[i], elements, nodeOf);
      if (box) return box;
    }
    return null;
  };
  const before = held(place.index - 1, -1);
  const after = held(place.index, 1);
  const beside = after ?? before;
  if (!beside) return null;
  // Half way across the room between the two, where they are neighbours on the page as well as in the source.
  const [end, start] = row ? [before?.right, after?.left] : [before?.bottom, after?.top];
  const between = end !== undefined && start !== undefined && start >= end && start - end < 80 ? (end + start) / 2 : undefined;
  if (row) {
    const x = between ?? (after ? after.left - 2 : beside.right + 2);
    return { left: x - 1.5, right: x + 1.5, top: beside.top, bottom: beside.bottom };
  }
  const y = between ?? (after ? after.top - 2 : beside.bottom + 2);
  return { left: beside.left, right: beside.right, top: y - 1.5, bottom: y + 1.5 };
}
