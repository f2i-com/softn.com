// From repository root, compile an isolated snapshot and run it with Node.
// npx esbuild packages/@softn/game/bench/physics.ts --bundle --platform=node --outfile=.cache/physics.cjs
// node .cache/physics.cjs
// Pass --examples to include the current examples' tuning and spring-mounted bells.
// Add --contacts to benchmark persistent box manifolds and fast sensor sweeps.
// --spatial adds 128 and 512-body worlds. Compare with --tree or --sweep.
// --snowcap adds the real slalom and a 512-collider, one-mover district.
import { performance } from 'node:perf_hooks';
import { Mesh, Object3D } from 'three';
import { PhysicsWorld } from '../src/physics';
import { meshGeometry } from '../src/modeling';
import type { GameProject } from '../src/project';
import stunt from '../../../../examples/game-studio/Stunt-Lab.game.json';
import silk from '../../../../examples/game-studio/Silk-Sky.game.json';
import { snowcapSprint } from '../../../../examples/game-studio/Snowcap-Sprint';

const box = { ...stunt.nodes.find(n=>n.id==='deck')!, kind:'box', role:'scenery' };
const stack = {
  ...stunt, physics:{gravity:12,floor:0},nodes:Array.from({length:24},(_,i)=>({
    ...box,id:'box'+i,position:[(i%6)*2,.5+Math.floor(i/6),0],rotation:[0,0,0],scale:[1,1,1],
    body:{type:'dynamic'},
  })),
};
const loaded = { ...stack, nodes:stack.nodes.filter((_,i)=>i%6<2).map(n=>({
  ...n,body:{...n.body,canSleep:false},
})) };
const lanes = {
  ...stunt,physics:{gravity:0,floor:null},
  nodes:[
    ...Array.from({length:12},(_,i)=>({...box,kind:'sphere',id:'runner'+i,position:[0,1,i-5.5],
      rotation:[0,0,0],scale:[.2,.2,.2],body:{type:'dynamic',velocity:[70,0,0]}})),
    ...Array.from({length:30},(_,i)=>({...box,id:'gate'+i,position:[4+4*i,1,0],
      rotation:[0,0,0],scale:[.08,1,14],body:{type:'static',sensor:true}})),
  ],
};

function district(size: number, columns: number, moving: number) {
  return { ...stunt,physics:{gravity:0,floor:null},
    nodes:Array.from({length:size},(_,i)=>({
      ...box,id:'block'+i,position:[(i%columns)*5,1,Math.floor(i/columns)*3],
      rotation:[0,0,0],scale:[1,1,1],
      body:moving && i%moving===0 ? {type:'dynamic',velocity:[.4,0,.1]} : {type:'static'},
    })),
  };
}
const crossings = {...lanes,nodes:[
  ...Array.from({length:64},(_,i)=>({...lanes.nodes[0],id:'runner'+i,position:[0,1,i]})),
  ...Array.from({length:448},(_,i)=>({...lanes.nodes[12],id:'gate'+i,
    position:[4+4*Math.floor(i/16),1,4*(i%16)+1.5],scale:[.08,1,3.8]})),
]};

