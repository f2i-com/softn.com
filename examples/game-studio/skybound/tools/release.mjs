// Wrap reviewed evidence and current exports in one distribution. Only the
// explicit list below can ship. Never include browser storage or databases.
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { strict as assert } from 'node:assert'
import { unzipSync, zipSync } from 'fflate'
import { fileURLToPath } from 'node:url'
import { skyboundSource } from './package.mjs'

const root = fileURLToPath(new URL('../', import.meta.url))
const dist = root+'dist/'
const files = {}
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const manifest = JSON.parse(readFileSync(root+'manifest.json'))
function include(path, dir=dist) {
  const bytes = readFileSync(dir+path)
  assert.ok(bytes.length, 'Empty '+path)
  files[path] = bytes
}

for(const name of ['Skybound','Bellspire']) {
  include(name+'.softn')
  assert.equal(hash(files[name+'.softn']), manifest[name].sha256)
}
assert.equal(hash(unzipSync(files['Skybound.softn'])['levels/bellspire.softn']),manifest.Bellspire.sha256)
include('Skybound-Source.zip')
assert.equal(hash(files['Skybound-Source.zip']),hash(skyboundSource()),'Stale source ZIP, run npm run build')
for(const name of ['README.md','PLAN.md','BASELINE.md','REPORT.md','LICENSE','NOTICE','LICENSES.md','manifest.json'])include(name,root)
for(const name of ['Skybound-gameplay.mp4','Skybound-playthrough.webm','Skybound-Compare.html']) include(name)
for(const name of ['title','intro','paw','village-wide','quay','mara','trolley','village','mill','lesson','patch','repair','sail','flight','bellspire','dungeon','feather','sun','lens','restored','clear','return','homecoming','ending','last'])include('screenshots/Skybound-'+name+'.png')
for(const name of ['studio','linked','sinder-target','moved-feather','child-standalone','mobile-cat','mobile-chart','focus-narrow-pause','touch-rise-Driftwood'])include('screenshots/'+name+'.png')
for(const name of ['room-out.webm','room-home.webm','steer.png','return.png','safe-return.png','startup.json','cycles.json','cycles-long.json','gl.json','gpu.json','amd.json','amd-bloom-off.json','amd-chamber.json','offline.json','offline-walk.json','quality.log','offline-ready.png','offline-restored.png','draws.json','loading.json','loading-bellspire.png','loading-home.png','soak.json','touch-flight.json','complete.log','manual.log','grey.log','creator.log','interrupted.log','resume.log','touch-release.log','focus.log','audio-controls.log','audio-unlock.log','skytests.log','workspace.log'])include('evidence/'+name)
const sums = Object.keys(files).sort().map(name=>hash(files[name])+'  '+name+'\n').join('')
writeFileSync(dist+'SHA256SUMS.txt',sums)
include('SHA256SUMS.txt')
const zip = zipSync(files,{ level:0, mtime:new Date(2000,0,1) })
const opened = unzipSync(zip)
for(const [name,bytes] of Object.entries(files))assert.equal(hash(opened[name]),hash(bytes),name)
writeFileSync(dist+'Skybound-Release.zip',zip)
console.log('Skybound-Release.zip',zip.length,'bytes',Object.keys(files).length,'files',hash(zip))
