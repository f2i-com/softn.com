// Quick art review using isolated exports. Production scripts never contain
// the gallery's starting poses. Actual measurements use profile.mjs.
import {session} from './browser.mjs'
import {studio,root,dist} from '../tools/studio.mjs'
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {initial} from '../src/save.ts'
const folder=process.argv[2]||'gallery'
if(!/^[a-z0-9-]+$/i.test(folder))throw Error('Use a folder name')
mkdirSync(dist+folder,{recursive:true})
const wanted=process.argv.slice(3)
const views=['quay','flight','chamber','dawn'].filter(n=>!wanted.length||wanted.includes(n))
await studio(({bundleGame})=>{
 for(const n of views){
  const bell=n==='chamber'||n==='dawn'
  const p=JSON.parse(readFileSync(root+'projects/'+(bell?'Bellspire':'Driftwood')+'.game.json'))
  if(process.env.GL2){p.renderer='webgl2';p.playQuality='performance'}
  if(n!=='quay'){
   delete p.levels
   delete p.backend
   const r={...initial(),parts:7,repaired:true,lessonDone:true,hasChart:true,
     ...(bell?{currentLevel:'bellspire',checkpoint:'chamber',bellStep:n==='dawn'?3:0,beaconLit:n==='dawn'}:{checkpoint:'ship'})}
   const extra=n==='flight'?'board();':n==='dawn'?'cut("light");':''
   p.code=p.code.replace('  init();','  configure();spawn('+JSON.stringify(r)+');'+extra)
  }
  writeFileSync(dist+folder+'/'+n+'.softn',bundleGame(p))
 }
})
const {browser,open}=await session()
try{
 for(const n of views){
  const {page,wait,key,shot}=await open(folder+'/'+n)
  const snap=async (name,t)=>{await page.waitForTimeout(t);await shot(folder+'/'+name)}
  if(n==='quay'){
   await wait('New Game','#actions')
   await snap('title',700)
   await key.press('n')
   await wait('Skip','#prompt')
   await key.press('e')
   await wait('Mend','#quest')
   await snap('play',700)
   await snap('clear',5600)
  }else if(n==='flight'){
   await wait('Hoop','#quest')
   await snap('out',2900)
   await snap('cruise',4150)
  }else if(n==='dawn'){
   await wait('Skip','#prompt')
   await snap('lit',4050)
  }else{
   await wait('Ring the three','#quest')
   await snap('gate',600)
   await key.down('w');await page.waitForTimeout(520);await key.up('w')
   await snap('bells',310)
  }
  await page.close()
 }
}finally{await browser.close()}
