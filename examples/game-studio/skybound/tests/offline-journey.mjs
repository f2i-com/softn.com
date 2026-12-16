// Run the same keyboard path as walk.mjs in an installed, disconnected
// library. Use a private browser fixture and keep the release byte-identical.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { textIn } from '../../../../e2e/helpers/container.ts'
import { checkOffline } from './offline.mjs'

// Only replace the driver's session boundary. The input path, navigation and
// game checks remain shared. The PWA fixture owns tab and browser lifetimes.
const script = readFileSync(new URL('walk.mjs', import.meta.url), 'utf8')
const body = script.slice(script.indexOf('const {key,page,say,wait}=a'), script.lastIndexOf('await page.close()'))
assert.ok(body.startsWith('const {key,page,say,wait}=a') && body.includes("await shot('last')"))
const copy = new URL('../dist/offline-route.mjs', import.meta.url)
writeFileSync(copy, "export async function run(a){\nconst manual=false,name='Skybound',opened=Date.now()\n" + body + '}\n}\n')
const { run } = await import(copy.href)

await checkOffline(async ({ page, record, wait }) => {
  const stages = ['quay', 'bellspire', 'return', 'ending']
  const seen = []
  await run({
    page, key: page.keyboard,
    say: id => textIn(page, id),
    wait: (message, id) => wait(id, message, 30000),
    async shot(id) {
      const stage = id.slice('Skybound-'.length)
      if (stages.includes(stage)) {
        assert.equal(await page.evaluate(() => navigator.onLine), false)
        await record(stage)
        seen.push(stage)
      }
    },
  })
  assert.deepEqual(seen, stages)
})
