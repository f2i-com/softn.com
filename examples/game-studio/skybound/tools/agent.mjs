// Local, disposable test copies. Leave the authoring files, API and human journal alone.
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'
import { unzipSync } from 'fflate'
import { root, studio } from './studio.mjs'

const out = fileURLToPath(new URL('../../../../.cache/agent-check/', import.meta.url))
const script = await build({
  absWorkingDir:root, entryPoints:['src/game.ts'], bundle:true, write:false,
  format:'esm', target:'es2020', legalComments:'none',
})
await mkdir(out,{recursive:true})
await studio(async ({bundleGame,embeddedLevel})=>{
  let child
  for(const island of ['Bellspire','Driftwood']){
    const bytes=await readFile(root+'projects/'+island+'.game.json')
    const project=JSON.parse(bytes)
    // saveSlot uses sessionOnly in this local edition, even in rendered play.
    delete project.backend
    delete project.sounds
    project.agent=true
    project.code=script.outputFiles[0].text
    project.language='js'
    if(child)project.levels=[embeddedLevel('bellspire',child)]
    const bundle=bundleGame(project)
    const files=unzipSync(bundle)
    const manifest=JSON.parse(new TextDecoder().decode(files['manifest.json']))
    if(!manifest.agent || manifest.backend || Object.keys(files).some(key=>/^(backend|xdb)\//.test(key)))
      throw new Error('Unsafe agent archive.')
    const name=child?'Skybound':'Bellspire'
    await writeFile(out+name+'.softn',bundle)
    console.log(name,{source:createHash('sha256').update(bytes).digest('hex'),
      archive:createHash('sha256').update(bundle).digest('hex'),bytes:bundle.length})
    child=bundle
  }
})
