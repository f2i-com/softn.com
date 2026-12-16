// Run tools/agent.mjs first, then set WEB to the local SoftN Web dev server.
// This drives only the trusted player's accessible controls. The local test
// archive is supplied to that browser context without publishing or installing it.
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {setTimeout as wait} from 'node:timers/promises'
import {AGENT_LIMITS} from '@softn/bundle-format/agent'
import {strFromU8,unzipSync} from 'fflate'
import {chromium} from 'playwright'

const baseURL=process.env.WEB || 'http://127.0.0.1:1420'
const verifyJournal=process.argv.includes('--journal')
const archive=process.argv.slice(2).find(arg=>arg!=='--journal')
const bundle=await readFile(archive||new URL('../../../../.cache/agent-check/Skybound.softn',import.meta.url))
const digest=createHash('sha256').update(bundle).digest('hex')
const campaign=unzipSync(bundle)
const manifest=JSON.parse(strFromU8(campaign['manifest.json']))
assert.equal(manifest.agent.mode,'headless')
assert.equal(manifest.agent.backend,'temporary')
assert.equal(manifest.backend.runtime,'typescript')
assert.ok(campaign[manifest.backend.entry]?.length)
assert.equal(manifest.databases[0].persist,true)
assert.ok(campaign[manifest.databases[0].seedSql]?.length)
const child=unzipSync(campaign['levels/bellspire.softn'])
const childManifest=JSON.parse(strFromU8(child['manifest.json']))
assert.equal(childManifest.agent.mode,'headless')
assert.equal(childManifest.backend,undefined)
for(const level of [campaign,child]){
  const scene=JSON.parse(strFromU8(level['scene.json']))
  assert.ok(scene.sounds.meow && scene.sounds.repair && scene.sounds.tower)
  assert.match(strFromU8(level['game.js']),/\bcreateHooks\b/)
}
const browser=await chromium.launch({channel:'chromium',args:verifyJournal
  ? ['--enable-unsafe-swiftshader']
  : ['--disable-gpu','--disable-webgl','--disable-features=WebGPU']})
