// Production service worker on an ephemeral loopback origin. Installation,
// disconnection and all saves stay inside a fresh Playwright context.
import { chromium, expect } from '@playwright/test'
import { keepShadowRoots, openBundle, textIn, seeIn } from '../../../../e2e/helpers/container.ts'
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { createServer } from 'node:http'
import { extname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const dist = fileURLToPath(new URL('../dist/', import.meta.url))
const built = fileURLToPath(new URL('../../../../.cache/sky-offline/web/', import.meta.url))
const mime = {
  '.html': 'text/html', '.js': 'text/javascript', '.wasm': 'application/wasm', '.css': 'text/css',
  '.json': 'application/json', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json',
  '.png': 'image/png', '.svg': 'image/svg+xml',
}

function webPlayer(paths) {
  readFileSync(resolve(built, 'sw.js')) // See graphics.md for the production build command.
  return createServer((req, res) => {
    try {
      const url = new URL(req.url, 'http://127.0.0.1')
      paths.push(url.pathname)
      if (!url.pathname.startsWith('/web/')) throw Error()
      const full = resolve(built, decodeURIComponent(url.pathname.slice(5)) || 'index.html')
      if (!full.startsWith(built)) throw Error()
      const data = readFileSync(full)
      res.writeHead(200, {
        'Content-Type': mime[extname(full)] || 'application/octet-stream',
        'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'credentialless',
      })
      res.end(data)
    } catch {
      res.writeHead(404)
      res.end()
    }
  })
}

// The short check creates a journal online, then saves and resumes offline.
// The longer route starts its new game after disconnecting.
export async function checkOffline(journey) {
  const prefix = journey ? 'offline-walk' : 'offline'
  const bytes = readFileSync(dist + 'Skybound.softn')
  const evidence = { sha256: createHash('sha256').update(bytes).digest('hex'), stages: [] }
  const paths = []
  const server = webPlayer(paths)
  const browser = await chromium.launch({ channel: 'chromium', args: ['--enable-unsafe-webgpu', '--enable-unsafe-swiftshader'] })
  let page
  const wait = (id, str, timeout = 20000) =>
    expect.poll(() => textIn(page, id), { timeout, intervals: [50, 100, 200] }).toContain(str)
  const tap = async key => { await page.keyboard.press(key); await page.waitForTimeout(170) }
  const card = () => page.getByRole('button', { name: /^Open Skybound/ }).first()
  const record = async id => {
    const view = await seeIn(page, '#view')
    const row = {
      id, ...await page.evaluate(() => ({ online: navigator.onLine, controller: !!navigator.serviceWorker.controller })),
      renderer: view?.attrs['data-game-renderer'], quest: await textIn(page, '#quest'), saved: await textIn(page, '#save'),
    }
    console.log(row)
    evidence.stages.push(row)
    await page.screenshot({ path: dist + prefix + '-' + id + '.png' })
    writeFileSync(dist + prefix + '.json', JSON.stringify(evidence, null, 2) + '\n')
  }
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    const baseURL = 'http://127.0.0.1:' + server.address().port
    const ctx = await browser.newContext({ baseURL, viewport: { width: 1280, height: 720 } })
    await keepShadowRoots(ctx)
    const openTab = async offline => {
      await page?.close()
      page = await ctx.newPage()
      page.on('pageerror', e => console.log('Error', e.message))
      const response = await page.goto('/web/')
      if (offline) {
        expect(response.fromServiceWorker()).toBe(true)
        expect(await page.evaluate(() => navigator.onLine)).toBe(false)
        await card().click({ timeout: 15000 })
      }
    }
    const resume = async quest => {
      await openTab(true)
      await wait('#actions', 'Continue')
      await tap('Enter')
      await wait('#quest', quest)
      await page.waitForTimeout(700)
      expect((await seeIn(page, '#view'))?.attrs['data-game-renderer']).toMatch(/^(webgpu|webgl2)$/)
    }
    await openTab(false)
    await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 30000 })
    await openBundle(page, 'Skybound.softn', bytes)
    await wait('#actions', 'New Game')
    if (!journey) {
      await tap('n')
      await wait('#prompt', 'Skip')
      await tap('e')
      await wait('#quest', '0 / 3')
      await wait('#save', 'Saved')
      await record('installed')
    }
    await page.locator('.softn-frame-home').first().click()
    await expect(card()).toHaveAccessibleDescription(/Offline ready/i, { timeout: 30000 })
    await record('ready')
    evidence.requestsBefore = paths.length
    expect(paths.some(path => path.startsWith('/api/save'))).toBe(false)
    server.close()
    server.closeAllConnections()
    await ctx.setOffline(true)
    if (journey) {
      await openTab(true)
      await journey({ page, record, wait })
      await resume('route is open')
    } else {
      await resume('0 / 3')
      await record('continue')
      await tap('n')
      for (let step = 0; step < 170; step++) {
        const [x, z] = String(await textIn(page, '#nav')).split('/').map(Number)
        if (Math.hypot(12 - x, 4 - z) < .7) break
        if (!Number.isFinite(x + z)) throw Error('Coordinates unavailable')
        if (12 - x > .45) await page.keyboard.down('d')
        else await page.keyboard.up('d')
        if (z - 4 > .45) await page.keyboard.down('w')
        else await page.keyboard.up('w')
        await page.waitForTimeout(50)
      }
      await page.keyboard.up('w')
      await page.keyboard.up('d')
      await wait('#prompt', 'Quay coil')
      await tap('e')
      await wait('#quest', '1 / 3')
      await wait('#save', 'Saved')
      await record('written')
      await resume('1 / 3')
    }
    evidence.requestsAfter = paths.length
    expect(paths.length).toBe(evidence.requestsBefore)
    await record(journey ? 'continued' : 'restored')
    console.log('Passed', evidence.sha256)
  } catch (error) {
    if (page && !page.isClosed()) await page.screenshot({ path: dist + prefix + '-error.png' })
    throw error
  } finally {
    if (server.listening) { server.close(); server.closeAllConnections() }
    await browser.close()
  }
}

if (import.meta.main) await checkOffline()
