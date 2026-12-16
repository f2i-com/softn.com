import {chromium} from 'playwright'
import {keepShadowRoots,openBundle,textIn} from '../../../../e2e/helpers/container.ts'
import {dist} from '../tools/studio.mjs'
import {readFileSync} from 'node:fs'
export async function session(options={}){
 const browser=await chromium.launch(process.env.AMD_GL==='1'?{
   channel:'chromium',args:['--use-angle=vulkan'],
   env:{...process.env,ANGLE_PREFERRED_DEVICE:'AMD Radeon',VK_LOADER_DRIVERS_SELECT:'*amd*'}
 }:{channel:'chromium',args:['--enable-unsafe-swiftshader','--enable-unsafe-webgpu']})
 const ctx=await browser.newContext({baseURL:process.env.WEB||'http://localhost:5195',viewport:{width:1280,height:720},...options})
 await keepShadowRoots(ctx)
 // Keep long playthroughs independent of unrelated Vite HMR restarts.
 await ctx.routeWebSocket(/.*/,()=>{})
 async function open(name){
   const page=await ctx.newPage()
   page.on('pageerror',e=>console.log('error',e.message))
   page.on('console',m=>{if(m.type()==='error'||/Exception|Error:/.test(m.text()))console.log(m.text().slice(0,450))})
   const say=(id='#message')=>textIn(page,id)
   const wait=async(str,id)=>{
     const start=Date.now()
     while(Date.now()-start<30000){
       const s=await say(id)
       if(s?.includes(str)){console.log(str,Date.now()-start);return}
       await page.waitForTimeout(80)
     }
     await page.screenshot({path:dist+'failure.png'})
     throw Error('Waiting for '+str+', got '+await say(id))
   }
   await openBundle(page,name+'.softn',readFileSync(dist+name+'.softn'))
   return {page,say,wait,key:page.keyboard,shot:async name=>page.screenshot({path:dist+name+'.png'})}
 }
 return {browser,ctx,open}
}
