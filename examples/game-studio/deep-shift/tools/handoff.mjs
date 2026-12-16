import { fileURLToPath } from 'node:url'
import { mkdirSync, readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs'
import { zipSync, unzipSync } from 'fflate'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'

process.chdir(fileURLToPath(new URL('../', import.meta.url)))
mkdirSync('dist', { recursive: true })
const files = [
  'DeepShift.game.json',
  'cover.jpg',
  'README.md',
  'REPORT.md',
  'package.json',
  'dist/DeepShift.softn',
]
for (const dir of ['tools', 'tests', 'src', 'backend'])
  for (const name of readdirSync(dir).sort())
    if (/\.(?:js|mjs|sql)$/.test(name)) files.push(dir + '/' + name)
for (const name of readdirSync('tests/android').sort())
  if (/\.(?:mjs|java|xml)$/.test(name)) files.push('tests/android/' + name)
for (const name of [
  'cover',
  'mobile-title',
  'mobile-cut',
  'mobile-victory',
  'mobile-fleet',
  'mobile-routes',
  'android-first-plate',
  'android-fleet',
  'portrait',
  'landscape',
  'landscape-confirm',
  'editor',
  'yard',
  'first-cut',
  'first-load',
  'first-plate',
  'routes',
  'generator',
  'convoy',
  'resonance',
  'bypass',
  'countdown',
  'results',
  'lean',
  'last-shipment',
  'quiet-result',
  'free-play',
  'seed-card',
  'portrait-fleet',
  'landscape-map',
  'profile-gpu',
  'profile-delivery',
]) {
  const path = 'dist/' + name + '.png'
  if (existsSync(path)) files.push(path)
}
for (const name of [
  'unit.txt',
  'android.txt',
  'layout.txt',
  'mobile.txt',
  'profile-android-mobile.json',
  'profile-android-full.json',
  'roundtrip.txt',
  'final-web.txt',
  'final-saves.txt',
  'input.txt',
  'audio.txt',
  'audio-verify.txt',
  'profile-android-initial.json',
  'sizes.txt',
  'profile-baseline.json',
  'profile-gl.json',
  'profile-gpu.json',
  'profile-gpu-phone.json',
  'profile-delivery.json',
]) {
  const path = 'dist/' + name
  if (existsSync(path)) files.push(path)
}
const entries = Object.fromEntries(files.map((f) => ['deep-shift/' + f, readFileSync(f)]))
const bytes = zipSync(entries, { level: 6 })
const path = 'dist/DeepShift-Complete.zip'
writeFileSync(path, bytes)
const copy = unzipSync(readFileSync(path))
for (const [file, bytes] of Object.entries(entries)) assert.ok(bytes.equals(copy[file]), file)
console.log(
  path,
  files.length,
  'files',
  bytes.length,
  createHash('sha256').update(bytes).digest('hex'),
)
