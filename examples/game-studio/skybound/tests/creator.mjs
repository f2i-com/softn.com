// Real editor-only changes to a clean copy, followed by a normal gameplay
// run through the new parent archive. Outputs never replace authored files.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdirSync,readFileSync} from 'node:fs'
import {chromium} from 'playwright'
import {unzipSync,strFromU8} from 'fflate'
import {root,dist} from '../tools/studio.mjs'

const originals=process.argv.includes('--grey')?dist+'grey/':root+'projects/'
const out=dist+'creator/'
mkdirSync(out,{recursive:true})
const files=['Bellspire.game.json','Driftwood.game.json']
const digest=bytes=>createHash('sha256').update(bytes).digest('hex')
const sources=()=>files.map(file=>digest(readFileSync(originals+file)))
const hashes=sources()
const browser=await chromium.launch({channel:'chromium'})
const page=await browser.newPage({viewport:{width:1440,height:890}})
const button=name=>page.getByRole('button',{name,exact:true})
const click=name=>button(name).click()
async function choose(name,path){
  const pending=page.waitForEvent('filechooser')
  await click(name)
  await (await pending).setFiles(path)
}
async function load(index){
  await click('Project menu')
  await choose('Open project',originals+files[index])
  const project=JSON.parse(readFileSync(originals+files[index],'utf8'))
  await button('Project menu').filter({hasText:project.name}).waitFor()
}
async function download(buttonName,file){
  const pending=page.waitForEvent('download')
  await click(buttonName)
  await (await pending).saveAs(out+file)
  return readFileSync(out+file)
}
const position=scene=>scene.nodes.find(n=>n.id==='bell_feather').position
async function screenshot(name){await page.screenshot({path:out+name+'.png'})}
try{
  await page.goto(process.env.EDITOR||'http://localhost:5173/game/')
  await load(0)
  await page.getByLabel('Search objects').fill('bell_feather')
  await page.locator('button.node[title="bell_feather"]').dblclick()
  const x=page.getByLabel('Position X',{exact:true})
  assert.equal(await x.inputValue(),'0')
  await x.fill('2')
  await x.press('Enter')
  await page.waitForTimeout(400)
  await screenshot('studio')
  await click('Project menu')
  const copy=JSON.parse((await download(/^Save project/,'Bellspire.game.json')).toString())
  assert.deepEqual(position(copy),[2,3,-15])
  const child=await download('Export','Bellspire.softn')
  const projected=JSON.parse(strFromU8(unzipSync(child)['scene.json']))
  assert.deepEqual(position(projected),position(copy))
  await load(1)
  await click('Scene settings')
  await page.locator('summary').filter({hasText:'Linked levels'}).click()
  await click('Remove level bellspire')
  await page.getByLabel('Level ID',{exact:true}).fill('bellspire')
  await choose('Embed .softn',out+'Bellspire.softn')
  await button('Remove level bellspire').waitFor()
  assert.equal(await page.getByLabel('Show Levels menu').isChecked(),false)
  await screenshot('linked')
  await click('Project menu')
  await download(/^Save project/,'Driftwood.game.json')
  const home=await download('Export','Skybound.softn')
  assert.equal(digest(unzipSync(home)['levels/bellspire.softn']),digest(child))
  assert.deepEqual(sources(),hashes)
  console.log('Moved bell_feather to',position(projected),'and re-embedded child',digest(child))
}catch(e){
  await screenshot('studio-failure')
  throw e
}finally{
  await browser.close()
}
if(!process.argv.includes('--editor-only')){
  execFileSync(process.execPath,[root+'tests/walk.mjs','creator/Skybound'],{stdio:'inherit'})
}
