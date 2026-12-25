/** All programs of a scene are started before it is drawn (src/programs-first.ts). */
import { describe, expect, it } from 'vitest';
import { Group, Mesh, MeshBasicMaterial, MeshDepthMaterial, PerspectiveCamera, Scene, type Material, type Object3D, type WebGLRenderer } from 'three';
import { programsFirst } from '../src/programs-first';

function renderer() {
  const log: string[] = [], names = (scene: Object3D) => { const list: string[] = []; scene.traverse((o) => { const m = (o as Mesh).material; if (m) list.push([m].flat().map((x) => (x as Material).name).join('+')); }); return list.join(' '); };
  const target = { now: null as unknown };
  const it = {
    getRenderTarget: () => target.now, render: () => { log.push('draw'); },
    compile: (those: Object3D, _camera: unknown, scene: Scene) => { those.traverseVisible(() => { throw Error('The lights would count twice.'); }); log.push(`start ${names(those)} in ${scene.name}`); },
  };
  programsFirst(it as unknown as WebGLRenderer);
  return { log, target, it, draw: (scene: Object3D) => (it.render as (scene: Object3D, camera: unknown) => void)(scene, new PerspectiveCamera()) };
}
const mesh = (name: string) => new Mesh(undefined, Object.assign(new MeshBasicMaterial(), { name }));
const scene = (...list: Object3D[]) => { const s = new Scene(); s.name = 'land'; s.add(...list); return s; };

describe('the programs of a scene', () => {
  it('are all started before the first draw, and not again', () => {
    const r = renderer(), wood = mesh('wood'), group = new Group(), both = mesh('');
    both.material = [wood.material as Material, Object.assign(new MeshBasicMaterial(), { name: 'glass' })] as never;
    group.add(mesh('stone'), new Mesh(undefined, wood.material));
    const s = scene(wood, group, both);
    r.draw(s); r.draw(s);
    expect(r.log).toEqual(['start wood stone wood+glass in land', 'draw', 'draw']);
  });

  it('are started for a texture and for the screen, which need other ones', () => {
    const r = renderer(), s = scene(mesh('wood'), mesh('stone'));
    r.target.now = {}; r.draw(s); r.target.now = null; r.draw(s); r.target.now = {}; r.draw(s);
    expect(r.log).toEqual(['start wood stone in land', 'draw', 'start wood stone in land', 'draw', 'draw']);
  });

  it('wait until their object is to be seen, and are left alone where there is one or another material is drawn', () => {
    const r = renderer(), a = mesh('late'), b = mesh('later'), s = scene(mesh('wood'), a, b);
    a.visible = b.visible = false; r.draw(s); a.visible = b.visible = true;
    s.overrideMaterial = new MeshDepthMaterial(); r.draw(s); s.overrideMaterial = null; r.draw(s);
    expect(r.log).toEqual(['draw', 'draw', 'start late later in land', 'draw']);
  });

  it('never keep a scene from being drawn', () => {
    const r = renderer(); r.it.compile = () => { throw Error('lost'); };
    r.draw(scene(mesh('wood'), mesh('stone')));
    expect(r.log).toEqual(['draw']);
  });
});
