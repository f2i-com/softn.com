/**
 * What the canvas draws over an HTML page: the outline and name of what is
 * pointed at and what is selected, and where a drop would go. It lies over
 * the page and is no part of it, so nothing in the page moves for it.
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useCanvasStore } from '../../stores/canvasStore';
import { isContinuationType, isTextNode } from '../../utils/blocks';
import { blockHeaderText } from '../../utils/sourceGenerator';
import { branchesAround, branchesOfBlock, standsInHtml } from '../../utils/drawnBranches';
import { isDrawnTag, isShape } from '../../utils/nativeDrawing';
import { drawnBranches, nodeOf, usePointed, useTyping } from './HtmlElements';
import { boxOf, lineAt, type Box } from './htmlPlaces';
import { placeRow } from './HtmlRows';
import type { CanvasElement } from '../../types/builder';

type Elements = Map<string, CanvasElement>;

interface Placed {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface Shown {
  hovered: { box: Placed; name: string } | null;
  selected: { id: string; box: Placed }[];
  /** The name of what is selected, and the branches that are a press away from it. */
  label: { box: Placed; name: string; branches: { id: string; text: string; drawn: boolean }[] } | null;
  into: Placed | null;
  line: Placed | null;
}

const NOTHING: Shown = { hovered: null, selected: [], label: null, into: null, line: null };
/** Room for a name above an element; with less it is written inside it. */
const LABEL = 20;

const nameOf = (element: CanvasElement): string => (isTextNode(element) ? 'words' : element.block ? blockHeaderText(element) ?? element.componentType : element.componentType);

/** The branches to offer beside a selected element: those of the block it is in, and of the blocks it holds that are not drawn. */
function branchesNear(id: string, elements: Elements): { id: string; text: string; drawn: boolean }[] {
  const near: string[] = [];
  const nearest = branchesAround(id, elements)[0];
  const head = nearest && elements.get(nearest.headId);
  if (head) near.push(...branchesOfBlock(head, elements));
  for (const child of elements.get(id)?.children ?? []) {
    const block = elements.get(child);
    if (!block?.block || isContinuationType(block.componentType) || block === head) continue;
    near.push(...branchesOfBlock(block, elements).filter((branch) => branch !== drawnBranches.get(child)));
  }
  return near
    .filter((branch) => branch !== id)
    .slice(0, 4)
    .map((branch) => {
      const element = elements.get(branch)!;
      const headId = isContinuationType(element.componentType) ? element.parentId ?? branch : branch;
      return { id: branch, text: nameOf(element), drawn: drawnBranches.get(headId) === branch };
    });
}

