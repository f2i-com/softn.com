import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { createProject, makeNode, type GameNode } from '../src/project';
import { GameScene, createModel, renderGameFrame } from '../src/scene';
import { OcclusionCuller } from '../src/occlusion';

const wall=()=>makeNode('box','wall',{position:[0,0,-6],scale:[4,4,.25]});
const cube=()=>makeNode('box','cube',{position:[0,0,-12]});
type Mesh=THREE.Mesh<THREE.BufferGeometry,THREE.MeshStandardMaterial>;

function setup(nodes:GameNode[]=[wall(),cube()],ortho=false) {
  const project={...createProject(),nodes,sun:0};
  const game=new GameScene(project);
  const {scene,objects}=game;
  const camera=ortho ? new THREE.OrthographicCamera(-8,8,8,-8,.05,500) : new THREE.PerspectiveCamera(65,1,.05,500);
  const culler=new OcclusionCuller(project,objects);
  const get=(id:string)=>objects.get(id) as Mesh;
  const draw=(shadows=true)=>{
    const previous=culler.begin(scene,camera,shadows);
    const seen=scene.children.filter(o=>o.userData.nodeId).map(o=>o.userData.nodeId as string);
    culler.end(scene,previous);
    return seen;
  };
  return {game,scene,objects,camera,culler,get,draw};
}

