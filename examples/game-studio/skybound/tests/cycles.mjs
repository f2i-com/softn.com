import './rooms.mjs'
import {session} from './browser.mjs'
import {dist} from '../tools/studio.mjs'
import {writeFileSync} from 'node:fs'
import {strict as assert} from 'node:assert'

// End each cycle on the same idle scene. Sample the document's renderer heap
// after collection, separate from the worker heaps, GPU resources and XDB.
const {browser,ctx,open}=await session()
const results=[]
const count=process.argv.includes('--long')?30:10
try {
  const {page,key,wait}=await open('Rooms')
  const cdp=await ctx.newCDPSession(page)
  await cdp.send('Performance.enable')
  await wait('Steer')
  for(let round=1;round<=count;round++){
    await key.down('d')
    await wait('Cross')
    await key.up('d')
    const start=Date.now()
    await key.press('e')
    await wait('Saved 8')
    const landing=Date.now()
    await page.waitForTimeout(300)
    const returning=Date.now()
    await key.press('e')
    await wait('Home 7')
    const end=Date.now()
    await page.waitForTimeout(750)
    await cdp.send('HeapProfiler.collectGarbage')
    const metrics=Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(({name,value})=>[name,value]))
    const row={
      round,outMs:landing-start,homeMs:end-returning,workers:page.workers().length,
      documents:metrics.Documents,listeners:metrics.JSEventListeners,heapBytes:metrics.JSHeapUsedSize,
      nodes:metrics.Nodes,frames:metrics.Frames
    }
    console.log(row)
    results.push(row)
    writeFileSync(dist+(count===10?'cycles':'cycles-long')+'.json',JSON.stringify(results,null,2)+'\n')
  }
  await page.close()
  assert.equal(results.length,count)
  assert.equal(results[count-1].workers,results[0].workers,'Worker count changed')
}finally{
  await browser.close()
}
