import { chromium } from 'playwright'
import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { keepShadowRoots, textIn } from '../../../../e2e/helpers/container.ts'
process.chdir(fileURLToPath(new URL('../', import.meta.url)))
const browser = await chromium.launch({
  channel: 'chromium',
  args: [
    '--use-angle=d3d11',
    '--enable-gpu',
    '--ignore-gpu-blocklist',
    '--enable-unsafe-webgpu',
    '--enable-unsafe-swiftshader',
  ],
})
const page = await browser.newPage({
  viewport: { width: 320, height: 568 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
})
await keepShadowRoots(page)
const errors = []
page.on('console', (m) => {
  if (m.type() === 'error') {
    errors.push(m.text().slice(0, 150))
    console.log('error', errors.at(-1))
  }
})
page.on('pageerror', (m) => errors.push(m.message.slice(0, 200)))
const delay = (t) => page.waitForTimeout(t)
let label = ''
const shot = (tag) =>
  page.screenshot({ path: 'dist/size-' + label + '-' + tag + '.png', scale: 'css' })
async function dimensions(w, h) {
  label = w + 'x' + h
  await page.setViewportSize({ width: w, height: h })
  await delay(480)
}
async function check(...ids) {
  const found = await page.evaluate((ids) => {
    const root = window.__softnRoots.find((r) => r.querySelector('#shift')?.isConnected)
    return ids.map((id) => {
      const el = root?.querySelector('#ds-' + id)
      if (!el) return { id, ok: false }
      const b = el.getBoundingClientRect(),
        x = b.x + b.width / 2,
        y = b.y + b.height / 2
      const hit = root.elementFromPoint(x, y)
      const ok =
        b.height >= 43.9 &&
        b.width >= 43.9 &&
        b.left >= -0.5 &&
        b.right <= innerWidth + 0.5 &&
        b.bottom <= innerHeight + 0.5 &&
        el.contains(hit)
      return { id, ok, hit: hit?.id, x, y, w: b.width, h: b.height }
    })
  }, ids)
  const bad = found.filter((v) => !v.ok)
  if (bad.length) {
    await shot('issue')
    throw Error(label + ' ' + JSON.stringify(bad))
  }
  return found[0]
}
async function tap(id) {
  const { x, y } = await check(id)
  await page.touchscreen.tap(x, y)
  await delay(220)
}
const read = (id) => textIn(page, '#ds-' + id)
try {
  await page.goto(process.env.WEB_URL || 'http://localhost:1420/')
  const picker = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Open file', exact: true }).first().tap()
  await (await picker).setFiles('dist/DeepShift.softn')
  await page.waitForFunction(() =>
    window.__softnRoots.some((r) => r.querySelector('#ds-opt-start')?.offsetWidth),
  )
  await dimensions(568, 320)
  await shot('title')
  await tap('opt-start')
  await tap('hint')
  for (const [w, h] of process.env.QUALITY
    ? [[360, 800]]
    : [
        [320, 568],
        [568, 320],
        [667, 375],
        [844, 390],
        [390, 844],
        [768, 1024],
        [1024, 768],
        [360, 800],
      ]) {
    await dimensions(w, h)
    await check(
      'confirm',
      'cancel',
      'close',
      'inspect',
      'dig',
      'build',
      'fleet',
      'shipped',
      'stock',
      'grid',
      'pause',
      'speed',
      'menu',
    )
    assert.match(await read('estimate'), /2 cells/)
    await shot('cut')
    console.log(label, 'cut intact')
  }
  await tap('cancel')
  for (const [w, h] of process.env.QUALITY
    ? [[360, 800]]
    : [
        [320, 568],
        [568, 320],
        [667, 375],
        [844, 390],
        [390, 844],
        [768, 1024],
        [1024, 768],
        [360, 800],
      ]) {
    await dimensions(w, h)
    await check('qleft', 'qhome', 'qright', 'fleet', 'shipped', 'grid', 'speed', 'menu')
    await tap('fleet')
    await check(
      'findH01',
      'buyH02',
      'H01auto',
      'H01A',
      'H01B',
      'H01park',
      'mapBtn',
      'close',
      'menu',
    )
    await shot('fleet')
    await tap('mapBtn')
    await check('short', 'quiet', 'close', 'fleetLink')
    await shot('routes')
    await tap('quiet')
    await check('confirm', 'cancel', 'close')
    await tap('cancel')
    await tap('grid')
    await shot('power')
    await check('swdepot', 'swbelt', 'swcrusher', 'swcutter', 'park', 'construct', 'close')
    await tap('close')
    await tap('shipped')
    await check('ship', 'surplus', 'lower', 'raise', 'close')
    await tap('close')
    console.log(label, 'controls passed')
  }
  await tap('menu')
  await tap('opt-settings')
  await tap('opt-low')
  await delay(1250)
  console.log('quality', await read('opt-low'))
  assert.match(await read('opt-low'), /Full/)
  await tap('opt-low')
  await delay(1250)
  console.log('quality', await read('opt-low'))
  assert.match(await read('opt-low'), /Mobile/)
  await tap('opt-back')
  await tap('opt-back')
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
}
