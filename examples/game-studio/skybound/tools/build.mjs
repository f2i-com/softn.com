import {createProject,makeNode,validateProject,createPrefab} from '@softn/game'
import {build} from 'esbuild'
import {unzipSync} from 'fflate'
import {createHash} from 'node:crypto'
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs'
import {join,relative,resolve} from 'node:path'
import {fileURLToPath} from 'node:url'
import {root,dist,studio} from './studio.mjs'
import {soundBank} from './sound.mjs'
import {skyboundBackend} from './backend.mjs'
import {names,parts} from '../src/rules.ts'
import {height} from '../src/ground.ts'
const direct=process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)
const grey=direct&&process.argv.includes('--grey')
const generate=grey||direct&&process.argv.includes('--author')
const checksum=bytes=>createHash('sha256').update(bytes).digest('hex')
const home={player:[0,14],sinder:[1,13],airship:[0,0],washer:[0,12],
 mara:[4,5],tavi:[-16,0],oren:[-4,2],repair_coil_a:[12,3],repair_coil_b:[34,-20],repair_patch:[-22,-10],
 practice_bell:[-19,-8],quay_helm:[-2,3],hull:[1.5,4],harbour_bell:[-6,9],
 hoop1:[12,-80,10],hoop2:[-12,-185,24],hoop3:[18,-300,16]}
const child={player:[0,15.6],sinder:[1,15],airship:[0,23],quay_helm:[-2,21],
 practice_bell:[-3,-6],bell_arch:[-5,-10],bell_feather:[0,-15],bell_sun:[5,-10],beacon_lens:[0,-26],
 hoop1:[-15,93,13],hoop2:[6,188,19]}
