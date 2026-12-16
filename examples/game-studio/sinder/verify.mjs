// Run after building @softn/game. Use different browser processes so software
// WebGL cannot accidentally make a headless-only test pass.
import test from 'node:test'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { chromium } from 'playwright'
import { createGameSession } from '@softn/game'
import project from './Sinder.game.json' with {type:'json'}
import replay from './Sinder.replay.json' with {type:'json'}

const sdk=await build({
  entryPoints:[fileURLToPath(new URL('browser.mjs',import.meta.url))],format:'iife',
  globalName:'testEntry',bundle:true,write:false,target:'es2022',
})

async function browserRun(mode) {
  const headless=mode==='headless'
  const browser=await chromium.launch({args:headless ?
    ['--disable-gpu','--disable-webgl','--disable-webgpu'] : ['--enable-unsafe-swiftshader']})
  try {
    const page=await browser.newPage()
    const attempts=[]
    page.on('console',msg=>{if(msg.text().startsWith('Forbidden:'))attempts.push(msg.text())})
    if(headless)await page.evaluate(()=>{
      const forbid=name=>()=>{console.error('Forbidden: '+name);throw Error(name)}
      for(const type of [HTMLCanvasElement,OffscreenCanvas])type.prototype.getContext=forbid('getContext')
      Object.defineProperty(navigator,'gpu',{get:forbid('gpu')})
      window.requestAnimationFrame=forbid('requestAnimationFrame')
      window.ResizeObserver=class {constructor(){forbid('ResizeObserver')()}}
    })
    // Local scope only. No player globals, polyfills or control endpoints.
    const result=await page.evaluate('(()=>{'+sdk.outputFiles[0].text+
      '\nreturn testEntry.check('+JSON.stringify(mode)+')})()')
    assert.deepEqual(attempts,[])
    assert.equal(result.canvases,headless?0:1)
    if(!headless)assert.ok(result.renderer)
    console.log({browser:browser.version(),mode,renderer:result.renderer,
      startupMs:result.startupMs,batchMs:result.batchMs,attempts:attempts.length})
    return result
  } finally {
    await browser.close()
  }
}

function compare(a,b,path,where) {
  if(a && typeof a==='object'){
    assert.deepEqual(Object.keys(a).sort(),Object.keys(b).sort(),where+' '+path)
    for(const key of Object.keys(a))compare(a[key],b[key],path+'.'+key,where)
  }else if(/\.(position\.\d|distance)$/.test(path)){
    assert.ok(Math.abs(a-b)<=.0001,where+' '+path+': '+a+' versus '+b)
  }else assert.equal(a,b,where+' '+path)
}

test('no-GPU browser matches a real rendered manual session on every tick and ten seeded resets',async()=>{
  const headless=await browserRun('headless')
  const rendered=await browserRun('rendered')
  for(const run of [headless,rendered]){
    assert.equal(run.initial.nearby[0].available,false)
    assert.equal(run.state.nearby[0].available,true)
    assert.ok(Math.abs(run.state.player.position[2]+1.975)<=.0001)
    assert.deepEqual(run.done.objectives,['meet_sinder'])
    assert.equal(run.done.events.length,1)
    assert.ok(Math.abs(run.rail[2]+3.9052)<=.0001)
    assert.deepEqual(run.hashes,Array(10).fill(replay.commands[1].hash))
    assert.equal(run.trace.length,780)
  }
  for(const [i,state] of rendered.trace.entries())
    compare(state,headless.trace[i],'state','Run '+state.runId+', tick '+state.tick)
  compare(rendered.done,headless.done,'state','After interaction')
  console.log({comparedTicks:rendered.trace.length,firstDivergence:null,railZ:headless.rail[2]})
})

test('headless Node throughput, including cooperative yields and command hashing',async()=>{
  global.gc?.()
  const baseline=process.memoryUsage().heapUsed
  const before=performance.now()
  const session=createGameSession(project,{},{mode:'headless',clock:'manual',seed:42})
  try {
    await session.ready
    const startupMs=performance.now()-before
    global.gc?.()
    const heapDeltaBytes=process.memoryUsage().heapUsed-baseline
    const begin=performance.now()
    for(let n=0;n<10;n++){
      const {ticksApplied}=await session.advance(600,[n%2?'left':'right'])
      assert.equal(ticksApplied,600)
    }
    const elapsed=performance.now()-begin
    assert.equal(session.game.time,100)
    console.log({node:process.version,startupMs,heapDeltaBytes,gc:!!global.gc,
      ticks:6000,ticksPerSecond:Math.round(6000000/elapsed)})
  } finally {
    session.dispose()
  }
})
