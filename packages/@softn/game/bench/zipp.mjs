// Run from the repository root after building @softn/container.
import {readFileSync} from 'node:fs';
import {build} from 'esbuild';
import {Engine,initSync} from '../../container/dist/runtime/engines/zipp-javascript-lite.glue.js';

const wasm=new URL('../../container/dist/runtime/engines/zipp-javascript-lite.wasm',import.meta.url);
initSync({module:readFileSync(wasm)});
const {outputFiles}=await build({
  entryPoints:['packages/@softn/game/bench/workloads.ts'],
  bundle:true,write:false,format:'iife',globalName:'scenes',
  alias:{'@softn/game':'./packages/@softn/game/src/index.ts'},
  define:{__SOFTN_GAME_GUEST__:'true'},
});

const engine=new Engine();
function run(source) {
  engine.renewInstructionBudget();
  return engine.evalInContext(source);
}
function measure(name,source,count) {
  const summary=run('JSON.stringify('+source+')');
  const steps=engine.resourceUsage().stepsUsed;
  console.log(name+'    '+Math.round(steps/count)+' steps per tick    '+summary);
  return JSON.parse(summary);
}
try {
  engine.setInstructionBudget(200000000);
  engine.initScript(outputFiles[0].text);
  run('(globalThis.rig=scenes.stuntDrop(),true)');
  const drop=measure('Stunt Lab   ','rig.advance(330)',330);
  if(!drop.landed)throw new Error('The ragdoll missed the mat');
  run('(rig.dispose(),globalThis.route=scenes.cloudRoute(),true)');
  for(const moving of [false,true]){
    const stats=measure(moving?'Cloud flight':'Cloud dock  ','route.flight('+moving+',240)',240);
    if(!stats.hidden || !stats.walls || !stats.offscreen)throw new Error('Empty visibility workload');
  }
  run('route.dispose()');
} finally {
  engine.free();
}