async function author(bell){
 const scene=createProject(bell?'Bellspire':'Skybound — The Shattered Isles')
 scene.camera={position:[-9,8,21],target:[0,4,0],fov:55}
 scene.radius=450
 scene.speed=4.5
 const {buildWorld}=await import(grey?'./blockout.ts':'./world.ts')
 await buildWorld(scene,bell)
 for(const [id,[x,z,y]] of Object.entries(bell?child:home)){
   const type=id==='airship'?'box':id==='player'?'fox':id==='sinder'?'sphere':'cylinder'
   const scale=!grey?[1,1,1]:id==='airship'?[3,2,6]:id==='sinder'?[.5,.7,.5]:[1,1,1]
   const position=[x,y??height(bell,x,z,true),z]
   scene.nodes.push(makeNode(type,id,{role:id==='player'?'player':'scenery',name:names[id]||id,
    position,scale,rotation:[0,id==='airship'&&bell||id==='player'?180:0,0],resident:true,
    color:id==='sinder'?'#232231':id==='player'?'#d04631':id==='airship'?'#9b522f':'#ffb42c'}))
 }
 if(!grey){
   ;(await import('./skylight.ts')).skylight(scene,bell)
   scene.sounds=soundBank()
   await (await import('./actors.ts')).dressActors(scene,bell)
   ;(await import('./shots.ts')).props(scene,bell)
   for(const node of scene.nodes)if(['dock','bridge','bell_chamber','lighthouse','wildflowers'].includes(node.id))node.resident=true
   const library=scene.prefabs??=[]
   mkdirSync(root+'assets',{recursive:true})
   for(const id of ['player','sinder','airship','hoop1','dock','lantern','bell_feather','harbour_bell']){
     const n=scene.nodes.find(n=>n.id===id)
     if(!n)continue
     const template=createPrefab(names[id]||id,[n],id)
     library.push(template)
     n.prefab={template:id,source:template.nodes[0].id,instance:id}
     writeFileSync(root+'assets/'+(bell?'ridge-':'')+id+'.prefab.json',JSON.stringify(template))
   }
 }
 return scene
}
// Supplying an output directory rebuilds the same archives from the edited
// scenes, with all generated files (including project copies) kept there.
export async function buildCampaign(output){
 if(output!==undefined&&(!output||!relative(root,output)))throw Error('Choose a separate output directory')
 const out=output?resolve(output):dist
 const projectDir=grey?dist+'grey/':root+'projects/'
 const projectOut=output?join(out,'projects'):projectDir
 mkdirSync(projectOut,{recursive:true})
 const script=await build({entryPoints:[root+'src/game.ts'],bundle:true,format:'esm',target:'es2020',write:false,
   define:{GREY:String(grey)},legalComments:'none',absWorkingDir:root})
 const code=script.outputFiles[0].text
 if(code.length>100000)throw Error('Hook size '+code.length)
 const manifest={}
 await studio(async({bundleGame,embeddedLevel})=>{
 let linked
 for(const bell of [true,false]){
   const file=(bell?'Bellspire':'Driftwood')+'.game.json'
   const scene=generate?await author(bell):JSON.parse(readFileSync(join(projectDir,file)))
   scene.code=code
   scene.language='js'
   scene.agent=true
   if(!bell){
     scene.backend=skyboundBackend()
     scene.levels=[embeddedLevel('bellspire',linked)]
     scene.levelMenu=false
   }
   const label=bell?'Bellspire':'Skybound'
   const fail=s=>{throw Error(label+' — '+s)}
   for(const id of Object.keys(bell?child:home)){
     const node=scene.nodes.find(n=>n.id===id)
     if(!node)fail('Missing '+id)
     if(id==='player'&&(node.role!=='player'||Math.abs(height(bell,node.position[0],node.position[2],false)-node.position[1])>.3))fail('Unsafe spawn')
   }
   if(Object.values(parts).sort().join()!=='1,2,4')fail('Pickup bits')
   if(bell&&(scene.levels?.length||scene.backend))fail('Child has links or backend')
   if(scene.nodes.filter(n=>n.role==='player').length!==1)fail('Expected exactly one Player')
   for(const id of bell?['stair0','stair1','stair2']:['mill']){
     if(!scene.nodes.some(n=>n.id===id))fail('Missing '+id)
   }
   if(!grey){
     for(const id of ['dock','lantern','supply','beam','destination',...(bell?['bell_chamber','bridge']:['lens_case','loom'])]){
       if(!scene.nodes.some(n=>n.id===id))fail('Missing '+id)
     }
     for(const id of Object.keys(soundBank()))if(!scene.sounds?.[id])fail('Missing audio '+id)
   }
   const project=validateProject(scene)
   const bytes=bundleGame(project)
   const files=unzipSync(bytes)
   const declaration=JSON.parse(new TextDecoder().decode(files['manifest.json']))
   if(declaration.agent?.mode!=='headless')fail('Missing isolated simulation opt-in')
   if(!bell&&declaration.agent.backend!=='temporary')fail('Missing isolated journal policy')
   if(!bell&&(!files[declaration.backend?.entry]||!files[declaration.databases?.[0]?.seedSql]))fail('Missing campaign journal')
   if(!bell&&checksum(files['levels/bellspire.softn'])!==checksum(linked))fail('Child mismatch')
   const packed=JSON.parse(new TextDecoder().decode(files['scene.json']))
   const residents=[...packed.nodes]
   for(const cell of packed.worldCells||[]){
     const path='world/'+cell.x+'_'+cell.z+'.json'
     if(!files[path])fail('Missing '+path)
     residents.push(...JSON.parse(new TextDecoder().decode(files[path])))
   }
   for(const n of residents)if(n.model&&!files['models/'+(n.model.archiveId??n.id)+'.gltf'])fail('Missing model '+n.id)
   if(!bell){
     const levels=JSON.parse(new TextDecoder().decode(files['studio-levels.json']))
     if(levels.id!=='home'||levels.menu!==false||levels.levels.length!==1||levels.levels[0].id!=='bellspire')fail('Invalid link')
   }
   if(bell)linked=bytes
   if(files['scene.json'].length>16*1024*1024)fail('Scene too large')
   const archive=join(out,(grey?'Grey-':'')+label+'.softn')
   writeFileSync(archive,bytes)
   writeFileSync(join(projectOut,file),JSON.stringify(project,null,2)+'\n')
   manifest[label]={bytes:bytes.length,sha256:checksum(bytes),nodes:project.nodes.length,script:code.length}
 }
 })
 writeFileSync(join(output||grey?out:root,'manifest.json'),JSON.stringify(manifest,null,2)+'\n')
 return manifest
}
if(direct)console.log(await buildCampaign())
