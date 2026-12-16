// Measure the same Studio script with test-only initial conditions. Never
// patch the release. Controls, animation, rendering and audio still run.
import {studio,root,dist} from '../tools/studio.mjs'
import {readFileSync,writeFileSync} from 'node:fs'
import {session} from './browser.mjs'
import {initial} from '../src/save.ts'
const duration=Number(process.env.WINDOW||60000),runs=Number(process.env.RUNS||3)
const integrated=process.env.AMD_GL==='1'
const webgl=integrated||!!process.env.GL2
function meter(frame){
 if(samples.length>=ROUNDS)return
 elapsed+=frame.interval
 if(elapsed<=0)return
 frames.push(frame.interval)
 if(elapsed>=LENGTH){
  frames.sort((a,b)=>a-b)
  samples.push({renderer:frame.renderer,scale:frame.scale,quality:frame.quality,frames:frames.length,
    median:frames[Math.floor(frames.length/2)],p95:frames[Math.ceil(frames.length*.95)-1],
    peak:frames[frames.length-1],over100:frames.filter(t=>t>100).length,batches:frame.batches,instances:frame.instances})
  frames=[];elapsed=0
  document.getElementById('score').textContent=JSON.stringify(samples)
  if(samples.length===ROUNDS)document.getElementById('message').textContent='Measured'
 }
}
const names=['quay','flight','chamber'].filter(n=>!process.env.SCENE||n===process.env.SCENE)
if(!names.length)throw Error('Use SCENE=quay, flight or chamber')
const file=n=>'Profile-'+n+(integrated?'-amd':webgl?'-gl':'')
await studio(({bundleGame})=>{
 for(const n of names){
  const bell=n==='chamber'
  const p=JSON.parse(readFileSync(root+'projects/'+(bell?'Bellspire':'Driftwood')+'.game.json'))
  if(webgl){p.renderer='webgl2';p.playQuality='performance'}
  delete p.levels
  delete p.backend
  const record=n==='quay'?initial():{...initial(),parts:7,repaired:true,lessonDone:true,hasChart:true,
    ...(bell?{currentLevel:'bellspire',checkpoint:'chamber',bellStep:3,beaconLit:true}:{checkpoint:'ship'})}
  const setup='configure();spawn('+JSON.stringify(record)+');'+(n==='flight'?'board();':'')
  if(!p.code.includes('  init();'))throw Error('Checkpoint insertion point missing')
  p.code=p.code.replace('  init();',setup).replace('if (f.next === f.gates.length) {','if (f.next === f.gates.length) { f.next=0;reset(f);return;')
  p.code+='\nlet frames=[],samples=[],elapsed=-5000,LENGTH='+duration+',ROUNDS='+runs+';export '+meter.toString().replace('function meter','function frameTiming')
  writeFileSync(dist+file(n)+'.softn',bundleGame(p))
 }
})
const {open,browser}=await session({viewport:webgl?{width:1280,height:768}:{width:1920,height:1128}})
const report={}
try{
 for(const n of names){
   const t=Date.now(),a=await open(file(n))
   await a.wait(n==='quay'?'Mend':n==='flight'?'Hoop':'Return','#quest')
   const startup=Date.now()-t
   await a.page.waitForTimeout(2600)
   await a.shot(file(n))
   await a.page.waitForFunction(()=>window.__softnRoots.some(r=>r.querySelector('#message')?.textContent==='Measured'),null,{timeout:duration*runs+35000})
   const adapter=webgl?await a.page.evaluate(()=>{
     const gl=document.createElement('canvas').getContext('webgl2')
     const ext=gl?.getExtension('WEBGL_debug_renderer_info')
     return ext?gl.getParameter(ext.UNMASKED_RENDERER_WEBGL):'unknown'
   }):undefined
   if(integrated&&!adapter.includes('AMD Radeon(TM) Graphics'))throw Error('Unexpected device '+adapter)
   report[n]={adapter,startup,metrics:JSON.parse(await a.say('#score'))}
   console.log(n,report[n])
   await a.page.close()
   writeFileSync(dist+(integrated?'amd':webgl?'gl':'gpu')+(process.env.SCENE?'-'+names[0]:'')+'.json',JSON.stringify(report,null,2))
 }
}finally{await browser.close()}
