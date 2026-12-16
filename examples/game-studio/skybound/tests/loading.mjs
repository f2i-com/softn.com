// Run the ordinary keyboard walk against an exact, disposable copy. Observe
// the host's frame dispatch and the first loading card at each final hoop.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { dist } from '../tools/studio.mjs'

const label = process.env.LABEL || 'loading'
assert.match(label, /^[\w-]+$/)
const folder = dist + label + '/'
mkdirSync(folder, { recursive: true })
const source = readFileSync(dist + 'Skybound.softn')
writeFileSync(folder + 'Skybound.softn', source)
const results = { sha256: createHash('sha256').update(source).digest('hex'), flights: [] }

async function arm(page, returning) {
  const name = returning ? 'home' : 'bellspire'
  const session = await page.context().newCDPSession(page)
  const signal = 'loading_' + name
  await page.exposeFunction(signal, async mark => {
    // Capture the composited surface, not a reconstructed DOM. The response
    // time includes the Playwright call and PNG readback, so it is an upper
    // bound provided the matching card is visible in the captured image.
    const shot = await session.send('Page.captureScreenshot', { format: 'png', fromSurface: true })
    const end = await page.evaluate(() => performance.now())
    writeFileSync(folder + name + '.png', Buffer.from(shot.data, 'base64'))
    const sample = { name, ...mark, domMs: mark.visible - mark.sent, capturedMs: end - mark.sent }
    console.log('Loading', sample)
    results.flights.push(sample)
    writeFileSync(folder + 'timing.json', JSON.stringify(results, null, 2) + '\n')
    await session.detach()
  })
  await page.evaluate(signal => {
    const original = Worker.prototype.postMessage
    let sent, timestamp
    Worker.prototype.postMessage = function (data, ...args) {
      if (data?.type === 'raf') {
        sent = performance.now()
        timestamp = data.timestamp
      }
      return original.call(this, data, ...args)
    }
    const game = window.__softnRoots.flatMap(r => Array.from(r.querySelectorAll('#sky'))).find(n => n.isConnected)
    const observer = new MutationObserver(() => {
      const title = game.querySelector('#heading')
      if (!title || title.textContent !== 'Land in sight' || !title.getClientRects().length) return
      const visible = performance.now()
      observer.disconnect()
      Worker.prototype.postMessage = original
      void window[signal]({ sent, timestamp, visible })
    })
    observer.observe(game, { childList: true, subtree: true, characterData: true, attributes: true })
  }, signal)
}

// Keep the path in one place. The generated copy adds only an observation
// point in the browser driver. No page-side guest code or game input changes.
globalThis.observeDeparture = arm
const driver = readFileSync(new URL('walk.mjs', import.meta.url), 'utf8')
  .replace("from './browser.mjs'", "from '../../tests/browser.mjs'")
  .replace("from '../tools/studio.mjs'", "from '../../tools/studio.mjs'")
  .replaceAll('dist+', 'dist+' + JSON.stringify(label + '/') + '+')
  .replace('async function leg(returning){', 'async function leg(returning){\n await globalThis.observeDeparture(page, returning)')
assert.ok(driver.includes('await globalThis.observeDeparture'))
writeFileSync(folder + 'walk.mjs', driver)
process.argv[2] = label + '/Skybound'
await import('../dist/' + label + '/walk.mjs')
assert.equal(results.flights.length, 2)
for (const flight of results.flights) {
  assert.ok(flight.domMs > 0 && flight.capturedMs > flight.domMs)
}
