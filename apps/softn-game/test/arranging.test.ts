// @vitest-environment jsdom
import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createProject, freeName, makeNode, maxNodes, validateProject, type GameNode, type GameProject, type Vec3 } from '@softn/game';
import { align, distribute } from '../src/arrange';
import { copyText, pasteText } from '../src/clipboard';
import { readSettings } from '../src/editorSettings';
import { carriedPatch, carry, poseOf } from '../src/groupMove';
import { objectsInBox, screenAxes } from '../src/viewMath';

afterEach(() => { localStorage.clear(); vi.unstubAllGlobals(); });
const at = (id: string, position: Vec3, width = 1): [GameNode, THREE.Box3] => [makeNode('box', id, { position }),
  new THREE.Box3().setFromCenterAndSize(new THREE.Vector3(...position), new THREE.Vector3(width, 1, 1))];
const setOf = (...parts: [GameNode, THREE.Box3][]) => ({ nodes: parts.map(p => p[0]), boxes: new Map(parts.map(([n, b]) => [n.id, b])) });
const x = (moves: ReturnType<typeof align>) => Object.fromEntries([...moves].map(([id, { position }]) => [id, position[0]]));

describe('lining objects up', () => {
  const { nodes, boxes } = setOf(at('a', [0, 0, 5]), at('b', [3, 1, 0], 2), at('c', [10, 0, 0], 4));
  it('brings edges and middles together by what is seen, not by the origin of each object', () => {
    // Together they reach from -0.5 to 12.
    expect(x(align(nodes, boxes, 0, 'start'))).toEqual({ a: 0, b: .5, c: 1.5 });
    expect(x(align(nodes, boxes, 0, 'end'))).toEqual({ a: 11.5, b: 11, c: 10 });
    expect(x(align(nodes, boxes, 0, 'middle'))).toEqual({ a: 5.75, b: 5.75, c: 5.75 });
    expect(align(nodes, boxes, 0, 'start').get('b')!.position.slice(1)).toEqual([1, 0]);
  });
  it('leaves the same gap between neighbours of any size', () => {
    // From -0.5 to 12 with 7 taken leaves two gaps of 2.75.
    expect(x(distribute(nodes, boxes, 0))).toEqual({ b: 4.25 });
    expect(distribute(nodes.slice(0, 2), boxes, 0).size).toBe(0);
  });
});

describe('moving several objects with one gizmo', () => {
  const object = (position: Vec3, turn = 0) => { const o = new THREE.Object3D(); o.position.set(...position); o.rotation.y = turn; return o; };
  it('turns them around the middle and scales the space between them', () => {
    const from = poseOf(object([2, 0, 0])), part = poseOf(object([3, 0, 0], .3));
    const turned = carry(part, from, poseOf(object([2, 0, 0], Math.PI / 2)));
    expect(turned.position.toArray().map(v => +v.toFixed(6) + 0)).toEqual([2, 0, -1]);
    expect(new THREE.Euler().setFromQuaternion(turned.quaternion, 'YXZ').y).toBeCloseTo(.3 + Math.PI / 2);
    const large = object([2, 0, 0]);
    large.scale.setScalar(2);
    const scaled = carry(part, from, poseOf(large));
    expect(scaled.position.x).toBeCloseTo(4);
    expect(scaled.scale.toArray().every(v => Math.abs(v - 2) < 1e-9)).toBe(true);
    const shifted = object([5, 1, 0]);
    expect(carriedPatch('translate', shifted, makeNode('box', 'a'))).toEqual({ position: [5, 1, 0] });
  });
});

