import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { setTimeout as wait } from 'node:timers/promises'
import { chromium } from 'playwright'
import { unzipSync, strFromU8 } from 'fflate'
import { createServer } from 'vite'

test('the regular Deep Shift archive runs an isolated shift in Studio without WebGL', async (t) => {
  const path = process.argv[2] ?? fileURLToPath(new URL('../dist/DeepShift.softn', import.meta.url))
  const files = unzipSync(await readFile(path))
  const manifest = JSON.parse(strFromU8(files['manifest.json']))
  assert.equal(manifest.agent.mode, 'headless')
  assert.equal(manifest.agent.backend, 'temporary')
  assert.equal(manifest.databases[0].persist, true)
  assert.ok(files[manifest.backend.entry]?.length)
  assert.ok(Object.keys(JSON.parse(strFromU8(files['scene.json'])).sounds).length)

  const server = await createServer({
    root: fileURLToPath(new URL('../../../../apps/softn-game/', import.meta.url)),
    server: { host: '127.0.0.1', port: 0, strictPort: false },
  })
  t.after(() => server.close())
  await server.listen()
  const browser = await chromium.launch({
    args: ['--disable-gpu', '--disable-3d-apis', '--disable-software-rasterizer', '--use-gl=disabled',
      '--disable-webgl', '--disable-webgl2', '--disable-features=WebGPU'],
  })
  t.after(() => browser.close())
  const page = await browser.newPage()
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  const click = (name) => page.getByRole('button', { name, exact: true }).click()
  await page.goto(server.resolvedUrls.local[0])
  await click('Project menu')
  const choose = page.waitForEvent('filechooser')
  await click('Open project')
  await (await choose).setFiles(path)
  await page.getByText('Deep Shift', { exact: true }).first().waitFor()
  await click('Project menu')
  await click('Agent simulation')
  const dialog = page.getByRole('dialog', { name: 'Agent simulation' })
  const state = async () => JSON.parse(await dialog.locator('pre').innerText())
  await click('Start isolated simulation')
  const initial = await state()
  assert.equal(initial.tick, 0)
  assert.equal(initial.player, null)
  await click('forward')
  async function command(name) {
    // Keep the automated clicks within the host's ten requests per second.
    await wait(125)
    const count = await dialog.locator('ol li').count()
    await click(name)
    await dialog.locator('ol li').nth(count).waitFor()
    assert.deepEqual(await dialog.getByRole('alert').allTextContents(), [], name)
    return state()
  }
  const order = (target) => command('Interact with ' + target)
  async function advance(ticks) {
    await dialog.getByLabel('Ticks').fill(String(ticks))
    return command('Advance')
  }
  await order('cut_opening')
  await order('assign_H01_auto')
  assert.equal((await advance(366)).publicState.seams[0].connected, true)
  await order('speed_4')
  assert.equal((await advance(300)).publicState.stock, 1)
  await order('ship')
  await order('cut_quiet')
  await order('standby_on')
  let result = await advance(600)
  assert.equal(result.publicState.shipped, 1)
  for (let i = 0; i < 19 && !result.terminal; i++) result = await advance(600)
  assert.equal(result.terminal, true)
  assert.equal(result.publicState.shipped, 60)
  assert.equal(result.publicState.heldSeconds, 15)
  assert.deepEqual(result.objectives, ['power_lift', 'ship_60'])
  const reset = await command('Reset to seed 42')
  assert.ok(reset.runId > result.runId)
  assert.deepEqual(reset.publicState, initial.publicState)
  await click('Stop simulation')
  assert.deepEqual(errors, [])
  t.diagnostic('Chromium ' + browser.version() + ', ' + result.tick + ' game ticks to lift power')
})
