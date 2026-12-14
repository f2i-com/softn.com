import * as THREE from 'three';
import { Game } from '../../packages/@softn/game/src/game';
import { createProject, makeNode } from '../../packages/@softn/game/src/project';
import { frameCamera, renderGameFrame } from '../../packages/@softn/game/src/scene';
import { createParticles, maxParticlesPerEmitter } from '../../packages/@softn/game/src/particles';

export function measureGPU() {
  const canvas=document.querySelector('canvas')!;
  const renderer=new THREE.WebGLRenderer({canvas,antialias:false});
  renderer.setSize(256,128,false);
  const gl=renderer.getContext();
  const project=createProject();
  project.background='#000000';
  project.camera={position:[0,0,12],target:[0,0,0],orthoHeight:16};
  project.sharePrimitives=true;
  project.nodes=Array.from({length:512},(_,i)=>makeNode('box','b'+i,{
    position:[i%32-15.5,Math.floor(i/32)-7.5,0],scale:[.75,.75,.5],
    color:['#ff6525','#50cdbe','#457fff'][i%3],
  }));
  function pixels(game:Game) {
    frameCamera(game.camera,2,game.project.camera);
    renderGameFrame(renderer,game.scene,game.camera);
    const bytes=new Uint8Array(256*128*4);
    gl.readPixels(0,0,256,128,gl.RGBA,gl.UNSIGNED_BYTE,bytes);
    return {bytes,calls:renderer.info.render.calls,points:renderer.info.render.points};
  }
  function boxes(instancing:boolean) {
    const game=new Game({...project,instancing});
    const first=pixels(game);
    const box=game.objects.get('b7') as THREE.Mesh<THREE.BufferGeometry,THREE.MeshStandardMaterial>;
    box.material.color.set('#1d8755');
    box.position.y+=.25;
    game.objects.get('b301')!.visible=false;
    const second=pixels(game);
    game.dispose();
    return {first,second};
  }
  function difference(a:Uint8Array,b:Uint8Array) {
    let count=0;
    for(let i=0;i<a.length;i++) if(Math.abs(a[i]-b[i])>2) count++;
    return count;
  }
  const plain=boxes(false),batched=boxes(true);
  project.nodes=[makeNode('sphere','sky',{
    particles:{...createParticles('Nebula'),count:maxParticlesPerEmitter,seed:91,size:.01,spread:7},
  })];
  const sky=new Game(project);
  (sky.objects.get('sky') as THREE.Mesh<THREE.BufferGeometry,THREE.Material>).material.visible=false;
  const stars=pixels(sky);
  sky.step(.1);
  const moved=pixels(sky);
  sky.restart();
  const replay=pixels(sky);
  sky.setEmitterEnabled('sky',false);
  sky.step(.1);
  const off=pixels(sky);
  sky.dispose();
  renderer.dispose();
  return {
    calls:[plain.first.calls,batched.first.calls,batched.second.calls],
    initialDifference:difference(plain.first.bytes,batched.first.bytes),
    editedDifference:difference(plain.second.bytes,batched.second.bytes),
    editedPixels:difference(batched.first.bytes,batched.second.bytes),
    points:stars.points, starCalls:stars.calls, off:off.points,
    active:difference(stars.bytes,off.bytes), motion:difference(stars.bytes,moved.bytes),
    replay:difference(stars.bytes,replay.bytes), error:gl.getError(),
  };
}
