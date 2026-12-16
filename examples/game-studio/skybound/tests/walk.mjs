import {session} from './browser.mjs'
import {dist} from '../tools/studio.mjs'
const {open,browser}=await session(process.env.RECORD?{recordVideo:{dir:dist+'video',size:{width:1280,height:720}}}:{})
const name=process.argv[2]||'Skybound'
const manual=process.argv.includes('--manual')
const opened=Date.now()
const a=await open(name)
const {key,page,say,wait}=a
const delay=t=>page.waitForTimeout(t)
const tap=async k=>{await key.press(k);await delay(145)}
const shot=async n=>{
 await delay(200)
 if(process.env.RECORD)console.log('Shot',n,(Date.now()-opened)/1000)
 await a.shot((manual?'Manual-':'')+name+'-'+n)
}
const coord=async()=>String(await say('#nav')).split('/').map(Number)
async function go(x,z){
 let prev='',stall=0
 for(let i=0;i<450;i++){
  const [px,pz]=await coord()
  const d=Math.hypot(x-px,z-pz)
  if(!Number.isFinite(d))throw Error('No coordinates')
  if(d<.61)return
  const dx=x-px,dz=z-pz
  const next=(Math.abs(dx)>.41?(dx>0?'d':'a'):'')+(Math.abs(dz)>.41?(dz>0?'s':'w'):'')+(d>2?'!':'')
  if(next!==prev){
    for(const k of prev)if(!next.includes(k))await key.up(k==='!'?'Shift':k)
    for(const k of next)if(!prev.includes(k))await key.down(k==='!'?'Shift':k)
    prev=next
  }
  await delay(30)
  const [cx,cz]=await coord()
  stall=cx===px&&cz===pz?stall+1:0
  if(stall>30)throw Error('Stuck at '+[cx,cz]+' aiming for '+[x,z])
 }
 throw Error('Missed '+[x,z])
}
async function move(x,z){
 try{await go(x,z)}finally{for(const k of ['w','a','s','d','Shift'])await key.up(k)}
 await delay(100)
}
async function use(verb,screen){
 await wait(verb,'#prompt')
 if(screen)await shot(screen)
 await tap('e')
}
// Steer by the visible (N) coordinates and gate markers only. Sample the
// change in position to estimate yaw. No script or telemetry injection.
async function steer(returning){
 const route=returning?[[-15,93],[6,188]]:[[12,-80],[-12,-185],[18,-300]]
 const dir=returning?1:-1,at=Date.now()
 let held=new Set(),[x,z]=await coord(),step=-1
 try{
   for(;;){
     await delay(110)
     const hud=await say('#quest')
     if(!hud?.includes('Hoop'))break
     const [nx,nz]=await coord()
     const current=Number(hud.match(/Hoop\s+(\d+)/)?.[1])-1
     const [gx,gz]=route[current]
     if(step!==current){step=current;console.log('Manual',hud,x,z)}
     if(!Number.isFinite(nx+nz)||Date.now()-at>43000)throw Error('Lost ship '+hud)
     const actual=Math.atan2(-dir*(nx-x),Math.max(.1,dir*(nz-z)))
     const aim=Math.atan2(-dir*(gx-nx),Math.max(5,dir*(gz-nz)))
     const cue=await say('#cue')||''
     const next=new Set(['w'])
     if(Math.abs(aim-actual)>.077)next.add(aim>actual?'d':'a')
     if(Date.now()-at<2200||cue.endsWith('Rise'))next.add('Space')
     else if(cue.endsWith('Dive'))next.add('Shift')
     for(const k of held)if(!next.has(k))await key.up(k)
     for(const k of next)if(!held.has(k))await key.down(k)
     held=next;x=nx;z=nz
   }
 }finally{for(const k of held)await key.up(k)}
 if(step!==route.length-1)throw Error('Unfinished leg')
}
async function navigation(){
 // The arrival HUD can appear while the player is still changing workers.
 // Wait for visible confirmation of N instead of assuming a key was sampled.
 for(let attempt=0;attempt<3;attempt++){
   if((await say('#nav'))?.includes('/'))return
   await key.press('n',{delay:90})
   for(let i=0;i<12;i++){
     await delay(75)
     if((await say('#nav'))?.includes('/'))return
   }
 }
 throw Error('The navigation readout did not open')
}
async function leg(returning){
 await wait('Hoop','#quest')
 await delay(450)
 if(manual){
   await steer(returning)
   await wait(returning?'Ring the harbour':'Ring the three','#quest')
   await delay(650)
   await navigation()
   return
 }
 await key.down('w')
 try{
  await delay(2300)
  await shot(returning?'clear':'flight')
  const dock=returning?'Ring the harbour':'Ring the three'
  const at=Date.now()
  while((await say('#quest'))?.includes('Hoop')&&Date.now()-at<30000)await delay(30)
  await wait(dock,'#quest')
 }finally{await key.up('w')}
 await delay(300)
 await shot(returning?'return':'bellspire')
 await navigation()
}
try{
 await wait('New Game','#actions')
 console.log('Workspace to title', Date.now()-opened)
 await delay(1600)
 await shot('title')
 if(manual){
   await tap('o')
   await tap('7')
   await wait('Off','#option6')
   await tap('p')
 }
 await tap('n')
 await wait('Skip','#prompt')
 await shot('intro')
 await delay(1540)
 await shot('paw')
 await delay(2850)
 await shot('village-wide')
 await wait('Mend','#quest')
 await shot('quay')
 await navigation()
 await move(4,6)
 await use('Mara')
 await shot('mara')
 await tap('e')
 await move(12,4)
 await use('Quay coil','trolley')
 await move(19,3)
 await shot("ramp")
 await move(25,-3)
 await shot('village')
 await move(35,-10)
 await move(35,-19.4)
 await use('Mill coil','mill')
 await move(36,-7)
 await move(27,-2)
 await move(19,3)
 await move(5,7)
 await move(-7,7)
 await move(-14,5)
 await move(-16,1)
 await use('Tavi')
 await tap('e')
 await move(-19,-7)
 await use('Practice','lesson')
 await move(-22,-9)
 await use('Sail patch','patch')
 await move(-19,1)
 await move(-10,5.5)
 await move(1.5,5.3)
 await use('Repair','repair')
 await shot('sail')
 await delay(2300)
 await move(-3,5)
 await move(-4.7,3)
 await use('Oren')
 await tap('e')
 await move(-2.2,4.25)
 await use('Board')
 await leg(false)
 await move(0,-5)
 await move(-4.8,-9)
 await use('Arch','dungeon')
 await move(-3.1,-12.8)
 if(name==='creator/Skybound'){
   // Stand inside the old 2.2 m interaction circle, outside the moved one.
   await move(-1.1,-14)
   const [x,z]=await coord()
   const old=Math.hypot(x,z+15),moved=Math.hypot(x-2,z+15)
   if(old>=2.2||moved<=2.2||(await say('#prompt'))?.includes('Feather'))throw Error('Old bell still in reach')
   await delay(3900)
   await tap('q')
   await delay(4100)
   await wait('Feather','#cue')
   const cue=await say('#cue')
   // Coordinates are rounded to decimetres and the cue to whole metres.
   const metres=Number(cue.match(/(\d+)\s*m\b/)?.[1])
   if(!Number.isFinite(metres)||Math.abs(metres-moved)>.58)throw Error('Wrong Sinder distance '+cue)
   console.log('Moved hint from',x,z,cue)
   await shot('sinder-target')
   await move(2.74,-14)
   const [nx,nz]=await coord()
   if(Math.hypot(nx,nz+15)<=2.2)throw Error('Too close to old bell')
 }else await move(0,-14)
 await use('Feather','feather')
 await move(3.9,-12.1)
 await move(4.7,-11.25)
 await use('Sun','sun')
 const lane=name==='creator/Skybound'?-1.2:1.2
 await move(3,-12.8)
 await move(lane,-15.7)
 await move(lane,-19)
 await move(0,-25)
 await use('lens','lens')
 await delay(5000)
 await shot('restored')
 await delay(1500)
 await move(lane,-19)
 await move(lane,-13.6)
 await move(0,-13.6)
 await move(-3,-11)
 await move(-1.3,-7)
 await move(0,-4)
 await move(0,14)
 await move(-2,19.65)
 await use('Board')
 await leg(true)
 await move(-6,10)
 await use('Harbour','homecoming')
 await wait('A wind','#heading')
 await shot('ending')
 await tap('e')
 await wait('route is open','#quest')
 await tap('n')
 await delay(500)
 console.log('Completed')
}finally{
 console.log(await say('#sky'))
 await shot('last')
 await page.close()
 if(page.video())await page.video().saveAs(dist+(manual?'Manual':'Skybound')+'-playthrough.webm')
 await browser.close()
}
