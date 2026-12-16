// Full-scene transition stress. The disposable export adds a dock shortcut
// to the actual gameplay scripts. Rendering, animation, audio, travel, XDB
// commits and arrival checks are unchanged. No production file is modified.
import { studio, root, dist } from '../tools/studio.mjs'
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { session } from './browser.mjs'
import { initial } from '../src/save.ts'

const count = Number(process.env.TRIPS || 10)
assert.ok(Number.isInteger(count) && count > 0 && count <= 100)
const suffix = process.env.GL2 ? '-gl' : ''
const label = process.env.LABEL || 'soak'
assert.match(label, /^[\w-]+$/)
const file = 'Soak-' + label + suffix
const report = { projects: {}, samples: [] }
const departure = { ...initial(), parts: 7, repaired: true, hasChart: true, checkpoint: 'ship' }
await studio(({ bundleGame, embeddedLevel }) => {
  function load(name) {
    const bytes = readFileSync(root + 'projects/' + name + '.game.json')
    const p = JSON.parse(bytes)
    report.projects[name] = { sha256: createHash('sha256').update(bytes).digest('hex'), nodes: p.nodes.length }
    if (suffix) p.renderer = 'webgl2'
    assert.ok(p.code.includes('  init();') && p.code.includes('if (mode) modal(k);'))
    // Repeat one identical checkpoint at each dock so retained resources
    // can be compared without introducing new quest state each circuit.
    p.code = p.code.replace('  init();', '  if(g.stats.record)init();else{configure();spawn(' +
      JSON.stringify(departure) + ');slot.commit()}').replace('if (mode) modal(k);',
      'if(k==="j" && !mode){transfer({...s,currentLevel:bell?"home":"bellspire",checkpoint:bell?"ship":"ridgeDock"},"travel");return} if (mode) modal(k);')
    return p
  }
  const home = load('Driftwood'), child = load('Bellspire')
  home.levels = [embeddedLevel('bellspire', bundleGame(child))]
  writeFileSync(dist + file + '.softn', bundleGame(home))
})

// Each worker has its own V8 isolate. CDP Runtime.getHeapUsage is in bytes
// and its backingStorageSize includes array buffers. This is not GPU memory.
async function workerHeaps(cdp) {
  const workers = new Map()
  cdp.on('Target.attachedToTarget', ({ sessionId, targetInfo }) => {
    if (targetInfo.type === 'worker') workers.set(sessionId, targetInfo.url.split('/').at(-1))
  })
  cdp.on('Target.detachedFromTarget', ({ sessionId }) => workers.delete(sessionId))
  await cdp.send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: false, flatten: false })
  let seq = 0
  function request(sessionId, method) {
    return new Promise((resolve, reject) => {
      const id = ++seq
      const timer = setTimeout(() => finish(new Error('CDP timeout ' + method)), 10000)
      function finish(error, result) {
        clearTimeout(timer)
        cdp.off('Target.receivedMessageFromTarget', reply)
        if (error) reject(error)
        else resolve(result)
      }
      function reply(event) {
        if (event.sessionId !== sessionId) return
        const data = JSON.parse(event.message)
        if (data.id === id) finish(data.error, data.result)
      }
      cdp.on('Target.receivedMessageFromTarget', reply)
      cdp.send('Target.sendMessageToTarget', { sessionId, message: JSON.stringify({ id, method }) }).catch(finish)
    })
  }
  return async () => {
    const data = {}
    for (const [id, name] of workers) {
      await request(id, 'HeapProfiler.collectGarbage')
      data[name] = await request(id, 'Runtime.getHeapUsage')
    }
    return data
  }
}

const { browser, ctx, open } = await session()
try {
  await ctx.addInitScript(() => {
    const playing = new Set()
    const play = HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play = function (...args) {
      if (this.loop) playing.add(new WeakRef(this))
      return play.apply(this, args)
    }
    window.liveLoops = () => {
      const active = new Set()
      for (const ref of playing) {
        const a = ref.deref()
        if (!a) playing.delete(ref)
        else if (!a.paused && !a.ended && a.currentTime > 0 && a.getAttribute('src')) active.add(a)
      }
      return Array.from(active, a => a.src.length).sort((x, y) => x - y)
    }
  })
  const { page, key, wait } = await open(file)
  const cdp = await ctx.newCDPSession(page)
  await cdp.send('Performance.enable')
  await wait('Take the helm', '#quest')
  const heaps = await workerHeaps(cdp)
  await page.mouse.click(610, 410)
  const expected = {}
  for (let leg = 0; leg <= count * 2; leg++) {
    const bell = Boolean(leg % 2)
    const island = bell ? 'Bellspire' : 'Driftwood'
    const begin = Date.now()
    if (leg) await key.press('j')
    await wait(bell ? 'Ring the three' : 'Take the helm', '#quest')
    const arrival = Date.now()
    await wait('Saved', '#save')
    const saved = Date.now()
    await page.waitForTimeout(900)
    await cdp.send('HeapProfiler.collectGarbage')
    const workers = await heaps()
    const metrics = Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map(({name,value}) => [name,value]))
    const loops = await page.evaluate(() => window.liveLoops())
    const row = { leg, island, travelMs: arrival - begin, savedMs: saved - begin,
      loops, workerCount: page.workers().length, workers, heapBytes: metrics.JSHeapUsedSize,
      listeners: metrics.JSEventListeners, nodes: metrics.Nodes, frames: metrics.Frames }
    report.samples.push(row)
    writeFileSync(dist + label + suffix + '.json', JSON.stringify(report, null, 2) + '\n')
    console.log(leg, island, row.travelMs, loops, Object.values(workers).map(h => h.usedSize))
    assert.equal(row.workerCount, 2)
    assert.equal(Object.keys(workers).length, 2)
    assert.equal(loops.length, 2, 'Expected ambience and score')
    expected[island] ??= loops
    assert.deepEqual(loops, expected[island])
  }
  console.log(count, 'full-art round trips passed')
} finally { await browser.close() }
