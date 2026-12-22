import { afterEach, expect, it } from 'vitest';
import { DirectionalLight, Matrix4, OrthographicCamera, PerspectiveCamera, Vector3, type Scene, type WebGLRenderer } from 'three';
import { createProject, GameScene, renderGameFrame, sunDirection, validateProject, type GameProject, type SceneLight } from '../src';
import { shadowBounds } from '../src/shadows';
import { ShadowVolume } from '../src/occlusion';

const worlds:GameScene[]=[];
afterEach(()=>{for(const world of worlds.splice(0))world.dispose();});
function build(fields:Partial<GameProject>={}) {
  const world=new GameScene(validateProject({...createProject(),...fields}),undefined,false);
  worlds.push(world);
  return world;
}
/** What the renderer is given: the light as it stands during the draw. */
function drawn(world:GameScene,camera=world.camera,light:DirectionalLight=world.sun) {
  let result:{position:Vector3;target:Vector3;half:number;far:number;map:number;bias:number;normalBias:number}|undefined;
  const renderer={render(scene:Scene){
    scene.updateMatrixWorld();
    const {shadow}=light;
    result={position:light.position.clone(),target:light.target.getWorldPosition(new Vector3()),half:shadow.camera.right,
      far:shadow.camera.far,map:shadow.mapSize.width,bias:shadow.bias,normalBias:shadow.normalBias};
  }} as unknown as WebGLRenderer;
  renderGameFrame(renderer,world.scene,camera);
  return result!;
}
/** The map pixel a world point lands on. */
function texel(at:ReturnType<typeof drawn>,point:Vector3) {
  const view=new Matrix4().lookAt(at.position,at.target,new Vector3(0,1,0)).setPosition(at.position).invert();
  const p=point.clone().applyMatrix4(view);
  return {x:(p.x/at.half/2+.5)*at.map,y:(p.y/at.half/2+.5)*at.map,depth:-p.z};
}
const shadows={distance:40};
const lamp:SceneLight={id:'moon',name:'Moon',type:'directional',color:'#ffffff',position:[4,9,3],target:[0,0,0],intensity:1,shadow:true};

it('leaves the sun of an older project exactly as it was',()=>{
  const world=build();
  expect(drawn(world)).toMatchObject({half:7,far:40,map:2048,bias:-.00025,normalBias:.018});
  expect(world.sun.position.toArray()).toEqual([-6,10,5]);
  expect(world.sun.target.parent).toBeNull();
  expect('#'+world.sun.color.getHexString()).toBe('#ffefd6');
});

it('keeps the bias of a shadow map in step with its size',()=>{
  const world=build({lights:[lamp]}),moon=world.lights.get('moon')!;
  world.setPlayQuality('performance');
  expect(world.sun.shadow.mapSize.width).toBe(512);
  expect(world.sun.shadow.normalBias).toBeCloseTo(.072,10);
  expect(moon.shadow.normalBias).toBeCloseTo(.032,10);
  world.setPlayQuality('full');
  expect(world.sun.shadow.normalBias).toBe(.018);
  expect(moon.shadow.normalBias).toBe(.016);
});

it('holds everything in view inside the shadow box',()=>{
  const cameras=[new PerspectiveCamera(32,16/9),new PerspectiveCamera(75,2.4),new PerspectiveCamera(50,.5),new OrthographicCamera(-9,11,5,-5)];
  for(const camera of cameras) {
    camera.position.set(31,6,-44);
    camera.lookAt(12,2,-90);
    camera.updateMatrixWorld();
    camera.updateProjectionMatrix();
    const {centre,radius}=shadowBounds(camera,40);
    for(const x of [-1,1])for(const y of [-1,1])for(const z of [0,-40]) {
      const p=camera instanceof PerspectiveCamera
        ? new Vector3(x*Math.tan(camera.fov*Math.PI/360)*camera.aspect*-z,y*Math.tan(camera.fov*Math.PI/360)*-z,z)
        : new Vector3(x>0?11:-9,y*5,z);
      expect(p.applyMatrix4(camera.matrixWorld).distanceTo(centre)).toBeLessThanOrEqual(radius*1.0001);
    }
    expect(radius).toBeLessThanOrEqual(80);
  }
});

it('moves the box with the camera in whole texels and gives the sun back',()=>{
  const world=build({shadows,sunDirection:{elevation:38,azimuth:-140}}),{camera,sun}=world;
  const before=sun.position.clone(),point=new Vector3(25,.5,-20);
  let last:ReturnType<typeof texel>|undefined,moved=0;
  for(let i=0;i<60;i++) {
    camera.position.set(20+i*.137,5,-i*.31);
    camera.lookAt(20+i*.137,0,-20-i*.31);
    const at=drawn(world),here=texel(at,point);
    if(last) {
      expect(Math.abs(here.x-last.x-Math.round(here.x-last.x))).toBeLessThan(1e-3);
      expect(Math.abs(here.y-last.y-Math.round(here.y-last.y))).toBeLessThan(1e-3);
      if(Math.hypot(here.x-last.x,here.y-last.y)>.5)moved++;
    }
    expect(here.x).toBeGreaterThan(0);
    expect(here.x).toBeLessThan(at.map);
    last=here;
    expect(at.position.clone().sub(at.target).normalize().dot(before.clone().normalize())).toBeCloseTo(1,6);
    expect(sun.position).toEqual(before);
    expect(sun.target.position.toArray()).toEqual([0,0,0]);
  }
  expect(moved).toBeGreaterThan(10);
});

