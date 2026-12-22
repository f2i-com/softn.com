/**
 * An HTML page on the canvas, drawn as it is in the app.
 *
 * Every element of a page used to be a grey box with its tag in it and
 * "Native div element. Use Preview to run its styles and behavior." under
 * it, one box in another. They are drawn as themselves here, with the page's
 * own stylesheet (utils/pageStyles.ts), and nothing of the canvas's is put
 * among them: an element in a grid is a child of the grid, and the last one
 * is `:last-child`. What each is given is utils/nativeDrawing.ts's to say.
 *
 * What is drawn is a picture of the page, for the eye and the pointer.
 * Outlines, labels and the line where a drop would go lie over it
 * (HtmlOverlay.tsx), and the keyboard and a screen reader are given a row for
 * each element (HtmlRows.tsx): a page's own `<button>` or `<input>` can be
 * neither focused nor pressed, and keeps the `role` its author gave it.
 *
 * A component of the library among the elements is drawn as the canvas draws
 * it anywhere (CanvasElement.tsx).
 */

import React, { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { create } from 'zustand';
import { useCanvasStore } from '../../stores/canvasStore';
import { useHistoryStore } from '../../stores/historyStore';
import { acceptsChildren, hasTextField, isTextNode } from '../../utils/blocks';
import { blockHeaderText } from '../../utils/sourceGenerator';
import { branchContent, branchesAround, drawnBranch, sampleItem, useChosenBranches } from '../../utils/drawnBranches';
import { CONTROLS, drawnAttributes, holdsNothing, isDrawnTag, isShape, PLAIN_TEXT_IN, type Surroundings } from '../../utils/nativeDrawing';
import { wordsWritten, type Values } from '../../utils/writtenValues';
import { answered, draggedTypeOf, isDescendantOf, letGoOver, pressOn } from './canvasDrag';
import { MARK, placeAt } from './htmlPlaces';
import { HtmlOverlay } from './HtmlOverlay';
import { HtmlRows, focusRow } from './HtmlRows';
import type { CanvasElement } from '../../types/builder';

/** What the page around an element gives its drawing (htmlSurroundings.ts). */
export interface HtmlSurroundings {
  around: Surroundings;
  /** What the page's names start as. */
  values: Values;
  /** The first record of each collection, with the names a loop may have it by. */
  records: readonly { names: readonly string[]; record: Record<string, unknown> }[];
}

export const SurroundingsContext = createContext<HtmlSurroundings>({ around: { size: { width: 1024, height: 720 }, fileUrl: () => '' }, values: {}, records: [] });
/** The page's names, and those of the loops around an element. */
const ValuesContext = createContext<Values | null>(null);

type DrawComponent = (id: string, depth: number) => React.ReactNode;
const ComponentContext = createContext<DrawComponent>(() => null);

/** Where each element is drawn now, and which branch of each block is. */
export const drawnNodes = new Map<string, Element>();
export const drawnBranches = new Map<string, string | null>();

/** The drawing of an element of this page, or of a component on it. */
export function nodeOf(id: string): Element | null {
  return drawnNodes.get(id) ?? document.querySelector(`[data-canvas-element-id="${id}"]:not([data-canvas-row])`);
}

const drawnAs = (id: string) => (node: Element | null) => {
  if (node) drawnNodes.set(id, node);
  else drawnNodes.delete(id);
};
function useMark(id: string) {
  return useMemo(() => ({ [MARK]: id, ref: drawnAs(id) }), [id]);
}

/** The element under the pointer. Not in the canvas's store, which every panel listens to: the pointer crosses a page's elements many times a second. */
export const usePointed = create<{ id: string | null }>(() => ({ id: null }));

/** The element whose words are being typed on the page itself. */
export const useTyping = create<{ id: string | null }>(() => ({ id: null }));

/** Whether the words of an element are typed where they stand: it is a run of words, or holds nothing else. */
export function takesTyping(element: CanvasElement | undefined): boolean {
  if (!element || element.block) return false;
  if (isTextNode(element)) return true;
  const type = element.componentType;
  return isDrawnTag(type) && element.children.length === 0 && hasTextField(type) && !CONTROLS.has(type) && !holdsNothing(type);
}

export function startTyping(id: string): boolean {
  if (!drawnNodes.has(id) || !takesTyping(useCanvasStore.getState().elements.get(id))) return false;
  useTyping.setState({ id });
  return true;
}

/** Put text where the caret is, as if it were typed. */
const insert = (text: string): void => void document.execCommand?.('insertText', false, text);

function TypedWords({ id, text }: { id: string; text: string }) {
  const field = useRef<HTMLSpanElement>(null);
  const finished = useRef(false);
  const finish = (keep: boolean, refocus: boolean) => {
    if (finished.current) return;
    finished.current = true;
    const words = field.current?.textContent ?? text;
    const { elements, rootId, updateElementProps } = useCanvasStore.getState();
    if (keep && words !== text && elements.has(id)) {
      updateElementProps(id, { children: words });
      // A page that cannot be written back refuses the edit, and then there is no step to undo.
      if (useCanvasStore.getState().elements !== elements) useHistoryStore.getState().push(elements, rootId);
    }
    useTyping.setState({ id: null });
    if (refocus) requestAnimationFrame(() => focusRow(id));
  };
  useLayoutEffect(() => {
    const node = field.current!;
    // Set once and then the browser's: React would put the words back as they were at every draw.
    node.textContent = text;
    node.focus({ preventScroll: true });
    getSelection()?.selectAllChildren(node);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const own = (event: React.SyntheticEvent) => event.stopPropagation();
  return (
    <span
      ref={field}
      contentEditable="true"
      suppressContentEditableWarning
      role="textbox"
      aria-label="Words"
      data-canvas-typing=""
      spellCheck={false}
      onMouseDown={own}
      onClick={(event) => {
        // In a link or a label the press is still theirs to follow.
        event.preventDefault();
        event.stopPropagation();
      }}
      onDoubleClick={own}
      onPaste={(event) => {
        event.preventDefault();
        insert(event.clipboardData.getData('text/plain').replace(/\s*\r?\n\s*/g, ' '));
      }}
      onDrop={(event) => event.preventDefault()}
      onBlur={() => finish(true, false)}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.nativeEvent.isComposing) return;
        if (event.key === 'Enter' || event.key === 'Escape') {
          event.preventDefault();
          finish(event.key === 'Enter', true);
        } else if (event.key === ' ') {
          // In a button a space presses the button.
          event.preventDefault();
          insert(' ');
        } else if ((event.ctrlKey || event.metaKey) && ['b', 'i', 'u'].includes(event.key.toLowerCase())) event.preventDefault();
      }}
      onKeyUp={(event) => {
        if (event.key === ' ') event.preventDefault();
      }}
    />
  );
}

