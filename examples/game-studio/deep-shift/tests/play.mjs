import { camera } from '../src/camera.js'
import { OrthographicCamera } from 'three'
import { chromium } from 'playwright'
import { keepShadowRoots, textIn, centreOf } from '../../../../e2e/helpers/container.ts'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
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
async function open(editor) {
  const page = await browser.newPage({
    hasTouch: !!process.env.SIZES,
    viewport: { width: 1440, height: 900 },
  })
  await keepShadowRoots(page)
  // Observe the host's normal media play promises, without altering the game archive.
  if (process.env.AUDIO)
    await page.addInitScript(() => {
      const play = HTMLMediaElement.prototype.play
      window.audioTests = []
      HTMLMediaElement.prototype.play = function (...args) {
        const record = { loop: this.loop, value: this, ok: false }
        window.audioTests.push(record)
        const pending = play.apply(this, args)
        pending.then(
          () => (record.ok = true),
          (err) => {
            record.error = true
            console.log('playback error', window.audioTests.indexOf(record), err.name, err.message)
          },
        )
        return pending
      }
    })
  page.on('console', (m) => {
    if (m.type() === 'error' || /zipp|error/i.test(m.text())) console.log(m.text().slice(0, 600))
  })
  page.on('pageerror', (e) => console.log('Error', e.message))
  await page.goto(
    editor
      ? process.env.STUDIO_URL || 'http://localhost:1425/game/'
      : process.env.WEB_URL || 'http://localhost:1420/',
  )
  const btn = (name) => page.getByRole('button', { name, exact: true }).first().click()
  if (editor) await btn('Project menu')
  const pick = page.waitForEvent('filechooser')
  await btn(editor ? 'Open project' : 'Open file')
  await (await pick).setFiles(editor ? 'DeepShift.game.json' : 'dist/DeepShift.softn')
  if (editor) {
    await page
      .getByRole('button', { name: /Deep Shift/ })
      .first()
      .waitFor({ timeout: 3000 })
      .catch(() => {})
    await page.waitForTimeout(600)
    await page.screenshot({ path: 'dist/editor.png' })
    await btn('Play')
  }
  const sleep = (t) => page.waitForTimeout(t)
  const msg = () => textIn(page, '#message')
  const shot = async (label) => {
    await sleep(400)
    console.log(label, await msg())
    await page.screenshot({ path: 'dist/' + label + '.png' })
  }
  const centre = () => centreOf(page, '#view')
  const wait = async (id, part = '', timeout = 22000) =>
    page.waitForFunction(
      ([id, part]) =>
        window.__softnRoots.some((r) => {
          const n = r.querySelector('#ds-' + id)
          return n?.isConnected && n.offsetWidth > 0 && n.textContent.includes(part)
        }),
      [id, part],
      { timeout },
    )
  const click = async (id) => {
    await wait(id)
    const { x, y } = await centreOf(page, '#ds-' + id)
    await page.mouse.click(x, y)
    await sleep(180)
  }
  const key = async (k) => {
    await page.keyboard.press(k)
    await sleep(200)
  }
  const read = (id) => textIn(page, '#ds-' + id)
  try {
    await wait('opt-start')
    if (process.env.AUDIO) {
      const stats = () =>
        page.evaluate(() => {
          const a = window.audioTests
          return {
            playing: a.filter((t) => t.ok && !t.value.paused && t.loop).length,
            loop: a.filter((t) => t.ok && t.loop).length,
            cue: a.filter((t) => t.ok && !t.loop).length,
            errors: a.filter((t) => t.error).length,
          }
        })
      await click('opt-start')
      await click('hint')
      await click('confirm')
      await sleep(1600)
      const first = await stats()
      console.log('dig', first)
      assert.ok(first.playing >= 2 && first.cue > 0)
      await key('p')
      await click('opt-settings')
      await click('opt-mute')
      await click('opt-back')
      await click('opt-back')
      await sleep(1000)
      const muted = await stats()
      console.log('muted', muted)
      assert.equal(muted.playing, 0)
      await click('fleet')
      await sleep(500)
      assert.deepEqual(await stats(), muted)
      return
    }
    if (process.env.INPUT) {
      await click('opt-start')
      await wait('hint')
      await sleep(650)
      const { x, y } = await centre(),
        h = await page.evaluate(
          () =>
            window.__softnRoots
              .find((r) => r.querySelector('#view')?.isConnected)
              .querySelector('#view')
              .getBoundingClientRect().height,
        )
      globalThis.window = { innerWidth: 1440, innerHeight: h }
      const view = camera({ camera: new OrthographicCamera() })
      const project = (a, b) => {
        const [px, py] = view.screen(a, b)
        return [px, py + y - h / 2]
      }
      view.focus(392, 16, 0, -0.028 * h)
      const check = async label => {
        await page.mouse.click(...project(0, 2))
        await sleep(450)
        console.log(label, await read('cell'))
        assert.ok((await read('cell')).includes('8, 13'))
        await click('inspect')
      }
      await check('home')
      await page.mouse.move(x, y)
      await page.mouse.down()
      await page.mouse.move(x - 95, y + 51, { steps: 10 })
      await page.mouse.up()
      await sleep(220)
      view.pan(-95, 51)
      await check('pan')
      await page.mouse.move(820, y)
      await page.mouse.wheel(0, -184)
      await sleep(220)
      view.zoom(Math.exp(-184 * 0.0013), 820, h / 2)
      await check('zoom')
      for (let i = 1; i <= 4; i++) {
        await key('e')
        view.rotate(1)
        await check('rotation ' + i)
      }
      await key('Home')
      view.focus(392, 16, 0, -0.028 * h)
      await key('d')
      await page.mouse.move(...project(6, 0))
      await page.mouse.down()
      await page.mouse.move(...project(8, 0), { steps: 14 })
      await page.mouse.up()
      await shot('drag')
      await wait('estimate', '2 cells', 4000)
      await key('Space')
      await click('confirm')
      await wait('notice', '1 order', 4000)
      await key('3')
      await wait('hint', 'Assign')
      await click('hint')
      await wait('stock', '1/40')
      await shot('picking')
      return
    }
    if (process.env.SIZES) {
      const cdp = await page.context().newCDPSession(page)
      const set = async (width, height) => {
        await page.setViewportSize({ width, height })
        await sleep(500)
      }
      await set(360, 800)
      await shot('portrait-title')
      await click('opt-settings')
      await click('opt-mute')
      await click('opt-back')
      await click('opt-start')
      await wait('hint')
      await shot('portrait')
      await click('hint')
      await shot('portrait-cut')
      const touch = (type, ...points) =>
        cdp.send('Input.dispatchTouchEvent', {
          type,
          touchPoints: points.map(([x, y], id) => ({ x, y, id })),
        })
      await touch('touchStart', [175, 300])
      await sleep(100)
      await touch('touchStart', [175, 300], [232, 300])
      await sleep(120)
      await touch('touchMove', [132, 302], [278, 302])
      await sleep(120)
      await touch('touchEnd')
      await shot('pinch')
      await wait('opening', 'Preview')
      await click('opening')
      await click('confirm')
      await click('speed')
      await click('speed')
      await wait('hint', 'Assign')
      await click('hint')
      await click('fleet')
      await shot('portrait-fleet')
      await set(800, 360)
      await shot('landscape')
      await click('mapBtn')
      await shot('landscape-map')
      await click('quiet')
      await shot('landscape-confirm')
      await click('confirm')
      await set(1440, 900)
      await key('Home')
      await key('Space')
      await shot('responsive')
      return
    }
    await shot('cover')
    if (process.env.MUTED) {
      await click('opt-settings')
      await click('opt-mute')
      await click('opt-back')
    }
    await click('opt-start')
    await wait('hint')
    await shot('yard')
    await click('hint')
    await shot('first-cut')
    await click('confirm')
    await key('3')
    await wait('hint', 'Assign')
    await click('hint')
    await sleep(1300)
    await shot('first-load')
    await wait('notice', 'First plate')
    await key('Space')
    await shot('first-plate')
    await key('3')
    await wait('stock', '4/40', 22000)
    await click('fleet')
    await click('buyH02')
    await click('H02auto')
    await shot('fleet')
    await click('mapBtn')
    await shot('routes')
    await click('short')
    await click('confirm')
    await wait('stock', '6/40', 25000)
    await click('build')
    const { x, y } = await centre()
    await page.mouse.click(x - 240, y + 130)
    await shot('generator')
    await click('confirm')
    await click('fleet')
    await click('H01B')
    await click('H02B')
    await click('mapBtn')
    await sleep(4200)
    await shot('convoy')
    await wait('notice', '50%', 65000)
    await shot('resonance')
    await click('bypassB')
    await click('quiet')
    await click('confirm')
    await sleep(12000)
    await shot('bypass')
    await wait('shipped', '60/60', 205000)
    await shot('countdown')
    await wait('opt-free')
    await sleep(3600)
    await shot('results')
    await click('opt-free')
    await wait('hint', 'Free play')
    await shot('free-play')
    await key('p')
    await click('opt-new')
    await click('opt-yes')
    await wait('hint', 'Cut')
    await click('cave')
    await shot('seeded')
    await key('p')
    await wait('optionsTag', 'SEAM')
    await shot('seed-card')
    await click('opt-back')
    await click('close')
    await click('menu')
    await click('opt-exit')
    await wait('opt-resume')
    await click('opt-resume')
    await wait('hint', 'Cut')
    await shot('seed-resumed')
    await click('menu')
    await click('opt-exit')
    await wait('opt-resume')
    await shot('saved')
  } finally {
    await shot(editor ? 'studio' : 'web')
  }
  await page.close()
}
try {
  for (const host of process.argv.slice(2).length ? process.argv.slice(2) : ['studio', 'web'])
    await open(host === 'studio')
} finally {
  await browser.close()
}
