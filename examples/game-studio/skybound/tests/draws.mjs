// Native worker graphics API counters. Use disposable exports only. Keep the
// original gameplay hooks intact apart from spawn and a repeating flight.
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { dist, root, studio } from '../tools/studio.mjs'
import { initial } from '../src/save.ts'
import { session } from './browser.mjs'

const duration = Number(process.env.DRAW_MS || 10000)
const label = process.env.LABEL || 'draws'
assert.match(label, /^[\w-]+$/)
assert.ok(duration >= 1000 && duration <= 60000)
const output = { duration, scenes: {}, projects: {} }
const existing = process.argv.includes('--profiles')
const subjects = [['quay', 'Mend'], ['flight', 'Hoop'], ['chamber', 'Return']]
const digest = bytes => createHash('sha256').update(bytes).digest('hex')
const folder = existing ? '' : label + '/'

if (!existing) {
  mkdirSync(dist + folder, { recursive: true })
  await studio(({ bundleGame }) => {
    for (const [place] of subjects) {
      const tower = place === 'chamber'
      const name = tower ? 'Bellspire' : 'Driftwood'
      const bytes = readFileSync(root + 'projects/' + name + '.game.json')
      output.projects[name] = digest(bytes)
      const scene = JSON.parse(bytes)
      delete scene.levels
      delete scene.backend
      const state = initial()
      if (place !== 'quay') Object.assign(state, { parts: 7, repaired: true, hasChart: true, lessonDone: true, checkpoint: 'ship' })
      if (tower) Object.assign(state, { currentLevel: 'bellspire', checkpoint: 'chamber', beaconLit: true, bellStep: 3 })
      const start = 'configure();spawn(' + JSON.stringify(state) + ');' + (place === 'flight' ? 'board();' : '')
      const lastGate = 'if (f.next === f.gates.length) {'
      assert.ok(scene.code.includes('  init();') && scene.code.includes(lastGate))
      scene.code = scene.code.replace('  init();', start).replace(lastGate, lastGate + ' f.next=0;reset(f);return;')
      const base = dist + folder + 'Profile-' + place
      writeFileSync(base + '.softn', bundleGame(scene))
      writeFileSync(base + '-gl.softn', bundleGame({ ...scene, renderer: 'webgl2', playQuality: 'performance' }))
    }
  })
}

function distribution(samples) {
  const a = samples.slice().sort((a, b) => a - b)
  const at = q => Number(a[Math.ceil(a.length * q) - 1].toFixed(3))
  return { min: +a[0].toFixed(3), median: at(.5), p95: at(.95), peak: at(1) }
}

function observeBridge() {
  const original = Worker.prototype.postMessage
  const pending = new WeakMap()
  const times = window.bridgeTimings = []
  let last
  Worker.prototype.postMessage = function (msg, ...args) {
    if (msg?.type === 'raf') {
      if (!pending.has(this)) {
        this.addEventListener('message', event => {
          if (!event.data?.rafReply) return
          const frame = pending.get(this)
          if (frame) times.push({ dt: frame.dt, reply: performance.now() - frame.sent })
        }, { capture: true })
      }
      pending.set(this, { sent: performance.now(), dt: msg.timestamp - last })
      last = msg.timestamp
    }
    return original.call(this, msg, ...args)
  }
}

function countDraws() {
  const rows = self.drawSamples = []
  const empty = () => ({ gl: 0, gpu: 0, indirect: 0, bundles: 0 })
  let frame = empty()
  for (const [type, methods] of [
    ['WebGL2RenderingContext', ['drawArrays', 'drawArraysInstanced', 'drawElements', 'drawElementsInstanced', 'drawRangeElements']],
    ['GPURenderPassEncoder', ['draw', 'drawIndexed', 'drawIndirect', 'drawIndexedIndirect', 'executeBundles']],
  ]) {
    const prototype = self[type]?.prototype
    if (!prototype) continue
    for (const method of methods) {
      const original = prototype[method]
      if (typeof original !== 'function') continue
      prototype[method] = function (...args) {
        if (method === 'executeBundles') frame.bundles++
        else frame[type === 'WebGL2RenderingContext' ? 'gl' : 'gpu']++
        if (method.endsWith('Indirect')) frame.indirect++
        return original.apply(this, args)
      }
    }
  }
  const send = self.postMessage
  self.postMessage = function (msg, ...args) {
    if (msg?.rafReply) {
      rows.push(frame)
      frame = empty()
    }
    return send.call(this, msg, ...args)
  }
}

for (const webgl of [false, true]) {
  const viewport = webgl ? { width: 1280, height: 768 } : { width: 1920, height: 1128 }
  const { browser, open, ctx } = await session({ viewport })
  try {
    if (!webgl) {
      const blank = await ctx.newPage()
      const intervals = await blank.evaluate(async () => {
        const values = []
        let last = await new Promise(requestAnimationFrame)
        for (let i = 0; i < 180; i++) {
          const now = await new Promise(requestAnimationFrame)
          if (i >= 20) values.push(now - last)
          last = now
        }
        return values
      })
      output.blankMs = distribution(intervals)
      output.chromium = browser.version()
      console.log('Blank tab RAF ms', output.blankMs)
      await blank.close()
    }
    for (const [place, quest] of subjects) {
      const id = 'Profile-' + place + (webgl ? '-gl' : '')
      const sha256 = digest(readFileSync(dist + folder + id + '.softn'))
      const { page, wait } = await open(folder + id)
      await wait(quest, '#quest')
      await page.waitForTimeout(5000)
      const worker = page.workers().find(w => w.url().endsWith('/container-worker.js'))
      assert.ok(worker, 'Missing graphics worker')
      await page.evaluate(observeBridge)
      await worker.evaluate(countDraws)
      await page.waitForTimeout(duration)
      const frames = await worker.evaluate(() => self.drawSamples.slice(2))
      const bridge = await page.evaluate(() => window.bridgeTimings.slice(2))
      await page.close()
      assert.ok(frames.length > 0 && bridge.length > 0)
      assert.ok(Math.abs(frames.length - bridge.length) < 6)
      assert.ok(frames.every(f => !f.bundles), 'Bundle playback requires separate draw accounting')
      const api = webgl ? 'gl' : 'gpu'
      const result = {
        sha256, viewport, frames: frames.length,
        calls: distribution(frames.map(f => f[api])), indirect: distribution(frames.map(f => f.indirect)),
        intervalMs: distribution(bridge.map(f => f.dt)), dispatchToReplyMs: distribution(bridge.map(f => f.reply)),
      }
      assert.ok(result.calls.median > 0, 'Unexpected renderer or missing API calls')
      output.scenes[id] = result
      console.log(id, result)
      writeFileSync(dist + label + '.json', JSON.stringify(output, null, 2) + '\n')
    }
  } finally { await browser.close() }
}