/** An element's words, with an expression that is not known here set as the code it is. */
function drawnWords(text: string, values: Values): React.ReactNode {
  return wordsWritten(text, values).map((part, index) => (part.expression ? React.createElement('softn-value', { key: index }, part.text) : part.text));
}

const HtmlNode = React.memo(function HtmlNode({ id, depth, plain }: { id: string; depth: number; plain: boolean }) {
  // Not listened for: what kind of thing an element is never changes, and one that is taken away is taken from what holds it.
  const element = useCanvasStore.getState().elements.get(id);
  if (!element) return null;
  const kind = element.componentType;
  if (element.block) return <HtmlBlock id={id} depth={depth} plain={plain} />;
  if (kind === '#text') return <HtmlWords id={id} plain={plain} />;
  if (kind === 'details' || kind === 'dialog') return <HtmlOpening id={id} depth={depth} />;
  if (isDrawnTag(kind)) {
    return (
      <KeepsToItself id={id}>
        <HtmlElement id={id} depth={depth} />
      </KeepsToItself>
    );
  }
  return <ComponentAmongHtml id={id} depth={depth} />;
});

/** One element that cannot be drawn is said to be one, and the page is drawn around it. Its next change is tried afresh. */
class KeepsToItself extends React.Component<{ id: string; children: React.ReactNode }, { failed: boolean }> {
  state = { failed: false };
  stop?: () => void;

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  componentDidCatch(error: unknown): void {
    const { id } = this.props;
    console.warn('[Canvas] An element could not be drawn:', error);
    this.stop ??= useCanvasStore.subscribe((now, before) => {
      if (now.elements.get(id) === before.elements.get(id)) return;
      this.stop?.();
      this.stop = undefined;
      this.setState({ failed: false });
    });
  }

  componentWillUnmount(): void {
    this.stop?.();
  }