describe('conservative camera occlusion',()=>{
  it('drops an isolated streamed sphere outside the view and honours changes of scale and nested mirrors',()=>{
    const node=makeNode('sphere','ball',{position:[60,0,-12]});
    const {game,culler,objects,get,draw,scene}=setup([node]);
    culler.add([node],objects,true);
    expect(draw(false)).toEqual([]);
    get('ball').scale.setScalar(90);
    expect(draw(false)).toEqual(['ball']);
    get('ball').scale.setScalar(1);
    const mirror=new THREE.Mesh(new THREE.PlaneGeometry(),new THREE.ShaderMaterial({defines:{SOFTN_WATER:1}}));
    const group=new THREE.Group().add(mirror);
    scene.add(group);
    expect(draw(false)).toEqual(['ball']);
    group.visible=false;
    expect(draw(false)).toEqual([]);
    get('ball').position.x=0;
    expect(draw(false)).toEqual(['ball']);
    game.dispose();
  });

  it('rejects stale occluders when a script replaces a vertex array with the same version',()=>{
    const {get,draw,game}=setup();
    expect(draw(false)).toEqual(['wall']);
    const position=get('wall').geometry.attributes.position as THREE.BufferAttribute;
    position.array=new Float32Array(position.array.length);
    expect(draw(false)).toEqual(['wall','cube']);
    game.dispose();
  });

  it.each([false,true])('omits offscreen streamed scenery before batching and restores it on re-entry (ortho %s)',ortho=>{
    const {game,culler,scene,objects,draw,get}=setup([wall(),cube()],ortho);
    const far=get('cube');
    get('wall').visible=false;
    far.position.x=80;
    expect(draw(false)).toContain('cube');
    culler.add([cube()],objects,true);
    expect(draw(false)).not.toContain('cube');
    expect(culler.stats.occluded).toBe(0);
    expect(scene.children).toContain(far);
    far.position.x=0;
    expect(draw(false)).toContain('cube');
    far.position.x=80;
    far.frustumCulled=false;
    expect(draw(false)).toContain('cube');
    far.frustumCulled=true;
    const light=new THREE.SpotLight();
    light.castShadow=true;
    scene.add(light);
    expect(draw()).toContain('cube');
    light.visible=false;
    expect(draw()).not.toContain('cube');
    game.dispose();
  });

  it('runs before play-mode instancing and restores the full logical scene on a failed render',()=>{
    const game=new GameScene({...createProject(),sun:0,occlusionCulling:true,autoLOD:true,instancing:true,
      camera:{position:[0,0,0],target:[0,0,-12]},
      nodes:[wall(),...Array.from({length:8},(_,i)=>makeNode('box','tile'+i,{position:[0,0,-12-i]}))],
    },undefined,true);
    const logical=game.scene.children;
    const renderer={render(){throw new Error('render failed');}} as unknown as THREE.WebGLRenderer;
    expect(()=>renderGameFrame(renderer,game.scene,game.camera)).toThrow('render failed');
    expect(game.worldStats.occluded).toBe(8);
    expect(game.instanceStats.instances).toBe(1);
    expect(game.scene.children).toBe(logical);
    game.objects.get('wall')!.visible=false;
    expect(()=>renderGameFrame(renderer,game.scene,game.camera)).toThrow('render failed');
    expect(game.instanceStats.instances).toBeGreaterThan(1);
    game.dispose();
  });

  it.each([false,true])('hands only batched tests to a capable main view and clears the planes (ortho %s)',ortho=>{
    const game=new GameScene({...createProject(),sun:0,occlusionCulling:true,instancing:true,
      camera:{position:[0,0,0],target:[0,0,-12],...(ortho?{orthoHeight:8}:{})},
      nodes:[wall(),makeNode('cone','loose',{position:[0,0,-12]}),...Array.from({length:6},(_,i)=>makeNode('sphere','ball'+i,{position:[0,0,-12-i]}))],
    },undefined,true);
    const {scene,camera}=game;
    let planes:Float32Array|undefined;
    const renderer={softnBackend:'webgpu',softnWallCulling:true,render(){
      planes=scene.userData.softnOccluders;
    }};
    const draw=()=>renderGameFrame(renderer as unknown as THREE.WebGLRenderer,scene,camera);
    try {
      draw();
      expect(game.instanceStats.instances).toBe(6);
      expect(game.worldStats.occluded).toBe(1);
      expect(scene.userData.softnOccluders).toBeUndefined();
      expect(planes).toBeInstanceOf(Float32Array);
      expect(planes!.length).toBe(40);
      expect(Array.from(planes!.slice(0,2))).toEqual([1,Number(ortho)]);
      expect(planes![2]).toBeGreaterThan(0);
      expect(planes![4]).toBe(4);
      const saved=planes!.slice();
      draw();
      expect(planes).toEqual(saved);
      const screen=game.objects.get('wall')! as Mesh;
      screen.position.x=.1;
      draw();
      expect(planes).not.toEqual(saved);
      screen.material.transparent=true;
      draw();
      expect(planes).toBeUndefined();
      expect(game.worldStats.occluded).toBe(0);
      screen.material.transparent=false;
      for(const skip of ['webgl2','legacy','optOut']) {
        renderer.softnBackend=skip==='webgl2'?'webgl2':'webgpu';
        renderer.softnWallCulling=skip!=='legacy';
        scene.userData.softnGPUCulling=skip!=='optOut';
        draw();
        expect(planes).toBeUndefined();
        expect(game.worldStats.occluded).toBe(7);
        expect(game.instanceStats.instances).toBe(0);
      }
      scene.userData.softnGPUCulling=true;
      renderer.render=()=>{throw new Error('abort');};
      expect(draw).toThrow('abort');
      expect(scene.userData.softnOccluders).toBeUndefined();
      expect(scene.children).toContain(game.objects.get('ball0'));
    }finally{game.dispose();}
  });

  it('swaps only the draw list, restores object identities and rechecks moving cameras and walls',()=>{
    const {scene,camera,get,culler,draw}=setup([
      wall(),cube(),makeNode('sphere','ball',{position:[0,1.2,-13]}),
      makeNode('cone','side',{position:[4,0,-12]}),
      makeNode('cylinder','front',{position:[0,0,-4]}),
    ]);
    const logical=scene.children;
    const previous=culler.begin(scene,camera);
    expect(previous).toBe(logical);
    expect(scene.children).not.toContain(get('cube'));
    expect(get('cube').parent).toBe(scene);
    expect(get('cube').visible).toBe(true);
    expect(culler.stats.occluded).toBe(2);
    culler.end(scene,previous);
    expect(scene.children).toBe(logical);
    expect(draw()).toEqual(['wall','side','front']);
    camera.position.x=5;
    expect(draw()).toContain('cube');
    camera.position.x=0;
    get('wall').position.x=4;
    expect(draw()).toContain('cube');
    get('wall').position.x=0;
    get('wall').visible=false;
    expect(draw()).toContain('cube');
    get('wall').visible=true;
    expect(draw()).not.toContain('cube');
    get('cube').position.z=-4;
    expect(draw()).toContain('cube');
  });

  it('matches a fresh projection after edits to cached walls, hidden members and the camera',()=>{
    // More walls than the projection budget, including several with
    // identical scores: replacing one must invalidate the old silhouette.
    const nodes=[cube(),wall(),...Array.from({length:38},(_,i)=>makeNode('box','bank'+i,{
      position:[(i%2?1:-1)*3.4,0,-6-Math.floor(i/2)],scale:[2,3,.5],
    }))];
    const {get,draw,camera,scene,objects,culler}=setup(nodes);
    const verify=()=>{
      const cached=draw(false),stats={...culler.stats};
      expect(draw(false)).toEqual(cached);
      const fresh=new OcclusionCuller({...createProject(),nodes},objects);
      const all=fresh.begin(scene,camera,false);
      expect(scene.children.map(o=>o.userData.nodeId).filter(Boolean)).toEqual(cached);
      expect(fresh.stats).toEqual(stats);
      fresh.end(scene,all);
      return cached;
    };
    expect(verify()).not.toContain('cube');
    get('cube').material.transparent=true;
    expect(verify()).toContain('cube');
    get('cube').material.transparent=false;
    get('wall').rotation.y=Math.PI/2;
    expect(verify()).toContain('cube');
    get('wall').rotation.y=0;
    get('wall').scale.x=.25;
    expect(verify()).toContain('cube');
    get('wall').scale.x=4;
    get('cube').position.x=5;
    verify();
    get('cube').position.x=0;
    get('wall').visible=false;
    expect(verify()).toContain('cube');
    get('wall').visible=true;
    expect(verify()).not.toContain('cube');
    camera.zoom=.02;
    camera.updateProjectionMatrix();
    expect(verify()).toContain('cube');
  });

  it.each([true,false])('tests the actual rotated silhouette, not just a screen rectangle (parallel %s)',ortho=>{
    const {camera,get,draw}=setup(undefined,ortho);
    const target=get('cube'), screen=get('wall');
    screen.rotation.z=Math.PI/4;
    target.scale.setScalar(.2);
    expect(draw()).not.toContain('cube');
    // The top-right corner of a diamond's AABB is outside its hull.
    target.position.set(2,2,-12);
    if(!ortho) target.position.set(4,4,-12);
    expect(draw()).toContain('cube');
    target.position.set(0,0,-12);
    screen.rotation.set(.2,.34,.52);
    const rotation=new THREE.Quaternion().setFromEuler(new THREE.Euler(.7,-1.2,-.4));
    const offset=new THREE.Vector3(-12,7,20);
    for(const o of [camera,screen,target]) {
      o.position.applyQuaternion(rotation).add(offset);
      o.quaternion.premultiply(rotation);
    }
    expect(draw()).not.toContain('cube');
    target.position.add(new THREE.Vector3(5,0,0).applyQuaternion(rotation));
    expect(draw()).toContain('cube');
  });

  it('keeps near-clipped walls, overlapping depths and geometry beyond a wall edge out of the hidden set',()=>{
    const {camera,get,draw,culler}=setup();
    get('wall').position.z=-.1;
    expect(draw()).toContain('cube');
    expect(culler.stats.occluded).toBe(0);
    get('wall').position.z=-6;
    get('cube').position.z=-6.6;
    expect(draw()).toContain('cube');
    get('cube').position.z=-12;
    get('cube').scale.set(9,1,1);
    expect(draw()).toContain('cube');
    get('cube').scale.setScalar(1);
    camera.near=6;
    camera.updateProjectionMatrix();
    expect(draw()).toContain('cube');
  });

  it('rejects edited or clipped occluders, unsupported materials, geometry callbacks and out-of-layer walls',()=>{
    const {get,draw}=setup();
    const screen=get('wall'), target=get('cube'), m=screen.material;
    for(const key of ['transparent','wireframe','stencilWrite','polygonOffset','alphaHash'] as const) {
      m[key]=true;
      expect(draw()).toContain('cube');
      m[key]=false;
    }
    m.depthWrite=false;
    expect(draw()).toContain('cube');
    m.depthWrite=true;
    screen.layers.set(1);
    expect(draw()).toContain('cube');
    screen.layers.set(0);
    screen.geometry.setDrawRange(0,6);
    expect(draw()).toContain('cube');
    screen.geometry.setDrawRange(0,Infinity);
    target.add(new THREE.Group());
    expect(draw()).toContain('cube');
    target.clear();
    target.material.onBeforeCompile=()=>{};
    expect(draw()).toContain('cube');
    target.material.onBeforeCompile=THREE.Material.prototype.onBeforeCompile;
    expect(draw()).not.toContain('cube');
    screen.geometry.attributes.position.needsUpdate=true;
    expect(draw()).toContain('cube');
  });

  it('preserves casters in shadow volumes, honors shadow opt-outs and keeps all casters for spotlights',()=>{
    const {scene,get,draw}=setup();
    const light=new THREE.DirectionalLight();
    light.position.set(0,0,4);
    light.target.position.set(0,0,-12);
    light.castShadow=true;
    scene.add(light,light.target);
    expect(draw()).toContain('cube');
    expect(draw(false)).not.toContain('cube');
    get('cube').castShadow=false;
    expect(draw()).not.toContain('cube');
    get('cube').castShadow=true;
    light.position.x=light.target.position.x=20;
    expect(draw()).not.toContain('cube');
    const spot=new THREE.SpotLight();
    spot.castShadow=true;
    scene.add(spot);
    expect(draw()).toContain('cube');
    spot.visible=false;
    expect(draw()).not.toContain('cube');
  });

  it('keeps the full scene for dynamic mirrors and water including nested and multi-material meshes',()=>{
    const {scene,culler,draw}=setup();
    const material=new THREE.ShaderMaterial({defines:{SOFTN_MIRROR_AXIS:3}});
    const group=new THREE.Group();
    group.add(new THREE.Mesh(new THREE.BoxGeometry(),[new THREE.MeshBasicMaterial(),material]));
    scene.add(group);
    expect(draw()).toContain('cube');
    expect(culler.stats).toEqual({occluders:0,occluded:0});
    material.defines={SOFTN_WATER:1};
    expect(draw()).toContain('cube');
    group.visible=false;
    expect(draw()).not.toContain('cube');
    group.visible=true;
    scene.userData.softnReflectionPlanes=0;
    expect(draw()).not.toContain('cube');
  });

  it('uses real mesh bounds and supports streaming chunks with recycled IDs',()=>{
    const {get,objects,scene,culler,draw}=setup();
    culler.remove([wall()]);
    expect(draw()).toContain('cube');
    scene.remove(get('wall'));
    const replacement=createModel(wall());
    scene.add(replacement);
    objects.set('wall',replacement);
    const plaque=makeNode('mesh','plaque',{position:[0,0,-12],mesh:{
      vertices:[[5,0,0],[6,0,0],[5,1,0]],faces:[[0,1,2]],
    }});
    objects.set(plaque.id,createModel(plaque));
    scene.add(get(plaque.id));
    culler.add([wall(),plaque],objects);
    expect(draw()).toEqual(['wall','plaque']);
    get(plaque.id).position.x=-5.5;
    expect(draw()).toEqual(['wall']);
    culler.remove([plaque]);
    expect(draw()).toEqual(['wall','plaque']);
  });

  it('bounds the silhouette budget and rejects custom clipping projections',()=>{
    const {camera,culler,draw}=setup([wall(),...Array.from({length:120},(_,i)=>
      makeNode('box','item'+i,{position:[i%6-3,Math.floor(i/6)%5-2,-12-Math.floor(i/30)]}))]);
    expect(draw()).not.toContain('item4');
    expect(culler.stats.occluders).toBe(12);
    camera.projectionMatrix.elements[2]=.6;
    expect(draw()).toContain('item4');
    expect(culler.stats).toEqual({occluders:0,occluded:0});
  });

  it('rechecks the ranked prefix after a rejected wall or the last usable wall changes',()=>{
    const slats=Array.from({length:36},(_,i)=>makeNode('box','slat'+i,{
      position:[0,0,-5],scale:[.01,6,6],
    }));
    const {draw,get,culler,game}=setup([...slats,wall(),cube()],true);
    // All 36 slats outrank the real wall but project to less than the
    // minimum screen width. A back-facing slat frees one projection.
    expect(draw(false)).toContain('cube');
    expect(culler.stats.occluders).toBe(0);
    get('slat0').material.side=THREE.BackSide;
    expect(draw(false)).not.toContain('cube');
    expect(culler.stats.occluders).toBe(1);
    get('slat0').material.side=THREE.DoubleSide;
    expect(draw(false)).toContain('cube');
    // Fill all 12 silhouette slots before the centre wall. With the
    // camera parked a material edit must let that wall back into the list.
    for(let i=0;i<36;i++) {
      const o=get('slat'+i);
      o.visible=i<12;
      o.scale.x=1;
      o.position.x=4;
    }
    expect(draw(false)).toContain('cube');
    expect(culler.stats.occluders).toBe(12);
    get('slat11').material.transparent=true;
    expect(draw(false)).not.toContain('cube');
    expect(draw(false)).not.toContain('cube');
    get('wall').material.transparent=true;
    expect(draw(false)).toContain('cube');
    get('wall').material.transparent=false;
    expect(draw(false)).not.toContain('cube');
    game.dispose();
  });

  it.each([false,true])('keeps indexed silhouettes exact across viewport changes and moving bounds (parallel %s)',ortho=>{
    const screens=[-2.6,0,2.6].map((x,i)=>makeNode('box','screen'+i,{
      position:[x,0,-6],scale:[1.5,2,.25],
    }));
    const target=makeNode('sphere','target',{position:[0,0,-12],scale:[.25,.25,.25]});
    const {draw,get,culler,camera,game}=setup([...screens,target],ortho);
    if(camera instanceof THREE.OrthographicCamera) {
      camera.left=8;
      camera.right=-8;
    }
    camera.setViewOffset(1000,1000,55,0,900,1000);
    for(const x of [-2.6,0,2.6]) {
      const o=get('target');
      o.position.x=x*(ortho ? 1 : 2);
      expect(draw(false)).not.toContain('target');
      expect(culler.stats.occluders).toBe(3);
      o.scale.setScalar(3);
      expect(draw(false)).toContain('target');
      o.scale.setScalar(.25);
      expect(draw(false)).not.toContain('target');
      o.position.x=1.3*(ortho ? 1 : 2);
      expect(draw(false)).toContain('target');
      camera.position.x+=.02;
    }
    game.dispose();
  });

  it.each([false,true])('validates every omitted corner against real triangle raycasts (parallel %s)',ortho=>{
    const nodes=[wall(),...Array.from({length:10},(_,i)=>makeNode('box','item'+i))];
    const {scene,camera,culler,get}=setup(nodes,ortho);
    const ray=new THREE.Raycaster(), vertex=new THREE.Vector3();
    const screen=get('wall');
    let seed=34883, checked=0;
    const random=()=>((seed=(1664525*seed+1013904223)>>>0)/4294967296);
    for(let i=0;i<50;i++) {
      camera.position.set(random()*30-15,random()*30-15,random()*30-15);
      camera.rotation.set(random()*6,random()*6,random()*6);
      for(const node of nodes) {
        const o=get(node.id);
        if(o===screen) {
          o.position.set(0,0,-6);
          o.scale.set(3+random()*6,3+random()*6,.15);
        } else {
          o.position.set(random()*10-5,random()*10-5,-12-random()*10);
          o.scale.setScalar(.1+random());
        }
        o.position.applyQuaternion(camera.quaternion).add(camera.position);
        o.rotation.set(random()*2-1,random()*2-1,random()*2-1);
        o.quaternion.premultiply(camera.quaternion);
      }
      scene.updateMatrixWorld();
      const previous=culler.begin(scene,camera);
      for(const node of nodes) {
        const o=get(node.id);
        if(scene.children.includes(o)) continue;
        checked++;
        for(let k=0;k<8;k++) {
          vertex.set(k&1 ? .5 : -.5,k&2 ? .5 : -.5,k&4 ? .5 : -.5).applyMatrix4(o.matrixWorld);
          const projected=vertex.clone().project(camera);
          ray.setFromCamera(new THREE.Vector2(projected.x,projected.y),camera);
          const distance=ray.ray.origin.distanceTo(vertex);
          // Another box may be responsible for the occlusion.
          const first=ray.intersectObjects(scene.children,false)[0];
          expect(first?.distance).toBeLessThan(distance);
        }
      }
      culler.end(scene,previous);
    }
    expect(checked).toBeGreaterThan(10);
  });
});
