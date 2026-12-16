import {session} from './browser.mjs'
import {dist} from '../tools/studio.mjs'
import {writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const {open,browser}=await session()
const report=[]
try{
 for(const stage of ['cold','warm']){
  const at=Date.now()
  const {page,key,say,wait}=await open('Skybound')
  const selected=Date.now()
  await wait('New Game','#actions')
  const title=Date.now()
  if(stage==='cold'){
   await key.press('n')
   await wait('Skip','#prompt')
   await key.press('e')
  }else{
   assert.match(await say('#actions'),/Continue/)
   await key.press('Enter')
  }
  await wait('Mend','#quest')
  const controls=Date.now()
  report.push({stage,workspace:title-at,selectionToTitle:title-selected,titleToControl:controls-title})
  await page.waitForTimeout(800)
  await key.press('n')
  await page.waitForTimeout(150)
  await key.down('w')
  await page.waitForTimeout(300)
  await key.press('p')
  await wait('paused','#heading')
  await key.up('w')
  await key.press('p')
  await page.waitForTimeout(200)
  const still=await say('#nav')
  await page.waitForTimeout(400)
  assert.equal(await say('#nav'),still)
  await key.press('F3')
  await wait('FPS','#frame-times')
  console.log(await say('#frame-times'))
  await page.close()
 }
 console.log(report)
 writeFileSync(dist+'startup.json',JSON.stringify(report,null,2))
}finally{await browser.close()}
