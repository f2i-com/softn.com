/**
 * Picking an element up and putting it down, the same wherever on the canvas
 * it is drawn: in the canvas's own boxes (CanvasElement.tsx) and in an HTML
 * page drawn as itself (HtmlElements.tsx).
 */

import type React from 'react';
import { useCanvasStore } from '../../stores/canvasStore';
import { useHistoryStore } from '../../stores/historyStore';
import { addDropped } from '../../utils/pageDrop';
import type { CanvasElement } from '../../types/builder';

/**
 * The pointer events an element has already answered. An element inside
 * another is under the pointer together with it, and both hear the pointer
 * move: the inner one hears first and its answer is the one that counts.
 * The outer one used to hear last and overwrite it, so a drop over a Card
 * in a Stack always went to the Stack.
 */
export const answered = new WeakSet<Event>();

/** What is being dragged, as the type the drop rules ask about. */
export function draggedTypeOf(state: { draggedType: string | null; draggedElementId: string | null; elements: Map<string, CanvasElement> }): string | null {
  if (state.draggedType) return state.draggedType;
  return state.draggedElementId ? state.elements.get(state.draggedElementId)?.componentType ?? null : null;
}

/** Whether `childId` is somewhere inside `parentId`. */
export function isDescendantOf(elements: Map<string, CanvasElement>, childId: string, parentId: string): boolean {
  let current = elements.get(childId);
  while (current && current.parentId) {
    if (current.parentId === parentId) return true;
    current = elements.get(current.parentId);
  }
  return false;
}

/** How far the pointer goes, both ways together, before a press is a drag. */
const DRAG_FROM = 5;

/** A press on the element `id`: it is picked up once the pointer has moved a little. */
export function pressOn(id: string, x: number, y: number): void {
  let picked = false;
  const move = (event: MouseEvent) => {
    if (picked || Math.abs(event.clientX - x) + Math.abs(event.clientY - y) < DRAG_FROM) return;
    picked = true;
    useCanvasStore.getState().setDraggedElementId(id);
  };
  const up = () => {
    window.removeEventListener('mousemove', move);
    window.removeEventListener('mouseup', up);
  };
  window.addEventListener('mousemove', move);
  window.addEventListener('mouseup', up);
}

/** Let go over the element `id`: what is dragged goes where the canvas shows it would. */
export function letGoOver(id: string | null, event: React.MouseEvent): void {
  const state = useCanvasStore.getState();
  const place = state.dropIndicator;
  if (!place) return;
  if (state.draggedType) {
    event.stopPropagation();
    addDropped(state.draggedType, place.parentId, place.index, place.side, () => useHistoryStore.getState().push(state.elements, state.rootId));
    state.setDraggedType(null);
    state.setDropIndicator(null);
  } else if (state.draggedElementId && state.draggedElementId !== id) {
    event.stopPropagation();
    state.moveElement(state.draggedElementId, place.parentId, place.index, place.side);
    // A step to undo, when something moved: let go where it was, it is none.
    if (useCanvasStore.getState().elements !== state.elements) useHistoryStore.getState().push(state.elements, state.rootId);
    state.setDraggedElementId(null);
    state.setDropIndicator(null);
  }
}
