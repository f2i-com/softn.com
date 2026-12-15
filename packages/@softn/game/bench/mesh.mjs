// Run from the repository root after building @softn/container.
import {readFileSync} from 'node:fs';
import {build} from 'esbuild';
import {Engine,initSync} from '../../container/dist/runtime/engines/zipp-javascript-lite.glue.js';

const wasm=new URL('../../container/dist/runtime/engines/zipp-javascript-lite.wasm',import.meta.url);
initSync({module:readFileSync(wasm)});

// Keep the mesh, both builders and the byte comparison inside ZIPP.
const {outputFiles}=await build({
  bundle:true,write:false,format:'iife',
  stdin:{resolveDir:process.cwd(),contents:`
    import {validateMesh,meshGeometry} from './packages/@softn/game/src/modeling';
    import {PolygonPreparation} from './packages/@softn/game/src/mesh-preparation';
    const vertices=[],faces=[];
    for(let y=0;y<33;y++)for(let x=0;x<33;x++) {
      const i=vertices.length;
      vertices.push([x,y,Math.sin(y+x*.1)]);
      if(x && y)faces.push([i-34,i-33,i,i-1]);
    }
    const mesh={vertices,faces};
    const work=new PolygonPreparation([{kind:'mesh',mesh}]);
    let original;
    globalThis.complete=()=>{
      original=meshGeometry(validateMesh(mesh));
      return original.attributes.position.count;
    };
    globalThis.advance=()=>work.step();
    const bytes=a=>new Uint8Array(a.buffer,a.byteOffset,a.byteLength);
    globalThis.compare=()=>{
      const result=work.geometries.values().next().value;
      for(const key of ['position','normal','uv']) {
        const a=bytes(original.attributes[key].array);
        const b=bytes(result.attributes[key].array);
        if(a.length!==b.length || !a.every((v,i)=>v===b[i]))throw new Error(key+' bytes differ');
      }
      if(JSON.stringify(original.userData.polygons)!==JSON.stringify(result.userData.polygons))
        throw new Error('Polygon mappings differ');
      original.dispose();
      work.dispose();
    };
  `},
});

const engine=new Engine();
function run(source) {
  engine.renewInstructionBudget();
  return engine.evalInContext(source);
}
try {
  engine.setInstructionBudget(200000000);
  engine.initScript(outputFiles[0].text);
  if(run('complete()')!==6144)throw new Error('Unexpected vertex count');
  const full=engine.resourceUsage().stepsUsed;
  // A timer can run several chunks. Count each separately so the result
  // does not depend on CPU speed, timer resolution or browser scheduling.
  let total=0,peak=0,chunks=0,done=false;
  while(!done) {
    if(++chunks>512)throw new Error('Mesh preparation stalled');
    done=run('advance()');
    const steps=engine.resourceUsage().stepsUsed;
    total+=steps;
    peak=Math.max(peak,steps);
  }
  run('compare()');
  console.log('1,024 quads, 6,144 vertices, matching attribute bytes and polygon mappings');
  console.log('Synchronous '+full+' steps, streamed '+total+' steps in '+chunks+' chunks, largest '+peak+' steps');
} finally {
  engine.free();
}
