// From the repository root, run with Node after compiling an isolated snapshot.
// npx esbuild packages/@softn/game/bench/occlusion.ts --bundle --platform=node --outfile=.cache/occlusion.cjs
// node .cache/occlusion.cjs
import {performance} from 'node:perf_hooks';
import {cloudPost} from '../../../../examples/game-studio/Cloud-Post';
import {GameScene} from '../src/scene';
import {OcclusionCuller} from '../src/occlusion';

const project=cloudPost();
const game=new GameScene(project,undefined,true);
const {scene,camera,objects}=game;
const nodes=project.nodes.filter(n=>objects.has(n.id));
const culler=new OcclusionCuller({...project,nodes},objects);
const base=camera.position.x;
const frames=240;

// Isolate culling from animation, rendering, level creation and streaming.
// The second pass follows the same camera path in every repetition.
function trial(moving:boolean) {
  let hidden=0,walls=0;
  const start=performance.now();
  for(let i=0;i<frames;i++) {
    camera.position.x=base+(moving?8*i/frames:0);
    const original=culler.begin(scene,camera,false);
    walls+=culler.stats.occluders;
    hidden+=culler.stats.occluded;
    culler.end(scene,original);
  }
  return {elapsed:performance.now()-start,hidden,walls};
}
const trials=[[],[]] as ReturnType<typeof trial>[][];
for(let round=0;round<12;round++) for(let i=0;i<2;i++) {
  const k=(round+i)%2;
  const result=trial(!!k);
  if(round>=3) trials[k].push(result);
}
for(let k=0;k<2;k++) {
  const {elapsed,hidden,walls}=trials[k].sort((a,b)=>a.elapsed-b.elapsed)[4];
  if(!hidden || trials[k].some(t=>t.hidden!==hidden || t.walls!==walls)) throw new Error('Inconsistent culling results.');
  process.stdout.write((k?'Flight':'Dock')+' median '+elapsed.toFixed(2)+' ms / '+frames+' frames, '+
    nodes.length+' nodes, '+walls+' walls, '+hidden+' hidden\n');
}
game.dispose();