export function HtmlOverlay({ ids, pageId }: { ids: readonly string[]; pageId?: string }) {
  const layer = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState<Shown>(NOTHING);
  const frame = useRef(0);

  const measure = useCallback(() => {
    frame.current = 0;
    const node = layer.current;
    if (!node) return;
    const { elements, rootId, selectedIds, dropIndicator, draggedType, draggedElementId } = useCanvasStore.getState();
    const pointed = usePointed.getState().id;
    const origin = node.getBoundingClientRect();
    const place = (box: Box | null): Placed | null =>
      box && { left: box.left - origin.left, top: box.top - origin.top, width: box.right - box.left, height: box.bottom - box.top };
    const isMine = (id: string) => standsInHtml(id, elements, (type) => isDrawnTag(type) || isShape(type), pageId !== undefined, rootId) && id !== rootId && (pageId !== undefined || ids.some((top) => top === id || isIn(elements, id, top)));
    const boxed = (id: string) => (isMine(id) ? place(boxOf(id, elements, nodeOf)) : null);
    const dragging = draggedType !== null || draggedElementId !== null;

    const selected = dragging ? [] : selectedIds.flatMap((id) => { const box = boxed(id); return box ? [{ id, box }] : []; });
    const last = selected.length === 1 ? selected[0] : undefined;
    const hoveredBox = pointed && !dragging && !selectedIds.includes(pointed) && elements.has(pointed) ? boxed(pointed) : null;
    const target = dropIndicator && (isMine(dropIndicator.parentId) || dropIndicator.parentId === pageId || besideTop(elements, dropIndicator, ids)) ? dropIndicator : null;

    setShown({
      hovered: hoveredBox && { box: hoveredBox, name: nameOf(elements.get(pointed!)!) },
      selected,
      label: last ? { box: last.box, name: nameOf(elements.get(last.id)!), branches: branchesNear(last.id, elements) } : null,
      into: target ? boxed(target.parentId) : null,
      line: target ? place(lineAt(target, elements, nodeOf)) : null,
    });
    const row = document.activeElement;
    if (row instanceof HTMLElement && row.hasAttribute('data-canvas-row') && node.parentElement?.contains(row)) placeRow(row);
  }, [ids, pageId]);

  const ask = useCallback(() => {
    frame.current ||= requestAnimationFrame(measure);
  }, [measure]);

  // Measured before it is painted where the page itself changed, and once a frame for what follows the pointer.
  const elements = useCanvasStore((s) => s.elements);
  const selectedIds = useCanvasStore((s) => s.selectedIds);
  const dragged = useCanvasStore((s) => s.draggedElementId);
  useLayoutEffect(ask, [ask, elements, selectedIds]);
  useEffect(() => {
    const stop = useCanvasStore.subscribe((now, before) => {
      if (now.dropIndicator !== before.dropIndicator || now.draggedElementId !== before.draggedElementId || now.draggedType !== before.draggedType) ask();
    });
    const stopPointed = usePointed.subscribe(ask);
    const page = layer.current?.parentElement;
    // A picture that has come, a part of the page that was scrolled, another width.
    page?.addEventListener('load', ask, true);
    page?.addEventListener('scroll', ask, true);
    // Words typed on the page.
    page?.addEventListener('input', ask, true);
    const sized = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(ask);
    if (page) sized?.observe(page);
    void document.fonts?.ready.then(ask);
    return () => {
      stop();
      stopPointed();
      page?.removeEventListener('load', ask, true);
      page?.removeEventListener('scroll', ask, true);
      page?.removeEventListener('input', ask, true);
      sized?.disconnect();
      cancelAnimationFrame(frame.current);
      frame.current = 0;
    };
  }, [ask]);

  // What is being moved is faint where it still is.
  useEffect(() => {
    const node = dragged ? nodeOf(dragged) : null;
    node?.setAttribute('data-canvas-dragged', '');
    return () => node?.removeAttribute('data-canvas-dragged');
  }, [dragged]);

  const typing = useTyping((s) => s.id !== null);
  const { hovered, selected, label, into, line } = shown;
  return (
    <div ref={layer} data-html-overlay="">
      {hovered && !typing && (
        <div data-canvas-hover="" style={hovered.box}>
          <span data-canvas-name="" data-inside={hovered.box.top < LABEL ? '' : undefined}>{hovered.name}</span>
        </div>
      )}
      {selected.map(({ id, box }) => <div key={id} data-selection-outline="true" style={box} />)}
      {label && !typing && (
        <div data-canvas-label="" style={{ left: Math.max(0, label.box.left), top: label.box.top < LABEL ? label.box.top + 2 : label.box.top - LABEL }}>
          <span data-canvas-name="">{label.name}</span>
          {label.branches.map((branch) => (
            <button
              key={branch.id}
              type="button"
              // The canvas is one stop for Tab: a branch is a row like any other, which the arrow keys reach.
              tabIndex={-1}
              data-canvas-branch=""
              aria-pressed={branch.drawn}
              title={branch.drawn ? 'Select this block' : 'Show this branch'}
              onMouseDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation();
                useCanvasStore.getState().selectElement(branch.id);
              }}
            >
              {branch.text}
            </button>
          ))}
        </div>
      )}
      {into && <div data-canvas-into={line ? '' : 'empty'} style={into} />}
      {line && <div data-drop-line="" style={line} />}
    </div>
  );
}

function isIn(elements: Elements, id: string, top: string): boolean {
  let current = elements.get(id);
  while (current?.parentId) {
    if (current.parentId === top) return true;
    current = elements.get(current.parentId);
  }
  return false;
}

/** Whether a place among the canvas's own boxes is beside the HTML drawn here, which then shows the line for it. */
function besideTop(elements: Elements, place: { parentId: string; index: number }, ids: readonly string[]): boolean {
  const children = elements.get(place.parentId)?.children ?? [];
  const next = children[place.index] ?? children[place.index - 1];
  return next !== undefined && ids.includes(next) && elements.get(next)?.parentId === place.parentId;
}
