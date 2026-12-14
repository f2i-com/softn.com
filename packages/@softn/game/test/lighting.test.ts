import { expect, it, vi } from 'vitest';
import { DirectionalLight, FogExp2, OrthographicCamera, PointLight, SpotLight } from 'three';
import { archiveScene, createProject, GameScene, frameCamera, type SceneLight, validateProject } from '../src';

function lamp(id: string, type: SceneLight['type'] = 'spot'): SceneLight {
  return {id,name:'Porch',type,color:'#ffbb55',position:[0,5,2],target:[0,0,0],
    intensity:5,range:9,angle:30,penumbra:0.2,shadow:true};
}

it('updates lights and fog in place, projects the cone and retires shadow resources on replacement', () => {
  const project = {...createProject(),sun:0,fill:0.1,bloom:0.34,fog:{density:0.03,color:'#567890'},
    lights:[lamp('one'),lamp('two','directional'),lamp('three'),lamp('four','point')]};
  const world = new GameScene(validateProject(project));
  expect(world.sun.visible).toBe(false);
  expect(world.scene.fog).toBeInstanceOf(FogExp2);
  expect(world.scene.userData.softnBloom).toBe(0.34);
  const spot = world.lights.get('one') as SpotLight;
  expect(spot).toBeInstanceOf(SpotLight);
  expect(spot.angle).toBeCloseTo(Math.PI/6);
  expect(spot.target.parent).toBe(world.scene);
  expect(spot.castShadow).toBe(true);
  expect(world.lights.get('two')).toBeInstanceOf(DirectionalLight);
  expect(world.lights.get('three')?.castShadow).toBe(false);
  expect(world.lights.get('four')).toBeInstanceOf(PointLight);
  expect(world.lights.get('four')?.castShadow).toBe(false);
  world.sync({...project, lights:project.lights.map(l => l.id === 'one' ? {...l,hidden:true,intensity:18} : l)});
  expect(world.lights.get('one')).toBe(spot);
  expect(spot.visible).toBe(false);
  expect(spot.intensity).toBe(18);
  expect(world.lights.get('three')?.castShadow).toBe(true);
  const dispose = vi.spyOn(spot.shadow,'dispose');
  world.sync({...project,lights:[lamp('one','point')],fog:undefined,bloom:0});
  expect(spot.target.parent).toBeNull();
  expect(world.lights.get('one')).toBeInstanceOf(PointLight);
  expect(world.scene.fog).toBeNull();
  world.dispose();
  expect(dispose).toHaveBeenCalledTimes(1);
  expect(world.lights.size).toBe(0);
});

it('preserves vertical span and roll with an orthographic game camera on resize', () => {
  const project = validateProject({...createProject(),camera:{position:[0,0,6],target:[0,0,0],up:[1,0,0],orthoHeight:8}});
  const world = new GameScene(project);
  const camera = world.camera as OrthographicCamera & {aspect:number};
  expect(camera).toBeInstanceOf(OrthographicCamera);
  frameCamera(camera,2,project.camera);
  expect([camera.left,camera.right,camera.top,camera.bottom]).toEqual([-8,8,4,-4]);
  expect(camera.up.toArray()).toEqual([1,0,0]);
  frameCamera(camera,0.5,project.camera);
  expect(camera.right).toBe(2);
  expect(archiveScene(project).scene.camera).toEqual(project.camera);
  world.dispose();
});

it('rejects invalid lamp, bloom, fog and lens parameters on load', () => {
  for (const patch of [{lights:[lamp('a'),lamp('a')]},{lights:[{...lamp('a'),angle:90}]},
    {lights:[{...lamp('a'),penumbra:NaN}]},{lights:[{...lamp('a'),position:[0,0,0]}]},
    {lights:Array.from({length:9},(_,i)=>lamp('lamp'+i))},{bloom:Infinity},{fog:{density:-1,color:'#123456'}},
    {camera:{position:[1,0,0],target:[0,0,0],fov:180}},{camera:{position:[1,0,0],target:[0,0,0],orthoHeight:0}}]) {
    expect(() => validateProject({...createProject(),...patch})).toThrow();
  }
});
