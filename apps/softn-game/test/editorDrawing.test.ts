import { existsSync, readFileSync } from 'node:fs';
import * as THREE from 'three';
import { expect, it, vi } from 'vitest';
import { assets } from '../src/library';
import { selectionMarks } from '../src/selectionMarks';
import { shadowRefresh } from '../src/shadowRefresh';
import { starters } from '../src/starters';

/** The size in the header of a WebP, which is another one for a picture with transparency. */
function sizeOf(file: URL) {
  const bytes = readFileSync(file);
  expect(bytes.toString('latin1', 0, 4) + bytes.toString('latin1', 8, 15)).toBe('RIFFWEBPVP8');
  if (bytes.toString('latin1', 15, 16) === 'X') return [bytes.readUIntLE(24, 3) + 1, bytes.readUIntLE(27, 3) + 1];
  return [bytes.readUInt16LE(26) & 0x3fff, bytes.readUInt16LE(28) & 0x3fff];
}

it('has a drawn picture for every asset and every starter with something in it', () => {
  for (const kind of assets) expect(sizeOf(new URL('../src/assets/' + kind + '.webp', import.meta.url)), kind).toEqual([192, 152]);
  for (const { id, create } of starters) {
    const file = new URL('../src/starters/' + id + '.webp', import.meta.url);
    if (create().nodes.length) expect(sizeOf(file), id).toEqual([480, 300]);
    else expect(existsSync(file)).toBe(false);
  }
});

it('keeps the materials of the selection, and with them their compiled shaders, from edit to edit', () => {
  const marks = selectionMarks(), box = new THREE.Box3(new THREE.Vector3(), new THREE.Vector3(1, 1, 1));
  const ring = () => { marks.ring(box); return marks.group.children[0] as THREE.Mesh; };
  const first = ring(), disposed = vi.fn(), freed = vi.fn();
  (first.material as THREE.Material).addEventListener('dispose', disposed);
  first.geometry.addEventListener('dispose', freed);
  marks.clear();
  expect(marks.group.children).toHaveLength(0);
  expect(freed).toHaveBeenCalledOnce();
  expect(ring().material).toBe(first.material);
  expect(disposed).not.toHaveBeenCalled();
  // Drawing both sides in two passes would look the shaders up again on every frame.
  expect((first.material as THREE.Material).forceSinglePass).toBe(true);
});

it('draws shadow maps again only when something other than the view changed', () => {
  const draw = vi.fn(), renderer = { shadowMap: { render: draw } } as unknown as THREE.WebGLRenderer;
  const refresh = shadowRefresh(renderer), light = new THREE.DirectionalLight();
  light.shadow.mapSize.set(1024, 1024);
  const picture = (lights: THREE.Light[] = [light]) => { light.updateMatrixWorld(); (renderer.shadowMap.render as unknown as (l: THREE.Light[], ...rest: unknown[]) => void)(lights, {}, {}); return draw.mock.calls.length; };
  expect(picture()).toBe(1);
  refresh.changed = false;
  expect(picture()).toBe(1);
  // Bloom and the lens draw scenes without lights in between. The maps are still good.
  expect(picture([])).toBe(1);
  expect(picture()).toBe(1);
  // The box that follows the camera moves its light.
  light.position.x += 2;
  expect(picture()).toBe(2);
  expect(picture()).toBe(2);
  refresh.changed = true;
  expect(picture()).toBe(3);
  refresh.dispose();
  expect(renderer.shadowMap.render).toBe(draw);
});