  render(): React.ReactNode {
    if (!this.state.failed) return this.props.children;
    const { id } = this.props;
    return React.createElement('softn-branch', { [MARK]: id, ref: drawnAs(id), 'data-canvas-draw-failed': 'true' }, 'This element could not be drawn as its properties stand.');
  }
}

/**
 * A component among the elements. By itself, because how it is drawn is
 * another function each time the focus moves: asked for by every element, a
 * press on one of a thousand drew them all again.
 */
function ComponentAmongHtml({ id, depth }: { id: string; depth: number }) {
  return <>{useContext(ComponentContext)(id, depth)}</>;
}

function HtmlWords({ id, plain }: { id: string; plain: boolean }) {
  const text = useCanvasStore((s) => String(s.elements.get(id)?.props.children ?? ''));
  const values = useValues();
  const typing = useTyping((s) => s.id === id);
  const mark = useMark(id);
  if (plain) return <>{wordsWritten(text, values).map((part) => part.text).join('')}</>;
  return React.createElement('softn-words', mark, typing ? <TypedWords id={id} text={text} /> : drawnWords(text, values));
}

function useValues(): Values {
  const page = useContext(SurroundingsContext);
  return useContext(ValuesContext) ?? page.values;
}

function HtmlChildren({ ids, depth, plain }: { ids: readonly string[]; depth: number; plain: boolean }) {
  const elements = useCanvasStore.getState().elements;
  return (
    <>
      {ids.map((id) => (
        <React.Fragment key={id}>
          {!plain && elements.get(id)?.spaceBefore && ' '}
          <HtmlNode id={id} depth={depth} plain={plain} />
        </React.Fragment>
      ))}
    </>
  );
}

/** A closed `<details>` or `<dialog>` is open while something in it is what is selected. */
function HtmlOpening({ id, depth }: { id: string; depth: number }) {
  const workedIn = useCanvasStore((s) => s.selectedIds.length === 1 && isDescendantOf(s.elements, s.selectedIds[0], id));
  return <HtmlElement id={id} depth={depth} opened={workedIn} />;
}

function HtmlElement({ id, depth, opened = false }: { id: string; depth: number; opened?: boolean }) {
  const element = useCanvasStore((s) => s.elements.get(id));
  const { around } = useContext(SurroundingsContext);
  const values = useValues();
  const typing = useTyping((s) => s.id === id);
  const mark = useMark(id);
  const type = element?.componentType ?? '';
  const attributes = useMemo(() => (element ? drawnAttributes(element, values, around) : {}), [element, values, around]);
  const bare = element !== undefined && element.children.length === 0 && acceptsChildren(element) && !CONTROLS.has(type);
  useEmptyPlace(id, bare, attributes);
  if (!element) return null;

  const words = element.props.children;
  const plain = PLAIN_TEXT_IN.has(type);
  let content: React.ReactNode;
  if (holdsNothing(type) || type === 'textarea') content = undefined;
  else if (type === 'svg') content = <Shapes ids={element.children} />;
  else if (typing) content = <TypedWords id={id} text={String(words ?? '')} />;
  else if (element.children.length > 0) content = <HtmlChildren ids={element.children} depth={depth + 1} plain={plain} />;
  else if (typeof words === 'string') content = plain ? wordsWritten(words, values).map((part) => part.text).join('') : drawnWords(words, values);
  else if (typeof words === 'number') content = words;
  return React.createElement(type, { ...attributes, ...(opened ? { open: true } : {}), ...mark }, content);
}

/**
 * A container with nothing in it has to be a place to put something, and
 * mostly draws nothing at all. It is given a size where it has none; one its
 * stylesheet draws (a dot, a coloured bar) is left as it is.
 */
function useEmptyPlace(id: string, bare: boolean, attributes: Record<string, unknown>): void {
  useLayoutEffect(() => {
    const node = drawnNodes.get(id);
    if (!node || !bare) return;
    const box = node.getBoundingClientRect();
    if (box.width >= 1 && box.height >= 1) return;
    node.setAttribute('data-canvas-empty', getComputedStyle(node).display === 'inline' ? 'line' : 'block');
    return () => node.removeAttribute('data-canvas-empty');
  }, [id, bare, attributes]);
}

/** What an `svg` holds, drawn and not picked up: the picture is one thing on the canvas. */
function Shapes({ ids }: { ids: readonly string[] }) {
  return <>{ids.map((id) => <Shape key={id} id={id} />)}</>;
}

