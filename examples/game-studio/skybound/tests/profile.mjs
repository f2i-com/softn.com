// Measure the same Studio script with test-only initial conditions. Never
// patch the release. Controls, animation, rendering and audio still run.
import {studio,root,dist} from '../tools/studio.mjs'
import {readFileSync,writeFileSync} from 'node:fs'
import {session} from './browser.mjs'
import {initial} from '../src/save.ts'
const duration=Number(process.env.WINDOW||60000),runs=Number(process.env.RUNS||3)
if(!Number.isFinite(duration)||duration<=0||!Number.isSafeInteger(runs)||runs<=0)throw Error('Use a positive WINDOW and a positive integer RUNS')
const integrated=process.env.AMD_GL==='1'
const webgl=integrated||!!process.env.GL2
// The factory is copied into each test bundle. Its state belongs to that
// scene and never aliases the browser's window.frames.
function createMeter(windowMs,rounds){
 const samples=[],intervals=[]
 let elapsed=-5000
 return function measure(frame){
  if(samples.length>=rounds)return
  elapsed+=frame.interval
  if(elapsed<=0)return
  intervals.push(frame.interval)
  if(elapsed<windowMs)return
  intervals.sort((a,b)=>a-b)
  samples.push({renderer:frame.renderer,scale:frame.scale,quality:frame.quality,frames:intervals.length,
    median:intervals[Math.floor(intervals.length/2)],p95:intervals[Math.ceil(intervals.length*.95)-1],
    peak:intervals[intervals.length-1],over100:intervals.filter(t=>t>100).length,batches:frame.batches,instances:frame.instances})
  intervals.length=0
  elapsed=0
  document.getElementById('score').textContent=JSON.stringify(samples)
  if(samples.length===rounds)document.getElementById('message').textContent='Measured'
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
  p.code+='\nconst measureFrame=('+createMeter.toString()+')('+duration+','+runs+');\nexport function frameTiming(frame){measureFrame(frame)}'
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
