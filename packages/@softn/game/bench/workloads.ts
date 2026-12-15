import {cloudPost} from '../../../../examples/game-studio/Cloud-Post';
import {frameCamera, GameScene} from '../src/scene';
import {OcclusionCuller} from '../src/occlusion';
import {InstanceBatches} from '../src/instancing';
import {splitWorld} from '../src/streaming';
import {PhysicsWorld} from '../src/physics';
import type {GameProject} from '../src/project';
import stunt from '../../../../examples/game-studio/Stunt-Lab.game.json';

// Keep setup outside both the ZIPP instruction count and the Node timer.
export function cloudRoute(delegate=false) {
  const project=cloudPost();
  const game=new GameScene(project,undefined,true);
  const {scene,camera,objects}=game;
  // Match play mode. Only the loaded cells can omit offscreen scenery.
  const {core,local}=splitWorld(project);
  const batches=delegate ? new InstanceBatches(core,objects) : undefined;
  const culler=new OcclusionCuller(core,objects,batches);
  for(const nodes of local.values()) {
    if(!objects.has(nodes[0].id))continue;
    batches?.add(nodes,objects);
    culler.add(nodes,objects,true);
  }
  frameCamera(camera,16/9,project.camera);
  const base=camera.position.x;
  const [tx,ty,tz]=project.camera!.target;
  function flight(moving:boolean,frames:number) {
    let hidden=0,walls=0,offscreen=0;
    for(let i=0;i<frames;i++) {
      const x=moving ? 8*i/frames : 0;
      camera.position.x=base+x;
      camera.lookAt(tx+x,ty,tz);
      const original=culler.begin(scene,camera,true,delegate);
      walls+=culler.stats.occluders;
      hidden+=culler.stats.occluded;
      offscreen+=original.length-scene.children.length-culler.stats.occluded;
      culler.end(scene,original);
    }
    return {hidden,walls,offscreen};
  }
  return {flight,nodes:objects.size,dispose(){batches?.dispose();game.dispose();}};
}

export function stuntDrop() {
  const project=stunt as GameProject;
  const game=new GameScene(project,undefined,true);
  let tick=0,landed=0;
  const world=new PhysicsWorld(project,game.objects,hit=>{
    if(!landed && (hit.a==='pad' || hit.b==='pad'))landed=tick;
  });
  function advance(ticks:number) {
    for(let i=0;i<ticks;i++) {
      if(tick===60)world.impulse('dummy',[25,-42,6]);
      tick++;
      world.step(1/60);
    }
    return {tick,landed};
  }
  return {advance,dispose:()=>game.dispose()};
}