function Shape({ id }: { id: string }) {
  const element = useCanvasStore((s) => s.elements.get(id));
  const { around } = useContext(SurroundingsContext);
  const values = useValues();
  const attributes = useMemo(() => (element ? drawnAttributes(element, values, around) : {}), [element, values, around]);
  if (!element) return null;
  if (isTextNode(element)) return <>{String(element.props.children ?? '')}</>;
  if (!isShape(element.componentType)) return null;
  const words = element.props.children;
  return React.createElement(element.componentType, attributes, element.children.length > 0 ? <Shapes ids={element.children} /> : typeof words === 'string' ? words : undefined);
}

function HtmlBlock({ id, depth, plain }: { id: string; depth: number; plain: boolean }) {
  const elements = useCanvasStore((s) => s.elements);
  const page = useContext(SurroundingsContext);
  const values = useValues();
  const chosen = useChosenBranches((s) => s.chosen[id]);
  const head = elements.get(id);
  const drawn = useMemo(() => (head ? drawnBranch(head, elements, values, chosen, elements.size) : null), [head, elements, values, chosen]);
  useLayoutEffect(() => {
    drawnBranches.set(id, drawn);
    return () => void drawnBranches.delete(id);
  }, [id, drawn]);

  const sample = useMemo(() => (head ? sampleOf(head, elements, values, page.records) : undefined), [head, elements, values, page.records]);
  const [name, record] = Object.entries(sample ?? {})[0] ?? [undefined, undefined];
  // By what it holds, so that an edit elsewhere on the page does not draw every row again.
  const inside = useMemo(() => (name === undefined ? values : { ...values, [name]: record }), [values, name, record]);

  const branch = drawn === null ? undefined : elements.get(drawn);
  const held = branch ? branchContent(branch, elements) : [];
  const emptyMark = useMark(drawn ?? id);
  if (!branch) return null;
  if (held.length === 0) return plain ? null : React.createElement('softn-branch', { ...emptyMark, 'data-canvas-empty': 'block' }, blockHeaderText(branch) ?? branch.componentType);
  return (
    <ValuesContext.Provider value={inside}>
      <HtmlChildren ids={held} depth={depth + 1} plain={plain} />
    </ValuesContext.Provider>
  );
}

function sampleOf(head: CanvasElement, elements: ReadonlyMap<string, CanvasElement>, values: Values, records: HtmlSurroundings['records']): Values | undefined {
  const { iterable, itemName } = head.block ?? {};
  if (!iterable || !itemName) return undefined;
  const list = Object.prototype.hasOwnProperty.call(values, iterable) ? values[iterable] : undefined;
  if (Array.isArray(list) && list.length > 0) return { [itemName]: list[0] };
  const named = new RegExp(`\\b(?:${records.flatMap((entry) => entry.names).map((name) => name.replace(/[^\w]/g, '\\$&')).join('|') || '\\B'})\\b`);
  const said = named.exec(iterable)?.[0];
  const inOrder = said ? [...records].sort((a, b) => Number(b.names.includes(said)) - Number(a.names.includes(said))) : records;
  return sampleItem(head, elements, inOrder.map((entry) => entry.record));
}

/** The element whose drawing `target` is in. */
function markedBy(target: EventTarget | null): string | null {
  const node = target instanceof Element ? target : target instanceof Node ? target.parentElement : null;
  return node?.closest(`[${MARK}]`)?.getAttribute(MARK) ?? null;
}

interface RegionProps {
  /** What is drawn here: the page, or one element among the canvas's own boxes. */
  ids: readonly string[];
  depth: number;
  /** The page itself, when what is drawn here is all of it. */
  pageId?: string;
  drawComponent: DrawComponent;
  focusedElementId?: string | null;
  onTreeFocusChange?: (id: string) => void;
  /** Puts the page around its elements. */
  frame?: (elements: React.ReactNode) => React.ReactNode;
}

