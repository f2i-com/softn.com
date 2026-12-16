import { chromium } from 'playwright'
import { keepShadowRoots } from '../../../../e2e/helpers/container.ts'
import { fileURLToPath } from 'node:url'
import { readFileSync } from 'node:fs'
import { unzipSync } from 'fflate'
import assert from 'node:assert/strict'

process.chdir(fileURLToPath(new URL('../', import.meta.url)))
const browser = await chromium.launch({
  channel: 'chromium',
  args: ['--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'],
})
const original = unzipSync(readFileSync('dist/DeepShift.softn'))
const archived = 'dist/studio-roundtrip.softn'
try {
  for (const input of ['DeepShift.game.json', archived]) {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } })
    await keepShadowRoots(page)
    const button = (name) => page.getByRole('button', { name, exact: true }).first()
    await page.goto(process.env.STUDIO_URL || 'http://localhost:1425/game/')
    await button('Project menu').click()
    const picker = page.waitForEvent('filechooser')
    await button('Open project').click()
    await (await picker).setFiles(input)
    await button('Project menu').filter({ hasText: 'Deep Shift' }).waitFor()
    const download = page.waitForEvent('download')
    await button('Export').click()
    const file = await download
    if (input !== archived) await file.saveAs(archived)
    const fresh = unzipSync(readFileSync(await file.path()))
    assert.deepEqual(Object.keys(fresh).sort(), Object.keys(original).sort())
    const diff = Object.keys(fresh).filter((k) => !Buffer.from(fresh[k]).equals(original[k]))
    console.log(input, 'entries', Object.keys(fresh).length, 'changed', diff)
    for (const key of diff) {
      assert.ok(key.endsWith('.json'), key)
      assert.deepEqual(JSON.parse(Buffer.from(fresh[key])), JSON.parse(Buffer.from(original[key])))
    }
    await button('Play').click()
    await page.waitForFunction(() =>
      window.__softnRoots.some((r) => r.querySelector('#ds-opt-start')?.offsetWidth),
    )
    console.log(input, 'Play passed')
    await page.close()
  }
} finally {
  await browser.close()
}
