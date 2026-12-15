// From the repository root, run with Node after compiling an isolated snapshot.
// npx esbuild packages/@softn/game/bench/occlusion.ts --bundle --platform=node --alias:@softn/game=./packages/@softn/game/src/index.ts --outfile=.cache/occlusion.cjs
// node .cache/occlusion.cjs
import {performance} from 'node:perf_hooks';
import {cloudRoute} from './workloads';

const route=cloudRoute();
const frames=240;
function trial(moving:boolean) {
  const start=performance.now();
  const result=route.flight(moving,frames);
  return {elapsed:performance.now()-start,...result};
}
const trials=[[],[]] as ReturnType<typeof trial>[][];
for(let round=0;round<12;round++) for(let i=0;i<2;i++) {
  const k=(round+i)%2;
  const result=trial(!!k);
  if(round>=3) trials[k].push(result);
}
for(let k=0;k<2;k++) {
  const {elapsed,hidden,walls,offscreen}=trials[k].sort((a,b)=>a.elapsed-b.elapsed)[4];
  if(!hidden || !offscreen || trials[k].some(t=>t.hidden!==hidden || t.walls!==walls || t.offscreen!==offscreen))
    throw new Error('Inconsistent culling results.');
  process.stdout.write((k?'Flight':'Dock')+' median '+elapsed.toFixed(2)+' ms / '+frames+' frames, '+
    route.nodes+' nodes, '+walls+' walls, '+hidden+' hidden, '+offscreen+' offscreen\n');
}
route.dispose();