/** HTML elements drawn as themselves, and everything that makes them the canvas's: the pointer, the outlines and the rows. */
export function HtmlRegion({ ids, depth, pageId, drawComponent, focusedElementId, onTreeFocusChange, frame }: RegionProps) {
  const region = useRef<HTMLDivElement>(null);
  const dropped = useRef(false);

  // What is selected is drawn: a branch that is not, is chosen by selecting anything in it.
  const only = useCanvasStore((s) => (s.selectedIds.length === 1 ? s.selectedIds[0] : null));
  useLayoutEffect(() => {
    if (only) for (const { headId, branchId } of branchesAround(only, useCanvasStore.getState().elements)) useChosenBranches.getState().choose(headId, branchId);
  }, [only]);

  useEffect(() => {
    const node = region.current;
    if (!node) return;
    const move = (event: MouseEvent) => {
      const state = useCanvasStore.getState();
      const type = draggedTypeOf(state);
      if (!type || answered.has(event)) return;
      const under = markedBy(event.target) ?? pageId;
      if (!under) return;
      const moved = state.draggedElementId;
      const itself = moved !== null && (moved === under || isDescendantOf(state.elements, under, moved));
      const place = itself ? null : placeAt(under, event.clientX, event.clientY, { type, id: moved }, state.elements, state.rootId, nodeOf, pageId ? undefined : ids[0]);
      // Nowhere here: what holds this is asked next, unless this is the page.
      if (!place && !itself && !pageId) return;
      answered.add(event);
      const shown = state.dropIndicator;
      if (shown?.parentId !== place?.parentId || shown?.index !== place?.index || shown?.side !== place?.side) state.setDropIndicator(place);
    };
    const leave = () => {
      if (useCanvasStore.getState().dropIndicator) useCanvasStore.getState().setDropIndicator(null);
    };
    // A press on a link or a button of the page is a press on its drawing, whichever button of the mouse it is made with.
    const still = (event: Event) => event.preventDefault();
    node.addEventListener('mousemove', move);
    node.addEventListener('mouseleave', leave);
    node.addEventListener('auxclick', still);
    node.addEventListener('dragstart', still);
    node.addEventListener('submit', still);
    return () => {
      node.removeEventListener('mousemove', move);
      node.removeEventListener('mouseleave', leave);
      node.removeEventListener('auxclick', still);
      node.removeEventListener('dragstart', still);
      node.removeEventListener('submit', still);
    };
  }, [ids, pageId]);

  const drawn = (
    <ComponentContext.Provider value={drawComponent}>
      <HtmlChildren ids={ids} depth={depth} plain={false} />
    </ComponentContext.Provider>
  );

  return (
    <div
      ref={region}
      data-html-region=""
      onMouseDown={(event) => {
        const id = markedBy(event.target);
        if (event.button !== 0 || !id) return;
        event.stopPropagation();
        // The press would focus the page's own field, or begin to select its words.
        event.preventDefault();
        const state = useCanvasStore.getState();
        if (!state.draggedType && !state.draggedElementId && id !== state.rootId) pressOn(id, event.clientX, event.clientY);
      }}
      onMouseUp={(event) => {
        const moved = useCanvasStore.getState().draggedElementId;
        dropped.current = moved !== null;
        letGoOver(markedBy(event.target), event);
        if (moved) useCanvasStore.getState().selectElement(moved);
        // The browser sends a click after it, to whatever holds both ends of the drag.
        setTimeout(() => (dropped.current = false));
      }}
      onClick={(event) => {
        const id = markedBy(event.target);
        event.preventDefault();
        if (!id) return;
        event.stopPropagation();
        // Said only when there is something to put down: everything on the canvas hears it.
        if (useCanvasStore.getState().draggedElementId !== null) useCanvasStore.getState().setDraggedElementId(null);
        if (dropped.current) return;
        useCanvasStore.getState().selectElement(id, event.shiftKey);
        onTreeFocusChange?.(id);
        focusRow(id);
      }}
      onDoubleClick={(event) => {
        const id = markedBy(event.target);
        if (!id) return;
        event.stopPropagation();
        startTyping(id);
      }}
      onMouseOver={(event) => {
        const id = markedBy(event.target);
        if (id === null) return;
        event.stopPropagation();
        if (usePointed.getState().id !== id) usePointed.setState({ id });
      }}
      onMouseLeave={() => usePointed.setState({ id: null })}
    >
      {frame ? frame(drawn) : drawn}
      <HtmlOverlay ids={ids} pageId={pageId} />
      <HtmlRows ids={ids} depth={depth} focusedElementId={focusedElementId ?? null} onTreeFocusChange={onTreeFocusChange} />
    </div>
  );
}
