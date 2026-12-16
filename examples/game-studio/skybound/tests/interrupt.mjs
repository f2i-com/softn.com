// Destructive startup failure in a disposable child only. A normal new
// session never sees these checkpoints or the unavailable destination.
import {studio,root,dist} from '../tools/studio.mjs'
import {readFileSync,writeFileSync} from 'node:fs'
import {session} from './browser.mjs'
import {initial} from '../src/save.ts'
import assert from 'node:assert/strict'
const {open,browser}=await session()
try{
 const home=JSON.parse(readFileSync(root+'projects/Driftwood.game.json'))
 const child=JSON.parse(readFileSync(root+'projects/Bellspire.game.json'))
 const record={...initial(),parts:7,repaired:true,hasChart:true,currentLevel:'bellspire',checkpoint:'chamber',bellStep:2}
 await studio(({bundleGame,embeddedLevel})=>{
   child.code="export function start(){throw Error('Simulated startup failure')}"
   home.levels=[embeddedLevel('bellspire',bundleGame(child))]
   home.code=home.code.replace('  init();','  if(g.stats.record)init();else resume('+JSON.stringify(record)+');')
   writeFileSync(dist+'Interrupted.softn',bundleGame(home))
 })
 const {page,wait,say,key,shot}=await open('Interrupted')
 await wait('Lost in the mist','#heading')
 const failures=[]
 page.on('console',msg=>{if(/draw failed|WebGPU.*(lost|failed)|uncaught/i.test(msg.text()))failures.push(msg.text())})
 await shot('interrupted')
 await key.press('u')
 await wait('Take the helm','#quest')
 await wait('Saved','#save')
 await key.press('c')
 await wait('Courier','#heading')
 assert.match(await say('#story'),/Repaired/)
 await key.press('c')
 await page.waitForTimeout(220)
 await key.press('r')
 await wait('Take the helm','#quest')
 await shot('safe-return')
 await key.press('F3')
 await wait('FPS','#frame-times')
 const stats=await say('#frame-times')
 console.log('Restored renderer',stats.slice(0,95))
 assert.deepEqual(failures,[])
 if(process.env.REQUIRE_WEBGPU)assert.match(stats,/webgpu/i)
 console.log('Child startup failure, safe dock and R passed')
}finally{await browser.close()}
