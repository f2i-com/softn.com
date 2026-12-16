import assert from 'node:assert/strict'
import {session} from './browser.mjs'

const {browser,open}=await session()
try{
 const {page,say,key,wait,shot}=await open('Skybound')
 const errors=[]
 page.on('console',m=>{if(/draw failed|WebGPU.*(lost|failed)|uncaught/i.test(m.text()))errors.push(m.text())})
 const tap=async k=>{await key.press(k);await page.waitForTimeout(220)}
 await wait('New Game','#actions')
 await tap('n')
 await wait('Skip','#prompt')
 await tap('e')
 await wait('Mend','#quest')
 await page.waitForTimeout(700)
 await tap('F3')
 await wait('FPS','#frame-times')
 const gpu=(await say('#frame-times')).includes('WebGPU')
 if(process.env.REQUIRE_WEBGPU)assert.ok(gpu)
 for(const low of [true,false,true,false]){
   await tap('p')
   await wait('paused','#heading')
   await tap('o')
   await wait('Low detail','#actions')
   await tap('8')
   await wait(low?'On':'Off','#option7')
   await tap('p')
   await tap('p')
   await wait('Mend','#quest')
   await page.waitForTimeout(1300)
   const stats=await say('#frame-times')
   console.log('Low detail',low,stats.split('\n').slice(0,2))
   assert.ok(stats.includes(gpu?'WebGPU':'WebGL'))
   assert.ok(stats.includes(low?'performance':'full'))
   assert.deepEqual(errors,[])
   await shot('quality-'+(low?'low':'high'))
 }
 console.log('Four quality changes preserved the renderer')
}finally{await browser.close()}
