import { studioRenderSettings } from '@softn/game'
// Test-only scene injection. Start with a shift reached via ordinary commands.
// Reuse Studio's exported runtime and scene. Never change the player's archive.
import { chromium } from 'playwright'
import { build } from 'esbuild'
import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { unzipSync, zipSync, strToU8 } from 'fflate'
import { keepShadowRoots, clickIn, textIn } from '../../../../e2e/helpers/container.ts'
import { large } from './large.mjs'
import assert from 'node:assert/strict'
import os from 'node:os'
process.chdir(fileURLToPath(new URL('../', import.meta.url)))
const args = process.argv.slice(2),
  gl = args.includes('--gl'),
  phone = args.includes('--phone')
const run = Number(process.env.SECONDS || 60)
const scene = large()
scene.settings.low = args.includes('--low')
const archive = unzipSync(readFileSync('dist/DeepShift.softn'))
const src = readFileSync('src/game.js', 'utf8')
const hook = src.match(/function open\(key\)\s*\{/)?.[0]
assert.ok(src.includes(hook))
const script =
  src.replace(
    hook,
    hook +
      `
  if(key==='start'){
    if(${args.includes('--full')})phoneFull=true
    begin(restore(${JSON.stringify(scene)}))
    cam.focus(367,Math.max(57,81*window.innerHeight/window.innerWidth))
    live=true
    return
  }`,
  ) +
  `
let live=false,elapsed=-2500,samples=[]
export function frameTiming(m){
  if(!live)return
  elapsed+=m.interval
  if(elapsed<0)return
  samples.push([m.interval,m.update,m.submit])
  if(elapsed>=${run * 1000}){
    live=false
    const stats=[0,1,2].map(idx=>{
      const a=samples.map(row=>row[idx]).sort((x,y)=>x-y)
      return [a[Math.floor(a.length*.5)],a[Math.floor(a.length*.95)],a[a.length-1]]
    })
    document.getElementById('message').textContent=JSON.stringify({stats,elapsed,n:samples.length,scale:m.scale,renderer:m.renderer,quality:m.quality})
  }
}`
const js = await build({
  stdin: { contents: script, resolveDir: process.cwd() + '/src' },
  bundle: true,
  format: 'esm',
  target: 'es2020',
  external: ['three'],
  write: false,
  minify: true,
})
archive['game.js'] = js.outputFiles[0].contents
if (gl) {
  const p = JSON.parse(new TextDecoder().decode(archive['scene.json']))
  p.renderer = 'webgl2'
  archive['studio-render.json'] = strToU8(JSON.stringify(studioRenderSettings(p)))
  archive['scene.json'] = strToU8(JSON.stringify(p))
}
if (args.includes('--android')) {
  // The emulator test packages a temporary copy with the exact same fixture.
  // Never write it to the Studio document or to dist/DeepShift.softn.
  process.env.SHIFT_PROFILE = args.includes('--full') ? 'full' : 'mobile'
  globalThis.profileBuffer = zipSync(archive, { level: 1 })
  await import('./android.mjs')
  process.exit(0)
}
const browser = await chromium.launch({
  channel: 'chromium',
  args: [
    '--enable-gpu',
    '--use-angle=d3d11',
    '--ignore-gpu-blocklist',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
    gl ? '--disable-webgpu' : '--enable-unsafe-webgpu',
  ],
})
try {
  const client = await browser.newBrowserCDPSession()
  const gpu = (await client.send('SystemInfo.getInfo')).gpu.auxAttributes.glRenderer
  const viewport = phone ? { width: 800, height: 360 } : { width: 1440, height: 900 }
  const page = await browser.newPage({ viewport, hasTouch: phone })
  await keepShadowRoots(page)
  page.on('pageerror', (e) => console.log(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') console.log(m.text().slice(0, 350))
  })
  await page.goto(process.env.WEB_URL || 'http://localhost:1420/')
  const picker = page.waitForEvent('filechooser')
  await page.getByRole('button', { name: 'Open file', exact: true }).first().click()
  await (
    await picker
  ).setFiles({
    name: 'Profile.softn',
    mimeType: 'application/octet-stream',
    buffer: Buffer.from(zipSync(archive, { level: 1 })),
  })
  const wait = (selector, part, timeout) =>
    page.waitForFunction(
      ([sel, t]) => window.__softnRoots.some((r) => r.querySelector(sel)?.textContent.includes(t)),
      [selector, part],
      { timeout },
    )
  await wait('#ds-opt-start', 'Start', 25000)
  await clickIn(page, '#ds-opt-start')
  await wait('#ds-grid', 'kW', 10000)
  const nick =
    process.env.LABEL ||
    (gl ? 'gl' : 'gpu') + (phone ? '-phone' : '') + (scene.settings.low ? '-low' : '')
  await page.waitForTimeout(950)
  await page.screenshot({ path: 'dist/profile-' + nick + '.png' })
  await wait('#message', 'stats', run * 1000 + 45000)
  const obj = {
    cpu: os.cpus()[0].model,
    gpu,
    viewport,
    version: browser.version(),
    ...JSON.parse(await textIn(page, '#message')),
  }
  if (gl) assert.equal(obj.renderer, 'webgl2')
  console.log(obj)
  writeFileSync('dist/profile-' + nick + '.json', JSON.stringify(obj, null, 2))
} finally {
  await browser.close()
}