describe('copying objects', () => {
  const target = { ...makeNode('box', 'home', { name: 'Home' }) };
  const agent = makeNode('fox', 'fox1', { name: 'Scout', navigation: { type: 'agent', target: 'home', speed: 2, radius: .3, height: 1 } as GameNode['navigation'] });
  const project: GameProject = { ...createProject('First'), nodes: [target, agent, makeNode('maple', 'maple1', { name: 'Maple' }), makeNode('maple', 'maple2', { name: 'Maple 2' })] };
  it('numbers copies from the name they come from', () => {
    expect(freeName('Maple', new Set(['Maple']))).toBe('Maple 2');
    expect(freeName('Maple', new Set(['Maple', 'Maple 2']))).toBe('Maple 3');
    expect(freeName('Maple 2', new Set(['Maple', 'Maple 2']))).toBe('Maple 3');
    expect(freeName('Lantern', new Set(['Maple']))).toBe('Lantern');
  });
  it('keeps links between copies, and to the rest only in the same project', () => {
    const both = pasteText(copyText([target, agent], 'one'), project, 'one', [1, 0, 0])!;
    expect(both.map(n => n.name)).toEqual(['Home 2', 'Scout 2']);
    expect((both[1].navigation as { target?: string }).target).toBe(both[0].id);
    expect(new Set([...project.nodes, ...both].map(n => n.id)).size).toBe(6);
    const alone = pasteText(copyText([agent], 'one'), project, 'one', [0, 0, 0])!;
    expect((alone[0].navigation as { target?: string }).target).toBe('home');
    // Another project may hold another object with this ID.
    const elsewhere = pasteText(copyText([agent], 'one'), { ...createProject('Second'), nodes: [makeNode('box', 'home')] }, 'two', [0, 0, 0])!;
    expect((elsewhere[0].navigation as { target?: string }).target).toBeUndefined();
    for (const copies of [both, alone]) expect(() => validateProject({ ...project, nodes: [...project.nodes, ...copies] })).not.toThrow();
  });
  it('leaves other text to the browser and refuses objects it cannot use', () => {
    const paste = (text: string) => pasteText(text, project, 'one', [0, 0, 0]);
    expect(paste('Hello')).toBeUndefined();
    expect(paste('{"nodes":[]}')).toBeUndefined();
    const text = copyText([target], 'one');
    expect(() => paste(text.slice(0, -4))).toThrow(/damaged/);
    expect(() => paste(text.replace('"version":1', '"version":2'))).toThrow(/cannot be used/);
    expect(() => paste('{"softn":"game-objects","version":1,"nodes":[null]}')).toThrow(/cannot be used/);
    // The checks speak of an invalid scene. These objects are not in it.
    const damaged = 'The copied objects are damaged. Copy them again.';
    expect(() => paste('{"softn":"game-objects","version":1,"nodes":[{}]}')).toThrow(damaged);
    expect(() => paste(copyText([{ ...target, position: ['1', 0, 0] as unknown as Vec3 }], 'one'))).toThrow(damaged);
    expect(() => paste(copyText([{ ...target, color: 'url(https://example.com)' }], 'one'))).toThrow(damaged);
    expect(() => paste(copyText(Array.from({ length: maxNodes + 1 }, () => target), 'one'))).toThrow(/cannot be used/);
  });
});

describe('the view', () => {
  const camera = new THREE.PerspectiveCamera(50, 1, .1, 100);
  const from = (...position: Vec3) => { camera.position.set(...position); camera.up.set(0, 1, 0); camera.lookAt(0, 0, 0); camera.updateMatrixWorld(); return screenAxes(camera); };
  it('nudges along the world axis nearest to the arrow', () => {
    expect(from(0, 4, 8)).toEqual({ right: [1, 0, 0], up: [0, 0, -1] });
    expect(from(8, 4, 0)).toEqual({ right: [0, 0, -1], up: [-1, 0, 0] });
    expect(from(0, 0, 8)).toEqual({ right: [1, 0, 0], up: [0, 1, 0] });
  });
  it('selects what is inside the box and can be seen', () => {
    from(0, 0, 10);
    const cube = (x: number, z = 0) => { const mesh = new THREE.Mesh(new THREE.BoxGeometry()); mesh.position.set(x, 0, z); mesh.updateMatrixWorld(); return mesh; };
    const hidden = cube(0); hidden.visible = false;
    const objects = new Map<string, THREE.Object3D>([['middle', cube(0)], ['right', cube(3)], ['behind', cube(0, 20)], ['hidden', hidden]]);
    expect([...objectsInBox(camera, objects, { left: -.3, right: .3, top: .3, bottom: -.3 })]).toEqual(['middle']);
    expect([...objectsInBox(camera, objects, { left: -1, right: 1, top: 1, bottom: -1 })]).toEqual(['middle', 'right']);
  });
});

it('takes only known settings back from storage', () => {
  const usual = { snap: { move: .25, turn: 15 }, space: 'world' };
  expect(readSettings()).toEqual(usual);
  localStorage.setItem('softn.game.editor.v1', JSON.stringify({ snap: { move: 1, turn: 7 }, space: 'local', more: 1 }));
  expect(readSettings()).toEqual({ snap: { move: 1, turn: 15 }, space: 'local' });
  for (const damaged of ['null', '{', '3']) { localStorage.setItem('softn.game.editor.v1', damaged); expect(readSettings()).toEqual(usual); }
});
