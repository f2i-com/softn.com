// Run from the repository root after building @softn/container.
import {readFileSync} from 'node:fs';
import {build} from 'esbuild';
import {Engine,initSync} from '../../container/dist/runtime/engines/zipp-javascript-lite.glue.js';

const wasm=new URL('../../container/dist/runtime/engines/zipp-javascript-lite.wasm',import.meta.url);
initSync({module:readFileSync(wasm)});
const {outputFiles}=await build({
  bundle:true,write:false,format:'iife',define:{__SOFTN_GAME_GUEST__:'true'},
  stdin:{resolveDir:process.cwd(),contents:`
    import {GameScene} from './packages/@softn/game/src/scene';
    import {createProject,makeNode} from './packages/@softn/game/src/project';
    // Freeze the clock to exercise the hard work caps independently of CPU speed.
    globalThis.performance={now:()=>0};
    let game,item;
    globalThis.start=n=>{
      game?.dispose();
      const nodes=Array.from({length:n},(_,i)=>makeNode('sphere','b'+i,{position:[(i*37%n)/n,0,1]}));
      game=new GameScene({...createProject(),nodes:[],camera:{position:[0,0,6],target:[0,0,0]},
        sharePrimitives:true,autoLOD:true,occlusionCulling:true,streaming:{cellSize:10,radius:1},
        worldCells:[{x:0,z:0,ids:nodes.map(o=>o.id)}]},undefined,true,undefined,true,true);
      // Seed exactly what the async loader returns. Exclude I/O and parsing.
      game.stream.staged.set('0,0',item={nodes,built:0});
    };
    globalThis.construct=()=>{game.updateWorld();return item.built;};
    globalThis.advance=()=>item.stage.register();
    globalThis.publish=()=>{item.stage.attach();return game.objects.size;};
  `},
});

const engine=new Engine();
function run(source) {
  engine.renewInstructionBudget();
  return engine.evalInContext(source);
}
function construct(n) {
  run('start('+n+')');
  for(let frames=1;frames<=n+1;frames++)if(run('construct()')===n)return frames;
  throw new Error('Construction stalled');
}
function publish(n) {
  if(run('publish()')!==n)throw new Error('Incomplete cell');
  return engine.resourceUsage().stepsUsed;
}
try {
  engine.setInstructionBudget(200000000);
  engine.initScript(outputFiles[0].text);
  for(const n of [128,512]) {
    construct(n);
    const direct=publish(n),builds=construct(n);
    let slices=0,peak=0;
    // The successful readiness check and attachment share one update.
    while(!run('advance()')) {
      if(++slices>n)throw new Error('Registration stalled');
      peak=Math.max(peak,engine.resourceUsage().stepsUsed);
    }
    const staged=publish(n);
    console.log(n+' spheres, '+(builds+slices+1)+' updates ('+builds+' build, '+slices+' register, 1 publish)');
    console.log('Attachment steps: '+direct+' direct, '+staged+' staged, largest registration slice '+peak);
  }
} finally {
  engine.free();
}
