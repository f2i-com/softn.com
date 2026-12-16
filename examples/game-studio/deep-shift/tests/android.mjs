// Test on the disposable DeepShiftLocal Android API 36 emulator only.
// PowerShell: $env:DEEP_SHIFT_TEST_AVD='emulator-5582'; node tests/android.mjs
// Repackages dist/DeepShift.softn as-is into an isolated debug WebView APK.
// CDP observes the closed shadow DOM. Android's input service performs every tap.
import { fileURLToPath } from 'node:url'
import { writeFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { once } from 'node:events'
import { createServer, createConnection } from 'node:net'
import assert from 'node:assert/strict'
import { keepShadowRoots } from '../../../../e2e/helpers/container.ts'
import { adb, setup } from './android/setup.mjs'
process.chdir(fileURLToPath(new URL('../', import.meta.url)))

const port = setup()
// ADB connects to 127.0.0.1. Vite's localhost may bind only to ::1.
const clients = new Set()
const relay = createServer((client) => {
  clients.add(client)
  const upstream = createConnection(1420, '::1')
  client.on('error', () => upstream.destroy())
  client.on('close', () => {
    clients.delete(client)
    upstream.destroy()
  })
  upstream.on('error', () => client.destroy())
  client.pipe(upstream).pipe(client)
})
let ws,
  screen,
  serial = 0
const pending = new Map()
async function connect() {
  for (let i = 0; i < 50; ++i) {
    const pages = await fetch('http://127.0.0.1:' + port + '/json/list')
      .then((response) => response.json())
      .catch(() => [])
    const page = pages.find((p) => p.type === 'page' && JSON.parse(p.description).visible)
    if (!page) {
      await sleep(200)
      continue
    }
    screen = JSON.parse(page.description)
    ws = new WebSocket(page.webSocketDebuggerUrl)
    ws.addEventListener('message', ({ data }) => {
      const { id, result, error, method, params } = JSON.parse(data)
      const request = pending.get(id)
      if (request) {
        clearTimeout(request.timer)
        pending.delete(id)
        if (error) request.reject(new Error(error.message))
        else request.resolve(result)
      } else if (method === 'Runtime.exceptionThrown') {
        console.error('WebView exception', params.exceptionDetails.exception?.description)
      } else if (method === 'Runtime.consoleAPICalled' && params.type === 'error') {
        console.error(
          'WebView',
          params.args
            .map((a) => a.value ?? a.description)
            .join(' ')
            .slice(0, 500),
        )
      }
    })
    await once(ws, 'open')
    return
  }
  throw Error('No visible WebView on the dedicated emulator')
}
function send(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++serial
    const timer = setTimeout(() => reject(Error('Timed out ' + method)), 10000)
    pending.set(id, { resolve, reject, timer })
    ws.send(JSON.stringify({ id, method, params }))
  })
}
async function evaluate(fn, arg = null) {
  const r = await send('Runtime.evaluate', {
    expression: '(' + fn + ')(' + JSON.stringify(arg) + ')',
    returnByValue: true,
  })
  if (r.exceptionDetails) throw Error(r.exceptionDetails.exception?.description)
  return r.result.value
}
async function wait(id, text = '', ms = 40000) {
  const deadline = Date.now() + ms
  while (Date.now() < deadline) {
    const point = await evaluate(
      ([id, text]) => {
        const node =
          id === 'picker'
            ? [...document.querySelectorAll('button')].find(
                (n) => n.innerText.trim() === 'Open file',
              )
            : window.__softnRoots
                ?.map((root) => root.querySelector('#ds-' + id))
                .find((n) => n?.isConnected && n.offsetWidth)
        if (!node || !node.textContent.includes(text)) return null
        const rect = node.getBoundingClientRect()
        const x = rect.left + rect.width / 2,
          y = rect.top + rect.height / 2
        return {
          x,
          y,
          dpr: devicePixelRatio,
          text: node.textContent,
          hittable: node.contains(node.getRootNode().elementFromPoint(x, y)),
        }
      },
      [id, text],
    )
    if (point) return point
    await sleep(180)
  }
  throw Error('Missing ' + id + ' ' + text)
}
async function tap(id, text = '') {
  const p = await wait(id, text)
  assert.ok(p.hittable, id + ' obscured ' + JSON.stringify(p))
  const x = Math.round(screen.screenX + p.x * p.dpr)
  const y = Math.round(screen.screenY + p.y * p.dpr)
  console.log('touch', id, x, y)
  adb('shell', 'input', 'tap', String(x), String(y))
  await sleep(450)
}
function shot(name) {
  writeFileSync('dist/android-' + name + '.png', adb('exec-out', 'screencap', '-p'))
}
try {
  relay.listen(1420, '127.0.0.1')
  await once(relay, 'listening').catch((e) => {
    if (e.code !== 'EADDRINUSE') throw e
  })
  await connect()
  console.log('WebView', screen)
  await send('Page.enable')
  await send('Runtime.enable')
  await keepShadowRoots({
    addInitScript: (fn) =>
      send('Page.addScriptToEvaluateOnNewDocument', { source: '(' + fn + ')()' }),
  })
  const nav = await send('Page.navigate', { url: 'http://localhost:1420/' })
  assert.ok(!nav.errorText, nav.errorText)
  await sleep(1800)
  console.log(
    await evaluate(() => [
      location.href,
      navigator.userAgent,
      innerWidth,
      innerHeight,
      devicePixelRatio,
    ]),
  )
  await tap('picker')
  await wait('opt-start')
  if (!globalThis.profileBuffer) shot('title')
  await tap('opt-start')
  if (
    await evaluate(() =>
      window.__softnRoots.some((r) => r.querySelector('#ds-opt-yes')?.offsetWidth),
    )
  )
    await tap('opt-yes')
  if (globalThis.profileBuffer) {
    const tag = 'android-' + process.env.SHIFT_PROFILE
    await wait('grid', 'kW')
    await sleep(1050)
    shot('profile-' + process.env.SHIFT_PROFILE)
    let result
    for (let i = 0; i < 110; i++) {
      await sleep(1000)
      result = await evaluate(() =>
        window.__softnRoots
          ?.map((r) => r.querySelector('#message')?.textContent)
          .find((v) => v?.includes('stats')),
      )
      if (result) break
    }
    assert.ok(result, 'No profile received')
    const env = await evaluate(() => ({
      version: navigator.userAgent,
      viewport: [innerWidth, innerHeight],
      dpr: devicePixelRatio,
    }))
    const data = { ...env, ...JSON.parse(result) }
    console.log(data)
    writeFileSync('dist/profile-' + tag + '.json', JSON.stringify(data, null, 2))
  } else {
    await tap('hint', 'Cut')
    await wait('confirm')
    shot('preview')
    await tap('confirm')
    await tap('speed', '1×')
    await tap('speed', '2×')
    await tap('hint', 'Assign')
    const plate = await wait('stock', '1/40', 90000)
    shot('first-plate')
    await tap('fleet')
    await wait('H01auto')
    shot('fleet')
    console.log('Android touch PASS', plate.text)
  }
} catch (error) {
  shot('failure')
  if (ws)
    console.error(
      await evaluate(() => [
        document.body.innerText.slice(0, 600),
        window.__softnRoots?.map((r) => r.querySelector('#message')?.textContent),
      ]).catch(() => null),
    )
  throw error
} finally {
  ws?.close()
  for (const client of clients) client.destroy()
  if (relay.listening) relay.close()
  adb('forward', '--remove', 'tcp:' + port)
}
