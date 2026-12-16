/**
 * Draggable Component
 *
 * Makes its children draggable via pointer events.
 * Uses document-level event listeners for reliable drag tracking.
 * Supports axis locking, grid snapping, and bounds constraints.
 */

import * as React from 'react';

export interface DragPosition {
  x: number;
  y: number;
}

export interface DragBounds {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface DraggableProps {
  /** Constrain drag axis */
  axis?: 'both' | 'x' | 'y';
  /** Constrain drag to parent element or fixed bounds */
  bounds?: 'parent' | DragBounds;
  /** Disable dragging */
  disabled?: boolean;
  /** Snap to grid interval in pixels */
  grid?: number;
  /** Callback when dragging starts */
  onDragStart?: (pos: DragPosition) => void;
  /** Callback during dragging */
  onDrag?: (pos: DragPosition) => void;
  /** Callback when dragging ends */
  onDragEnd?: (pos: DragPosition) => void;
  /** Content to make draggable */
  children: React.ReactNode;
  /** Additional CSS class */
  className?: string;
  /** Inline styles */
  style?: React.CSSProperties;
}

function snapToGrid(value: number, gridSize: number): number {
  return Math.round(value / gridSize) * gridSize;
}

function clampVal(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function Draggable({
  axis = 'both',
  bounds,
  disabled = false,
  grid,
  onDragStart,
  onDrag,
  onDragEnd,
  children,
  className,
  style,
}: DraggableProps): React.ReactElement {
  const elementRef = React.useRef<HTMLDivElement>(null);
  const positionRef = React.useRef<DragPosition>({ x: 0, y: 0 });
  const startPointerRef = React.useRef<DragPosition>({ x: 0, y: 0 });
  const startPositionRef = React.useRef<DragPosition>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = React.useState(false);
  const activeListenersRef = React.useRef<{
    pointerId: number;
    pointer: DragPosition;
    move: (e: PointerEvent) => void;
    up: (e?: PointerEvent) => void;
  } | null>(null);

  // Chrome can swallow the next tap to stop a fast fling. Cancel native
  // momentum only on the draggable, leaving the surrounding page scrollable.
  React.useEffect(() => {
    const el = elementRef.current;
    if (!el || disabled || el.style.touchAction !== 'none') return;
    const preventFling = (event: TouchEvent) => {
      if (event.cancelable) event.preventDefault();
    };
    el.addEventListener('touchmove', preventFling, { passive: false });
    return () => el.removeEventListener('touchmove', preventFling);
  }, [disabled, style?.touchAction]);

  // Clean up document listeners on unmount
  React.useEffect(() => {
    return () => {
      if (activeListenersRef.current) {
        document.removeEventListener('pointermove', activeListenersRef.current.move);
        document.removeEventListener('pointerup', activeListenersRef.current.up);
        document.removeEventListener('pointercancel', activeListenersRef.current.up);
        activeListenersRef.current = null;
      }
    };
  }, []);

  // Store callbacks in refs to avoid stale closures in document listeners
  const axisRef = React.useRef(axis);
  const boundsRef = React.useRef(bounds);
  const gridRef = React.useRef(grid);
  const onDragRef = React.useRef(onDrag);
  const onDragEndRef = React.useRef(onDragEnd);

  React.useEffect(() => { axisRef.current = axis; }, [axis]);
  React.useEffect(() => { boundsRef.current = bounds; }, [bounds]);
  React.useEffect(() => { gridRef.current = grid; }, [grid]);
  React.useEffect(() => { onDragRef.current = onDrag; }, [onDrag]);
  React.useEffect(() => { onDragEndRef.current = onDragEnd; }, [onDragEnd]);

  const applyTransform = React.useCallback((pos: DragPosition) => {
    if (elementRef.current) {
      elementRef.current.style.transform = `translate(${pos.x}px, ${pos.y}px)`;
    }
  }, []);

  const getBounds = React.useCallback((): DragBounds | null => {
    const b = boundsRef.current;
    if (!b) return null;

    if (b === 'parent') {
      const el = elementRef.current;
      if (!el || !el.parentElement) return null;

      const parent = el.parentElement;
      const parentRect = parent.getBoundingClientRect();
      const elRect = el.getBoundingClientRect();
      const currentPos = positionRef.current;

      const elBaseLeft = elRect.left - currentPos.x;
      const elBaseTop = elRect.top - currentPos.y;
      // Keep the tile inside the border and any scrollbars. The element's
      // untranslated origin may itself be offset by padding or alignment.
      const left = parentRect.left + parent.clientLeft - elBaseLeft;
      const top = parentRect.top + parent.clientTop - elBaseTop;

      return {
        left,
        top,
        right: left + parent.clientWidth - elRect.width,
        bottom: top + parent.clientHeight - elRect.height,
      };
    }

    return b;
  }, []);

  React.useEffect(() => {
    const el = elementRef.current;
    const parent = el?.parentElement;
    if (bounds !== 'parent' || !el || !parent) return;

    const reclamp = () => {
      const b = getBounds();
      if (!b) return;
      const pos = positionRef.current;
      // A resize isn't a drag. Only correct overflow: a tile resting at a
      // non-grid edge should stay put if the parent grows.
      const x = clampVal(pos.x, b.left, b.right);
      const y = clampVal(pos.y, b.top, b.bottom);
      if (x === pos.x && y === pos.y) return;
      const active = activeListenersRef.current;
      if (active) {
        // Continue from the adjusted edge on the next pointer movement.
        // Leave any sub-grid movement on the other axis intact.
        if (x !== pos.x) {
          startPointerRef.current.x = active.pointer.x;
          startPositionRef.current.x = x;
        }
        if (y !== pos.y) {
          startPointerRef.current.y = active.pointer.y;
          startPositionRef.current.y = y;
        }
      }
      positionRef.current = { x, y };
      applyTransform(positionRef.current);
    };
    if (typeof ResizeObserver !== 'function') {
      window.addEventListener('resize', reclamp);
      return () => window.removeEventListener('resize', reclamp);
    }
    const observer = new ResizeObserver(reclamp);
    observer.observe(parent);
    observer.observe(el, { box: 'border-box' });
    return () => observer.disconnect();
  }, [bounds, getBounds, applyTransform]);

  const constrainPosition = React.useCallback(
    (pos: DragPosition): DragPosition => {
      let { x, y } = pos;
      const currentAxis = axisRef.current;
      const currentGrid = gridRef.current;

      if (currentAxis === 'x') y = 0;
      if (currentAxis === 'y') x = 0;

      if (currentGrid) {
        x = snapToGrid(x, currentGrid);
        y = snapToGrid(y, currentGrid);
      }

      const b = getBounds();
      if (b) {
        x = clampVal(x, b.left, b.right);
        y = clampVal(y, b.top, b.bottom);
      }

      return { x, y };
    },
    [getBounds]
  );

  const handlePointerDown = React.useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (disabled) return;
      // The main button only: a right-click began a drag, and the menu it
      // opened took the release, so the element followed the cursor.
      if (e.button !== 0) return;
      // One drag at a time, by the pointer that began it. A second finger
      // began a second drag beside the first: both moved the element, and
      // unmount removed only the newer listeners, so the older went on
      // calling onDrag and onDragEnd for a component that was gone. The same
      // pointer pressing again lost its release (let go outside the window):
      // that drag ends first.
      const active = activeListenersRef.current;
      if (active) {
        if (active.pointerId !== e.pointerId) return;
        active.up();
      }
      e.preventDefault();
      e.stopPropagation();
      const pointerId = e.pointerId;

      setIsDragging(true);

      startPointerRef.current = { x: e.clientX, y: e.clientY };
      startPositionRef.current = { ...positionRef.current };
      const pointer = { ...startPointerRef.current };

      onDragStart?.(constrainPosition(positionRef.current));

      // Use document-level listeners for reliable tracking
      const handleMove = (ev: PointerEvent) => {
        if (ev.pointerId !== pointerId) return;
        // A mouse moving with its button up was let go of where this could
        // not hear it (outside the window, over a menu, in another app): the
        // drag ends where it was, rather than following the cursor until the
        // next click.
        if (ev.pointerType === 'mouse' && (ev.buttons & 1) === 0) {
          handleUp(ev);
          return;
        }
        ev.preventDefault();

        pointer.x = ev.clientX;
        pointer.y = ev.clientY;
        const dx = pointer.x - startPointerRef.current.x;
        const dy = pointer.y - startPointerRef.current.y;

        const rawPos: DragPosition = {
          x: startPositionRef.current.x + dx,
          y: startPositionRef.current.y + dy,
        };

        const constrained = constrainPosition(rawPos);
        positionRef.current = constrained;
        applyTransform(constrained);
        onDragRef.current?.(constrained);
      };

      // `pointercancel` ends a drag as surely as `pointerup` — the browser
      // took the pointer for a scroll, a touch was lost — and without it the
      // document listener and `isDragging` outlived the gesture.
      const handleUp = (ev?: PointerEvent) => {
        if (ev && ev.pointerId !== pointerId) return;
        document.removeEventListener('pointermove', handleMove);
        document.removeEventListener('pointerup', handleUp);
        document.removeEventListener('pointercancel', handleUp);
        activeListenersRef.current = null;
        setIsDragging(false);
        onDragEndRef.current?.(positionRef.current);
      };

      document.addEventListener('pointermove', handleMove);
      document.addEventListener('pointerup', handleUp);
      document.addEventListener('pointercancel', handleUp);
      activeListenersRef.current = { pointerId, pointer, move: handleMove, up: handleUp };
    },
    [disabled, constrainPosition, applyTransform, onDragStart]
  );

  const computedStyle: React.CSSProperties = {
    touchAction: 'none',
    cursor: disabled ? 'default' : isDragging ? 'grabbing' : 'grab',
    userSelect: isDragging ? 'none' : undefined,
    ...style,
  };

  return (
    <div
      ref={elementRef}
      className={className}
      style={computedStyle}
      onPointerDown={handlePointerDown}
    >
      {children}
    </div>
  );
}

export default Draggable;