it('sizes the bias to the texel at every distance and quality',()=>{
  const near=drawn(build({shadows:{distance:10}})),far=drawn(build({shadows:{distance:120}}));
  const inTexels=(at:typeof near)=>at.normalBias/(2*at.half/at.map);
  expect(inTexels(near)).toBeCloseTo(.018*2048/14,6);
  expect(inTexels(far)).toBeCloseTo(.018*2048/14,6);
  const fast=build({shadows});
  fast.setPlayQuality('performance');
  const low=drawn(fast),full=drawn(build({shadows}));
  expect(low.map).toBe(512);
  expect(inTexels(low)).toBeCloseTo(.018*2048/14,6);
  // A quarter of the map covers half the distance.
  expect(low.half/full.half).toBeCloseTo(.5,6);
});

it('does the same for directional lamps, except the one being dragged',()=>{
  const world=build({shadows,lights:[lamp]}),moon=world.lights.get('moon') as DirectionalLight;
  world.camera.position.set(60,5,0);
  world.camera.lookAt(60,0,-20);
  expect(drawn(world,world.camera,moon).target.distanceTo(new Vector3(60,0,-20))).toBeLessThan(25);
  expect(moon.position.toArray()).toEqual([4,9,3]);
  world.holdLight(moon);
  expect(drawn(world,world.camera,moon).position.toArray()).toEqual([4,9,3]);
  world.holdLight();
  expect(drawn(world,world.camera,moon).position.x).toBeGreaterThan(20);
});

it('restores the fixed boxes when the setting is removed',()=>{
  const world=build({shadows,lights:[lamp]}),moon=world.lights.get('moon')!;
  drawn(world);
  world.sync({...createProject(),lights:[lamp]});
  expect(drawn(world)).toMatchObject({half:7,far:40,bias:-.00025,normalBias:.018});
  expect(world.sun.target.parent).toBeNull();
  expect(moon.shadow).toMatchObject({bias:-.00035,normalBias:.016});
  expect(moon.shadow.camera).toMatchObject({right:10,far:500});
});

it('gives the light back when a draw fails',()=>{
  const world=build({shadows});
  world.camera.position.set(90,5,0);
  expect(()=>renderGameFrame({render(){throw new Error('lost');}} as unknown as WebGLRenderer,world.scene,world.camera)).toThrow('lost');
  expect(world.sun.position.toArray()).toEqual([-6,10,5]);
});

it('stays steady with the sun straight overhead',()=>{
  const world=build({shadows,sunDirection:{elevation:90,azimuth:0}});
  const a=drawn(world);
  world.sun.position.x+=1e-9;
  const b=drawn(world);
  expect(a.position.distanceTo(b.position)).toBeLessThan(1e-3);
  expect(a.normalBias).toBeGreaterThan(0);
});

it('keeps casters that throw a shadow into a moved box',()=>{
  const world=build({shadows});
  world.camera.position.set(70,6,70);
  world.camera.lookAt(70,0,40);
  let inside:boolean|undefined,outside:boolean|undefined;
  renderGameFrame({render(scene:Scene){
    scene.updateMatrixWorld();
    const volume=new ShadowVolume();
    expect(volume.configure(world.sun,scene)).toBe(true);
    const aim=world.sun.target.position;
    inside=volume.touches(aim,1);
    outside=volume.touches(new Vector3(-60,0,-60),1);
  }} as unknown as WebGLRenderer,world.scene,world.camera);
  expect(inside).toBe(true);
  expect(outside).toBe(false);
});

it('aims and tints the sun, and leaves both to weather when it is on',()=>{
  const project:GameProject={...createProject(),sunDirection:{elevation:30,azimuth:90},sunColor:'#ff8040'},world=build(project);
  const d=world.sun.position.clone().normalize();
  expect(d.x).toBeCloseTo(Math.cos(Math.PI/6),6);
  expect(d.y).toBeCloseTo(.5,6);
  expect(d.z).toBeCloseTo(0,6);
  expect('#'+world.sun.color.getHexString()).toBe('#ff8040');
  const plain=sunDirection({}),same=build({sunDirection:plain});
  expect(same.sun.position.distanceTo(new Vector3(-6,10,5))).toBeLessThan(1e-6);
  world.sync({...project,weather:{preset:'Clear',elevation:70,azimuth:0}});
  expect(world.sun.position.clone().normalize().y).toBeCloseTo(Math.sin(70*Math.PI/180),5);
  world.sync(project);
  expect(world.sun.position.clone().normalize().x).toBeCloseTo(Math.cos(Math.PI/6),6);
});

it('refuses shadow and sun settings outside their limits',()=>{
  const bad:unknown[]=[{shadows:{}},{shadows:{distance:4}},{shadows:{distance:151}},{shadows:{distance:'40'}},{shadows:{distance:40,size:8192}},
    {shadows:[40]},{shadows:null},{sunDirection:{elevation:91,azimuth:0}},{sunDirection:{elevation:NaN,azimuth:0}},{sunDirection:{elevation:10}},
    {sunDirection:{elevation:10,azimuth:400}},{sunDirection:{elevation:1,azimuth:1,__proto__x:1}},{sunColor:'red'},{sunColor:'#fff'},{sunColor:3}];
  for(const fields of bad)expect(()=>validateProject({...createProject(),...fields as object}),JSON.stringify(fields)).toThrow(/Choose a (shadow|sun)/);
});