try {
  const context=await browser.newContext({baseURL,viewport:{width:1280,height:900}})
  const page=await context.newPage()
  const errors=[]
  page.on('pageerror',e=>errors.push(e.message))
  page.on('request',request=>{
    if(new URL(request.url()).pathname==='/api/save')errors.push('Unexpected external save request')
  })
  await context.routeWebSocket(/.*/,()=>{})
  await context.route(url=>url.pathname==='/demos/Skybound.softn',route=>route.fulfill({
    contentType:'application/octet-stream',body:bundle,
  }))
  await page.addInitScript(()=>{
    const calls=[]
    for(const canvas of [HTMLCanvasElement,globalThis.OffscreenCanvas]){
      if(!canvas)continue
      const create=canvas.prototype.getContext
      canvas.prototype.getContext=function(kind,...args){
        if(/webgl|webgpu/i.test(kind)){calls.push(kind);return null}
        return create.call(this,kind,...args)
      }
    }
    if(navigator.gpu)navigator.gpu.requestAdapter=async()=>{calls.push('adapter');return null}
    globalThis.gpuAttempts=calls
  })
  await page.goto('/?agent=1&open=/demos/Skybound.softn')
  const panel=page.getByRole('region',{name:'Agent access'})
  const button=name=>panel.getByRole('button',{name,exact:true})
  const receipt=panel.getByLabel('Agent result')
  for(const scope of ['act','simulate','reset'])await panel.locator('input[name='+scope+']').check()
  assert.equal(await button('Observe').count(),0)
  const start=performance.now()
  await button('Start isolated simulation').click()
  await button('Observe').waitFor({timeout:35000})
  const startupMs=performance.now()-start
  const operations=[]
  const completed=[]
  const invoke=async(name,revision)=>{
    // This route issues eleven commands. A production guest can finish the
    // first ten in under a second. Pace the client before sending another.
    if(completed.length>=AGENT_LIMITS.requestsPerSecond){
      const delay=completed.shift()+1001-performance.now()
      if(delay>0)await wait(Math.ceil(delay))
    }
    const began=performance.now()
    await button(name).click()
    const result=await page.waitForFunction(expected=>{
      const text=document.querySelector('pre[aria-label="Agent result"]')?.textContent
      if(!text)return
      const value=JSON.parse(text)
      if(!value.ok || value.revision===expected && value.state)return value
    },revision,{timeout:35000})
    const data=await result.jsonValue()
    completed.push(performance.now())
    operations.push({name,ms:Math.round(performance.now()-began)})
    assert.equal(data.ok,true,data.code)
    assert.equal(data.revision,revision)
    return data
  }
  const interact=async(target,revision)=>{
    const current=JSON.parse(await receipt.textContent())
    assert.ok(current.state.nearby.some(item=>item.id===target && item.available),target+' must be eligible')
    await panel.getByLabel('target',{exact:true}).fill(target)
    return invoke('Interact with a nearby target',revision)
  }
  const move=async(direction,ticks,revision)=>{
    await panel.getByLabel('Ticks',{exact:true}).fill(String(ticks))
    const key=panel.getByLabel(direction,{exact:true})
    await key.check()
    const moved=await invoke('Advance',revision)
    await key.uncheck()
    assert.equal(moved.ticksApplied,ticks)
    return moved
  }

  const initial=await invoke('Observe',0)
  assert.equal(initial.tick,0)
  assert.equal(initial.state.publicState.activity,'intro')
  const walk=await interact('skip',1)
  assert.equal(walk.state.publicState.activity,'walk')
  const guide=await interact('sinder',2)
  assert.equal(guide.state.publicState.hints,1)
  assert.ok(guide.state.publicState.direction)
  await move('right',54,3)
  const arrival=await move('forward',100,4)
  assert.equal(arrival.tick,154)
  const position=arrival.state.player.position
  for(const [i,axis] of [4.05,2,6.50].entries())assert.ok(Math.abs(position[i]-axis)<0.0001)
  const talk=await interact('mara',5)
  assert.equal(talk.state.publicState.activity,'dialogue')
  const resumed=await interact('continue',6)
  assert.equal(resumed.state.publicState.activity,'walk')
  await move('right',103,7)
  await move('forward',40,8)
  const collected=await interact('repair_coil_a',9)
  assert.deepEqual(collected.state.publicState.parts,['repair_coil_a'])
  await panel.getByLabel('Seed',{exact:true}).fill('42')
  const reset=await invoke('Reset',10)
  assert.equal(reset.tick,0)
  assert.deepEqual(reset.state.player,initial.state.player)
  assert.deepEqual(reset.state.publicState,initial.state.publicState)
  await button('Stop').click()
  await button('Start isolated simulation').waitFor()
  assert.equal(await receipt.count(),0)
  assert.deepEqual(await page.evaluate(()=>globalThis.gpuAttempts),[])
  assert.deepEqual(errors,[])
  console.log(JSON.stringify({browser:browser.version(),digest,startupMs:Math.round(startupMs),
    operations,activity:talk.state.publicState.activity,position,tick:arrival.tick,
    parts:collected.state.publicState.parts,collectionTick:collected.tick,gpuAttempts:0}))
  await page.close()
  if(verifyJournal){
    // Observe the game's own UI in a separate rendered page, sharing this
    // browser's storage with the simulation above. No test hooks in the app.
    const {keepShadowRoots,textIn}=await import('../../../../e2e/helpers/container.ts')
    for(const resume of [false,true]){
      const play=await context.newPage()
      await keepShadowRoots(play)
      play.on('pageerror',e=>errors.push(e.message))
      const wait=async(selector,label)=>{
        const until=Date.now()+60000
        do{
          const text=await textIn(play,selector)
          if(text?.includes(label))return text
          await play.waitForTimeout(80)
        }while(Date.now()<until)
        throw Error('Expected '+label+' in '+selector+', got '+await textIn(play,selector)+' '+errors.join(', '))
      }
      await play.goto('/?open=/demos/Skybound.softn')
      const actions=await wait('#actions','New Game')
      assert.equal(actions.includes('Continue'),resume,'Only the rendered game should create a journal')
      await play.keyboard.press(resume?'Enter':'n')
      if(!resume){
        await wait('#prompt','Skip')
        await play.keyboard.press('e')
        await wait('#save','Saved')
      }
      await wait('#quest','0 / 3')
      assert.doesNotMatch(await textIn(play,'#save'),/Session only|interrupted/)
      await play.close()
    }
    assert.deepEqual(errors,[])
    console.log('Isolated simulation left the journal empty. Rendered New Game saved and Continue restored the checkpoint.')
  }
}finally{
  await browser.close()
}