function scenario(source: unknown, kind: string) {
  let project = source as GameProject;
  const override = process.argv.includes('--tree') ? 'tree' : process.argv.includes('--sweep') ? 'sweep' : undefined;
  if (override) project = {...project,physics:{...project.physics,broadPhase:override}};
  const objects = new Map<string,Object3D>();
  for (const node of project.nodes) {
    const o = node.mesh ? new Mesh(meshGeometry(node.mesh,undefined,!!node.softBody)) : new Object3D();
    o.position.fromArray(node.position);
    o.rotation.set(...node.rotation.map(x=>x*Math.PI/180) as [number,number,number]);
    o.scale.fromArray(node.scale);
    o.visible = !node.hidden;
    objects.set(node.id,o);
  }
  let hit = false, crossings = 0, found = 0;
  const world = new PhysicsWorld(project, objects, e=>{
    if (e.b==='pad' || e.a==='pad') hit=true;
    if (e.sensor && e.phase==='begin') crossings++;
  });
  if (kind==='rest') for (let i=0;i<90;i++) world.step(1/60);
  const start = performance.now();
  for (let i=0;i<120;i++) {
    if (kind==='queries512') {
      const x=(i%16)*5;
      const z=(i%32)*3;
      if (world.raycast([x,10,z],[0,-1,0],20)?.id) found++;
      found+=world.overlapSphere([x,1,z],.6).length;
    }
    if (kind==='drop' && i===12) world.impulse('dummy',[25,-42,6]);
    if (kind==='wind') {
      world.setSoftWind('east',[10*Math.sin(i/18),0,4]);
      world.setSoftWind('west',[10*Math.cos(i/18),0,4]);
      world.setSoftPressure('sunbun',1+.08*Math.sin(i/12));
    }
    world.step(1/60);
  }
  const elapsed = performance.now()-start;
  if (kind==='drop' && (!hit || !world.jointState('dummy')?.broken)) throw new Error('Harness missed landing.');
  if (kind==='rest' && !world.sleeping('box0')) throw new Error('Stack did not sleep.');
  if (kind==='idle' && world.jointState('dummy')?.broken) throw new Error('Harness broke prematurely.');
  if (kind==='wind' && !(world.softState('sunbun')!.volume! > .4)) throw new Error('Surface collapsed.');
  if (kind==='stack' && (world.sleeping('box0') || objects.get('box18')!.position.y < 3.45)) throw new Error('Stack unstable.');
  if (kind==='sweep' && crossings!==360) throw new Error('Missed gates. Crossed '+crossings+'/360.');
  if (kind==='gates512' && crossings!==1792) throw new Error('Missed gates. Crossed '+crossings+'/1792.');
  if (kind==='queries512' && found!==240) throw new Error('Incorrect query result: '+found+'/240.');
  if (kind==='snowcap' && (crossings!==1 || Math.abs(objects.get('Board')!.position.z+32)>1e-6))
    throw new Error('Expected the board to cross one gate and travel 32 m.');
  world.dispose();
  return elapsed;
}

// Two seconds of fixed-step physics, no rendering, player JS or project load.
// Rotate the workloads across rounds to avoid systematically favoring one.
// Freeze nine passes and static bells for the original CPU comparison.
const fixed = {...stunt,physics:{...stunt.physics,tickRate:120,jointIterations:9}};
const wind = {...silk,physics:{...silk.physics,tickRate:120},nodes:silk.nodes.map(node=>{
  if (['jade','rose','moon'].includes(node.id)) return {...node,body:{type:'static',shape:'sphere'}};
  if (node.id==='sunbun') return {...node,softBody:{...node.softBody,twoWay:false,mass:1}};
  return node;
})};
const live = process.argv.includes('--examples');
const cases: [string,unknown][] = [['idle',live ? stunt : fixed],['drop',live ? stunt : fixed],
  ['wind',live ? silk : wind],['rest',stack]];
if (process.argv.includes('--contacts')) cases.push(['stack',loaded],['sweep',lanes]);
if (process.argv.includes('--spatial')) cases.push(
  ['corridor128',district(128,1,4)],['corridor512',district(512,1,4)],
  ['town512',district(512,16,32)],['moving512',district(512,4,1)],
  ['gates512',crossings],['queries512',district(512,16,0)],
);
if (process.argv.includes('--snowcap')) {
  const course=snowcapSprint();
  course.nodes.find(n=>n.id==='Board')!.body!.velocity=[0,0,-16];
  cases.push(['snowcap',course],['lanes512',district(512,16,512)]);
}
const samples = cases.map(()=>[] as number[]);
for (let i=0;i<12;i++) for (let j=0;j<cases.length;j++) {
  const k = (i+j)%cases.length;
  const time = scenario(cases[k][1],cases[k][0]);
  if (i>=3) samples[k].push(time);
}
for (let i=0;i<cases.length;i++) {
  const times = samples[i].sort((a,b)=>a-b);
  const ticks=2*((cases[i][1] as {physics?:{tickRate?:number}}).physics?.tickRate ?? 120);
  process.stdout.write(cases[i][0]+' median '+times[4].toFixed(2)+' ms / '+ticks+' ticks, range '+
    times[0].toFixed(2)+' to '+times[8].toFixed(2)+'\n');
}
