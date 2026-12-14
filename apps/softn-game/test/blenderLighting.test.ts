/// <reference types="node" />
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DirectionalLight, OrthographicCamera, PerspectiveCamera, PointLight, SpotLight, Vector3 } from 'three';
import { archiveScene, GameScene, validateProject, type Vec3 } from '@softn/game';
import { importBlender } from '../src/blender';

function load(path: string) {
  const url = new URL(path,import.meta.url);
  return importBlender(path.split('/').at(-1)!,Uint8Array.from(readFileSync(url)));
}

const near = (...p: Vec3) => p.map(n => expect.closeTo(n,5));
const direction = (pose: { position:Vec3; target:Vec3 }) =>
  new Vector3(...pose.target).sub(new Vector3(...pose.position)).normalize().toArray();

describe('Blender 5 lighting and camera conversion', () => {
  const controls = load('./fixtures/Camera-Lights.blend');

  it('uses the selected scene, parent transforms, camera roll and an orthographic vertical fit', async () => {
    const { project } = await controls;
    // Alpha is the first scene and the first camera. The selected Zulu camera
    // is rolled by 0.3 radians and parented to a translated and rotated empty.
    const camera = project.camera!;
    expect(camera.position).toEqual(near(10,7,-2));
    expect(direction(camera)).toEqual(near(-1,0,0));
    expect(camera.up).toEqual(near(0,.9553366,-.2955201));
    expect(camera.orthoHeight).toBe(8);
    expect(project.lights!.some(l => l.name === 'Elsewhere')).toBe(false);
    const scene = new GameScene(project);
    try {
      expect(scene.camera).toBeInstanceOf(OrthographicCamera);
      expect((scene.camera as OrthographicCamera).top).toBeCloseTo(4);
      expect(scene.camera.getWorldDirection(new Vector3()).toArray()).toEqual(near(-1,0,0));
    } finally { scene.dispose(); }
  });

  it('converts linear colors, exposure, emitter strength, attenuation and half-angle in world space', async () => {
    const { project,warnings } = await controls;
    expect(project.background).toBe('#5113bc');
    expect(project.sun).toBe(0);
    expect(project.fill).toBeCloseTo(.1);
    const find = (name: string) => project.lights!.find(l => l.name === name)!;
    expect(find('POINT0')).toMatchObject({ type:'point',position:near(5,6,1),color:'#f38050',range:0 });
    expect(find('POINT0').intensity).toBeCloseTo(10/(4*Math.PI));
    // POINT0 is linked to both the root and a nested hidden collection.
    expect(find('POINT0').hidden).toBe(false);
    expect(find('Hidden lamp').hidden).toBe(true);
    expect(find('POINT4').hidden).toBe(true);
    expect(find('SUN6').intensity).toBeCloseTo(70*2**1.4,4);
    expect(find('SUN6').color).not.toBe(find('SUN1').color);
    const lamp = find('SPOT2');
    expect(lamp).toMatchObject({ type:'spot',position:near(5,6,-3),range:13,shadow:true });
    // Reference direction comes from bpy's evaluated matrix_world rotated
    // by Blender's local -Z optical axis, then converted to Y-up coordinates.
    expect(direction(lamp)).toEqual(near(-.09973264,-.94727522,.30450448));
    expect(lamp.angle).toBeCloseTo(32,5);
    expect(lamp.penumbra).toBeCloseTo(.42,5);
    expect(find('SPOT5').intensity).toBeCloseTo(60*.25/(4*Math.PI));
    expect(find('AREA3')).toMatchObject({ type:'spot',angle:89,penumbra:1 });
    expect(warnings.join(' ')).toContain('Area lights');
    expect(project.lights!.filter(l => l.shadow).map(l => l.name).sort()).toEqual(['SPOT2','SUN6']);
  });

  it('keeps the Moonlight Harbour lens, fog glow and eight lights in a playable ZIPP archive', async () => {
    const { project,warnings } = await load('../../../examples/game-studio/Moonlight-Harbour.blend');
    expect(warnings.join(' ')).not.toContain('skipped');
    expect(project.nodes).toHaveLength(60);
    expect(project.background).toBe('#10182f');
    expect(project.bloom).toBeCloseTo(.34);
    const saved = validateProject(JSON.parse(JSON.stringify(project)));
    const archived = archiveScene(saved).scene;
    expect(archived.lights).toHaveLength(8);
    expect(archived.lights).toEqual(saved.lights);
    expect(archived.camera).toEqual(saved.camera);
    // 36.5 mm lens, 36 mm sensor width and a 1920 × 1080 render.
    expect(archived.camera!.fov).toBeCloseTo(31.00773743,5);
    const scene = new GameScene(archived);
    try {
      expect(scene.camera).toBeInstanceOf(PerspectiveCamera);
      expect((scene.camera as PerspectiveCamera).fov).toBeCloseTo(31.00773743,5);
      const lamps = [...scene.lights.values()];
      expect(lamps.filter(l => l instanceof DirectionalLight)).toHaveLength(1);
      expect(lamps.filter(l => l instanceof PointLight)).toHaveLength(5);
      expect(lamps.filter(l => l instanceof SpotLight)).toHaveLength(2);
      expect(lamps.filter(l => l.castShadow).map(l => l.name).sort()).toEqual(['Harbour beam','Moonlight']);
      expect(scene.sun.visible).toBe(false);
      expect(scene.scene.userData.softnBloom).toBeCloseTo(.34);
    } finally { scene.dispose(); }
  });
});
