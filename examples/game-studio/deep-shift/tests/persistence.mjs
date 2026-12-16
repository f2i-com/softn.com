import assert from 'node:assert/strict'
import { copyFileSync, mkdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { chromium } from 'playwright'
import { clickIn, keepShadowRoots, textIn } from '../../../../e2e/helpers/container.ts'

process.chdir(fileURLToPath(new URL('../', import.meta.url)))
const base = 'dist/persistence/'
mkdirSync(base, { recursive: true })
copyFileSync('DeepShift.game.json', base + 'DeepShift.game.json')
copyFileSync('dist/DeepShift.softn', base + 'DeepShift.softn')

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
async function exercise(host) {
  const studio = host === 'studio'
  const url = studio
    ? process.env.STUDIO_URL || 'http://localhost:1425/game/'
    : process.env.WEB_URL || 'http://localhost:1420/'
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  await keepShadowRoots(context)
  let page
  const btn = (name) => page.getByRole('button', { name, exact: true }).first().click()
  const read = (id) => textIn(page, '#ds-' + id)
  const wait = async (id, part = '') => {
    await page.waitForFunction(
      ([id, part]) =>
        window.__softnRoots.some((root) => {
          const el = root.querySelector('#ds-' + id)
          return el?.isConnected && el.offsetWidth && el.textContent.includes(part)
        }),
      [id, part],
      { timeout: 35000 }
    )
  }
  const click = async (id) => {
    await wait(id)
    await clickIn(page, '#ds-' + id)
    await page.waitForTimeout(175)
  }
  const shot = (label) => page.screenshot({ path: base + host + '-' + label + '.png' })
  async function open(first) {
    if (page) await page.close()
    page = await context.newPage()
    page.on('pageerror', (error) => console.error(host, error.message))
    await page.goto(url)
    if (!studio || first) {
      if (studio) await btn('Project menu')
      const picker = page.waitForEvent('filechooser')
      await btn(studio ? 'Open project' : 'Open file')
      await (await picker).setFiles(base + (studio ? 'DeepShift.game.json' : 'DeepShift.softn'))
    }
    if (studio) {
      // Reopen the existing Studio draft. Reimporting a project always
      // generates a new isolated database, even for an identical file.
      await page.waitForFunction(() => {
        const draft = JSON.parse(localStorage.getItem('softn.game.project.v1') || '{}')
        return draft.project?.name === 'Deep Shift'
      })
      await btn('Play')
    }
    await wait('opt-start')
    console.log(host, first ? 'opened' : 'reopened', await read('opt-resume'))
  }
  try {
    await open(true)
    await click('opt-settings')
    await click('opt-mute')
    await click('opt-back')
    await click('opt-start')
    await click('hint')
    await click('confirm')
    await click('speed4')
    await wait('hint', 'Assign')
    await click('hint')
    await wait('stock', '1/40')
    await click('pause')
    await wait('notice', 'Paused')
    const time = await read('time')
    const stock = await read('stock')
    const ore = await read('ironA')
    await shot('before')
    await click('menu')
    await click('opt-exit')
    await wait('opt-resume', time)
    const resume = await read('opt-resume')
    console.log(host, 'saved', resume, stock, ore)
    await open(false)
    assert.equal(await read('opt-resume'), resume)
    await shot('restored')
    await click('opt-start')
    await wait('menuTitle', 'Replace progress')
    await click('opt-no')
    await click('opt-settings')
    await wait('opt-mute', 'ON')
    await click('opt-back')
    await click('opt-resume')
    await wait('stock')
    await click('pause')
    assert.equal(await read('stock'), stock)
    assert.equal(await read('ironA'), ore)
    await shot('resumed')
    await click('speed4')
    await wait('stock', '2/40')
    console.log(host, 'manual save restored', time, '→', await read('time'), await read('stock'))
    await wait('time', '00:31')
    await click('menu')
    await wait('saveInfo', '00:30')
    await shot('autosave')
    // No manual save on this close. A 30-second snapshot must already have
    // been acknowledged and remain accessible in a fresh tab.
    await open(false)
    await wait('opt-resume', '00:30')
    await click('opt-resume')
    await wait('stock', '2/40')
    await shot('autosave-resumed')
    console.log(host, 'PASS manual and automatic saves across tab closes')
  } catch (error) {
    console.error(host, await read('saveError'), await read('card'), await read('notice'))
    await shot('failed')
    throw error
  } finally {
    await context.close()
  }
}
try {
  const hosts = process.argv.slice(2)
  const results = await Promise.allSettled((hosts.length ? hosts : ['studio', 'web']).map(exercise))
  for (const result of results) if (result.status === 'rejected') throw result.reason
} finally {
  await browser.close()
}
