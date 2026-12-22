/**
 * An HTML page on the canvas, for the keyboard and for a screen reader: a
 * row for each of its elements, in the order of the page.
 *
 * What is drawn is the app's own markup, whose buttons and fields must not be
 * reached here, and whose roles are what its author gave them. The rows are
 * the canvas's: they carry the names and the keys an element drawn in a box
 * of the canvas has. The one that has the focus lies over the drawing of its
 * element, so the ring is where the element is.
 */

import React, { useMemo } from 'react';
import { useCanvasStore } from '../../stores/canvasStore';
import { elementLabel, isTextNode, wordsOf } from '../../utils/blocks';
import { blockHeaderText } from '../../utils/sourceGenerator';
import { branchesAround, useChosenBranches } from '../../utils/drawnBranches';
import { isDrawnTag, isShape } from '../../utils/nativeDrawing';
import { startTyping, takesTyping, nodeOf } from './HtmlElements';
import { boxOf } from './htmlPlaces';
import type { CanvasElement } from '../../types/builder';

type Elements = Map<string, CanvasElement>;

/** Put the focus on the row of an element, where it has one. */
export function focusRow(id: string): void {
  document.querySelector<HTMLElement>(`[data-canvas-element-id="${id}"][data-canvas-row]`)?.focus({ preventScroll: true });
}

/** Lay a row over the drawing of its element, so what the browser draws around the row is around the element. */
export function placeRow(row: HTMLElement): void {
  const box = boxOf(row.dataset.canvasElementId ?? '', useCanvasStore.getState().elements, nodeOf);
  const origin = row.offsetParent?.getBoundingClientRect();
  if (!box || !origin) return row.removeAttribute('style');
  row.style.cssText = `position:absolute;clip-path:none;left:${box.left - origin.left}px;top:${box.top - origin.top}px;width:${box.right - box.left}px;height:${box.bottom - box.top}px`;
}

function nameOf(element: CanvasElement): string {
  if (element.block) return `${blockHeaderText(element) ?? element.componentType} block`;
  if (isTextNode(element)) return `The words ${elementLabel(element)}`;
  const words = wordsOf(element)?.trim();
  return words ? `${element.componentType}, ${words.length > 60 ? `${words.slice(0, 60)}…` : words}` : element.componentType;
}

/** The elements that have a row, with how deep each is. One a component holds has the canvas's own box. */
function rowsOf(ids: readonly string[], depth: number, elements: Elements): { id: string; depth: number }[] {
  const rows: { id: string; depth: number }[] = [];
  const visit = (id: string, level: number): void => {
    const element = elements.get(id);
    if (!element) return;
    const type = element.componentType;
    if (!element.block && !isTextNode(element) && !isDrawnTag(type) && !isShape(type)) return;
    rows.push({ id, depth: level });
    for (const child of element.children) visit(child, level + 1);
  };
  for (const id of ids) visit(id, depth);
  return rows;
}

/** The elements of the page in its order: what the arrow keys go through, whatever draws each. */
function inOrder(elements: Elements, rootId: string): string[] {
  const order: string[] = [];
  const visit = (id: string): void => {
    order.push(id);
    elements.get(id)?.children.forEach(visit);
  };
  elements.get(rootId)?.children.forEach(visit);
  return order;
}

/** Where a key of the arrows goes from `id`, or null for one that goes nowhere. */
export function elementByKey(key: string, id: string): string | null {
  const { elements, rootId } = useCanvasStore.getState();
  const order = inOrder(elements, rootId);
  const at = order.indexOf(id);
  const parent = elements.get(id)?.parentId ?? null;
  const to = {
    ArrowDown: order[at + 1],
    ArrowUp: order[at - 1],
    Home: order[0],
    End: order[order.length - 1],
    ArrowRight: elements.get(id)?.children[0],
    ArrowLeft: parent === rootId ? undefined : parent,
  }[key];
  return to ?? null;
}

interface RowProps {
  element: CanvasElement;
  depth: number;
  selected: boolean;
  focused: boolean;
  onFocusRow?: (id: string) => void;
}

const Row = React.memo(function Row({ element, depth, selected, focused, onFocusRow }: RowProps) {
  const { id } = element;
  return (
    <div
      role="treeitem"
      data-canvas-treeitem="true"
      data-canvas-element-id={id}
      data-canvas-row=""
      tabIndex={focused ? 0 : -1}
      aria-selected={selected}
      aria-level={depth + 1}
      aria-label={nameOf(element)}
      onFocus={(event) => {
        for (const { headId, branchId } of branchesAround(id, useCanvasStore.getState().elements)) useChosenBranches.getState().choose(headId, branchId);
        onFocusRow?.(id);
        const row = event.currentTarget;
        // Once a branch that was not drawn is.
        requestAnimationFrame(() => {
          placeRow(row);
          if (row === document.activeElement) nodeOf(id)?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
        });
      }}
      onBlur={(event) => event.currentTarget.removeAttribute('style')}
      onKeyDown={(event) => {
        if (event.ctrlKey || event.metaKey || event.altKey) return;
        const store = useCanvasStore.getState();
        if (event.key === 'F2' || event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          event.stopPropagation();
          const already = store.selectedIds.length === 1 && store.selectedIds[0] === id;
          // Enter picks it, and Enter again types in it.
          if ((event.key === 'F2' || (event.key === 'Enter' && already && !event.shiftKey)) && takesTyping(element)) {
            store.selectElement(id);
            startTyping(id);
          } else if (!already || event.shiftKey) store.selectElement(id, event.shiftKey);
          return;
        }
        const to = elementByKey(event.key, id);
        if (to === null && !/^(?:Arrow|Home|End)/.test(event.key)) return;
        event.preventDefault();
        event.stopPropagation();
        if (to) document.querySelector<HTMLElement>(`[data-canvas-element-id="${to}"]`)?.focus({ preventScroll: true });
      }}
    />
  );
});

export function HtmlRows({ ids, depth, focusedElementId, onTreeFocusChange }: { ids: readonly string[]; depth: number; focusedElementId: string | null; onTreeFocusChange?: (id: string) => void }) {
  const elements = useCanvasStore((s) => s.elements);
  // Listened for here, once, and handed to the rows: a thousand of them listening made each press a thousand questions.
  const selectedIds = useCanvasStore((s) => s.selectedIds);
  const rows = useMemo(() => rowsOf(ids, depth, elements), [ids, depth, elements]);
  const selected = useMemo(() => new Set(selectedIds), [selectedIds]);
  return (
    <div role="presentation" data-html-rows="">
      {rows.map((row) => (
        <Row key={row.id} element={elements.get(row.id)!} depth={row.depth} selected={selected.has(row.id)} focused={row.id === focusedElementId} onFocusRow={onTreeFocusChange} />
      ))}
    </div>
  );
}
