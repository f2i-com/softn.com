import * as THREE from 'three';
import { paintTiles, type GameNode, type TileMap } from '@softn/game';
import { meetPlane } from './flatEdit';

export interface TileBrush {
  /** The character of the tile. A dot erases. */
  tile: string;
  /** Drag out a whole block in place of a line. */
  block?: boolean;
}
type Cell = [column: number, row: number];

/** Squares from one to the other, without gaps when the pointer is fast. */
export function lineOfCells([x0, y0]: Cell, [x1, y1]: Cell): Cell[] {
  const steps = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
  return Array.from({ length: steps + 1 }, (_, i) => steps ? [Math.round(x0 + (x1 - x0) * i / steps), Math.round(y0 + (y1 - y0) * i / steps)] : [x0, y0]);
}
export function blockOfCells([x0, y0]: Cell, [x1, y1]: Cell): Cell[] {
  const cells: Cell[] = [];
  for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++) for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) cells.push([x, y]);
  return cells;
}

interface Stroke { pointer: number; node: GameNode; brush: TileBrush; from: Cell; last: Cell; tiles: TileMap; shift: [number, number] }

/** Paints a tile map in the viewport. The project gets the whole stroke at once, for one Undo. */
export function tilePainter({ canvas, target, aim, show, done, changed, refuse }: {
  canvas: HTMLCanvasElement;
  target(): { node?: GameNode; brush: TileBrush | null };
  aim(e: PointerEvent): THREE.Ray;
  show(node: GameNode, tiles: TileMap, shift: [number, number]): void;
  done(fields: Partial<GameNode>): void;
  changed(): void;
  refuse(reason: string): void;
}) {
  const cursor = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints([[0, 0], [1, 0], [1, 1], [0, 1]].map(([x, y]) => new THREE.Vector3(x, y, 0))),
    new THREE.LineBasicMaterial({ color: 0xffffff, depthTest: false, transparent: true }));
  cursor.renderOrder = 12;
  cursor.visible = false;
  let stroke: Stroke | undefined;
  // Squares are counted on the map as it was when the stroke began.
  function cellAt(e: PointerEvent, node: GameNode): Cell | undefined {
    const at = meetPlane(aim(e), node.position[2]);
    return at && [Math.floor((at.x - node.position[0]) / node.tiles!.size), Math.floor((at.y - node.position[1]) / node.tiles!.size)];
  }
  function outline(node: GameNode, from: Cell, to: Cell) {
    const { size } = node.tiles!, x = Math.min(from[0], to[0]), y = Math.min(from[1], to[1]);
    cursor.position.set(node.position[0] + x * size, node.position[1] + y * size, node.position[2]);
    cursor.scale.set((Math.abs(from[0] - to[0]) + 1) * size, (Math.abs(from[1] - to[1]) + 1) * size, 1);
    cursor.visible = true;
  }
  function put(base: TileMap, already: [number, number], cells: Cell[]) {
    const { tiles, shift } = paintTiles(base, cells.map(([x, y]) => [x + already[0], y + already[1]] as const), stroke!.brush.tile);
    stroke!.tiles = tiles;
    stroke!.shift = [already[0] + shift[0], already[1] + shift[1]];
    show(stroke!.node, tiles, stroke!.shift);
  }
  function paint(to: Cell) {
    const { node, brush, from, last, tiles, shift } = stroke!;
    try {
      if (brush.block) put(node.tiles!, [0, 0], blockOfCells(from, to));
      else put(tiles, shift, lineOfCells(last, to));
      stroke!.last = to;
    } catch (error) { refuse((error as Error).message); cancel(); }
  }
  function cancel() {
    if (!stroke) return;
    const { node, pointer } = stroke;
    stroke = undefined;
    if (canvas.hasPointerCapture(pointer)) canvas.releasePointerCapture(pointer);
    show(node, node.tiles!, [0, 0]);
    changed();
  }
  return {
    cursor, cancel,
    get active() { return !!stroke; },
    hide() { if (cursor.visible) { cursor.visible = false; changed(); } },
    /** True when the press or the move was for the brush. */
    handle(e: PointerEvent) {
      const { node, brush } = target();
      if (stroke) {
        if (e.pointerId !== stroke.pointer) return true;
        const to = cellAt(e, stroke.node);
        if (to && (to[0] !== stroke.last[0] || to[1] !== stroke.last[1])) {
          paint(to);
          if (stroke) outline(stroke.node, stroke.brush.block ? stroke.from : to, to);
          changed();
        }
        return true;
      }
      if (!brush || !node?.tiles || node.hidden || e.altKey) { this.hide(); return false; }
      const cell = cellAt(e, node);
      if (!cell) return false;
      outline(node, cell, cell);
      changed();
      if (e.type !== 'pointerdown' || e.button !== 0) return false;
      e.stopImmediatePropagation();
      canvas.setPointerCapture(e.pointerId);
      stroke = { pointer: e.pointerId, node, brush: e.shiftKey ? { ...brush, block: true } : brush, from: cell, last: cell, tiles: node.tiles, shift: [0, 0] };
      paint(cell);
      return true;
    },
    finish(e: PointerEvent) {
      if (!stroke || e.pointerId !== stroke.pointer) return;
      if (e.type !== 'pointerup') return cancel();
      const { node, tiles, shift: [left, down], pointer } = stroke, { size } = node.tiles!;
      stroke = undefined;
      if (canvas.hasPointerCapture(pointer)) canvas.releasePointerCapture(pointer);
      if (tiles.rows.join('\n') === node.tiles!.rows.join('\n')) return;
      done({ tiles, ...(left || down) && { position: [node.position[0] - left * size, node.position[1] - down * size, node.position[2]] } });
    },
    dispose() {
      cursor.removeFromParent();
      cursor.geometry.dispose();
      cursor.material.dispose();
    },
  };
}
