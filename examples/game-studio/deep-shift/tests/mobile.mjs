// Run with node tests/mobile.mjs against a local SoftN Web and the current
// dist/DeepShift.softn. Exercise a fresh installation with no seeded storage.
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { keepShadowRoots, textIn } from '../../../../e2e/helpers/container.ts'

process.chdir(fileURLToPath(new URL('../', import.meta.url)))
const browser = await chromium.launch({
  channel: 'chromium',
  args: [
    '--enable-gpu',
    '--use-angle=d3d11',
    '--ignore-gpu-blocklist',
    '--enable-unsafe-webgpu',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    '--enable-unsafe-swiftshader',
  ],
})
const page = await browser.newPage({
  viewport: { width: 360, height: 800 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
})
await keepShadowRoots(page)
const cdp = await page.context().newCDPSession(page)
const errors = []
page.on('pageerror', (error) => errors.push(error.message))
const read = (id) => textIn(page, '#ds-' + id)
const sleep = (ms) => page.waitForTimeout(ms)
const screenshot = async (name) => {
  await sleep(240)
  await page.screenshot({ path: 'dist/mobile-' + name + '.png' })
}
async function wait(id, text = '', timeout = 30000) {
  try {
    await page.waitForFunction(
      ([id, text]) =>
        window.__softnRoots.some((root) => {
          const el = root.querySelector('#ds-' + id)
          return el?.isConnected && el.offsetHeight && el.textContent.includes(text)
        }),
      [id, text],
      { timeout },
    )
  } catch (err) {
    throw Error('Waiting for ' + id + ' containing ' + text + ', got ' + (await read(id)), {
      cause: err,
    })
  }
}

// The SoftN container has a closed shadow root. Test the centre of the actual
// drawn target against both host and shadow hit testing before every tap.
function locate(id) {
  return page.evaluate((id) => {
    for (const root of window.__softnRoots) {
      const el = root.querySelector('#ds-' + id)
      if (!el?.isConnected || !el.offsetWidth) continue
      const r = el.getBoundingClientRect()
      const x = r.left + r.width / 2,
        y = r.top + r.height / 2
      const hit = root.elementFromPoint(x, y)
      let host = root.host
      while (host.getRootNode().host) host = host.getRootNode().host
      const target = document.elementFromPoint(x, y)
      let scroll = null
      for (let panel = el.parentElement; panel; panel = panel.parentElement) {
        if (
          panel.scrollHeight <= panel.clientHeight ||
          !/auto|scroll/.test(getComputedStyle(panel).overflowY)
        )
          continue
        const b = panel.getBoundingClientRect()
        if (r.top >= b.top - 1 && r.bottom <= b.bottom + 1) continue
        // The gutter between panel edge and button permits normal touch panning.
        scroll = { x: b.left + 5, top: b.top, height: b.height, up: r.bottom > b.bottom }
        break
      }
      return {
        x,
        y,
        width: r.width,
        height: r.height,
        scroll,
        obstruction: hit?.id,
        target: target?.outerHTML.slice(0, 90),
        host: host.outerHTML.slice(0, 90),
        ready:
          !el.disabled &&
          el.contains(hit) &&
          target === host &&
          r.left >= -1 &&
          r.right <= innerWidth + 1 &&
          r.top >= -1 &&
          r.bottom <= innerHeight + 1,
      }
    }
    return null
  }, id)
}

let swipes = 0,
  taps = 0
async function swipe({ x, top, height, up }) {
  const send = (type, t) =>
    cdp.send('Input.dispatchTouchEvent', {
      type,
      touchPoints: t === undefined ? [] : [{ x, y: top + height * t, id: 0 }],
    })
  const start = up ? 0.76 : 0.24
  await send('touchStart', start)
  for (let i = 1; i <= 10; ++i) {
    await sleep(25)
    await send('touchMove', start + (up ? -0.052 : 0.052) * i)
  }
  await sleep(130)
  await send('touchEnd')
  await sleep(250)
  ++swipes
}

async function tap(id, text = '') {
  await wait(id, text)
  let point = await locate(id)
  for (let i = 0; i < 6 && point?.scroll; ++i) {
    await swipe(point.scroll)
    point = await locate(id)
  }
  assert.ok(point?.ready && !point.scroll, id + ' obscured or clipped ' + JSON.stringify(point))
  assert.ok(point.width >= 44 && point.height >= 44, id + ' too small ' + JSON.stringify(point))
  await page.touchscreen.tap(point.x, point.y)
  ++taps
  await sleep(220)
  console.log('tapped', id)
}

try {
  await page.goto(process.env.WEB_URL || 'http://localhost:1420/')
  assert.deepEqual(
    await page.evaluate(() => [innerWidth, innerHeight, devicePixelRatio]),
    [360, 800, 3],
  )
  const picker = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Open file', exact: true }).first().tap()
  await (await picker).setFiles('dist/DeepShift.softn')
  await wait('opt-start')
  await screenshot('title')
  await tap('opt-settings')
  await tap('opt-mute')
  await wait('opt-mute', 'ON')
  await tap('opt-back')
  await tap('opt-start')
  await tap('hint', 'Cut')
  await wait('estimate', '2 cells')
  await screenshot('cut')
  await tap('confirm')
  await tap('speed', '1×')
  await tap('speed', '2×')
  await wait('speed', '4×')
  await tap('hint', 'Assign')
  await wait('stock', '1/40')
  await screenshot('production')
  await tap('fleet')
  await wait('stateH01')
  await screenshot('fleet')
  await tap('mapBtn')
  await wait('quiet')
  await screenshot('routes')
  await tap('quiet')
  await wait('estimate', '17 cells')
  await screenshot('quiet')
  await tap('confirm')

  // H01 mines all of A first. A real reassignment at depletion exercises the
  // same pending-mode handling as a tap while the last payload is returning.
  await wait('hint', 'Dispatch a truck to Iron B', 165000)
  await tap('fleet')
  await tap('H01B')
  await wait('stateH01', ' B', 35000)
  await screenshot('dispatch')
  await tap('mapBtn')
  await wait('bypassB', 'ON')
  await screenshot('bypass')
  await tap('close')
  await wait('hint', 'Ship the last', 240000)
  await tap('shipped')
  await tap('ship')
  await wait('shipped', '60/60')
  await screenshot('lift')
  await tap('standby')
  await wait('standby', 'ON')
  await tap('close')
  await wait('opt-free', '', 40000)
  await wait('awards', 'Silent Shift')
  await wait('awards', 'Lean Crew')
  await sleep(3000)
  await screenshot('victory')
  console.log('results', await read('summary'), await read('awards'))
  await tap('opt-free')
  await wait('hint', 'Free play')
  await screenshot('free-play')
  assert.deepEqual(errors, [])
  console.log('Mobile touch PASS', { taps, swipes })
} catch (error) {
  console.error(
    'Mobile touch failed',
    errors,
    await read('hint'),
    await read('notice'),
    await read('card'),
  )
  await screenshot('failed')
  throw error
} finally {
  await browser.close()
}
