import assert from 'node:assert/strict'
import {test} from 'node:test'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {validEnvironment,validateProject} from '@softn/game'
import {paintedSky} from '../tools/skylight.ts'
import {Paint} from '../tools/paint.ts'

const checksum=b=>createHash('sha256').update(b).digest('hex')

test('the native panoramas contain real highlights and do not split at the meridian',()=>{
  const digests=new Set()
  for(const bell of [false,true]){
    const env=paintedSky(bell)
    assert.ok(validEnvironment(env))
    const pixels=Buffer.from(env.rgbe,'base64')
    assert.equal(pixels.length,512*256*4)
    const value=(x,y)=>{const i=4*(x+512*y);return pixels[i]*2**(pixels[i+3]-136)}
    let peak=0,edge=0
    for(let y=0;y<256;y++){
      edge+=Math.abs(value(0,y)-value(511,y))
      for(let x=0;x<512;x++)peak=Math.max(peak,value(x,y))
    }
    assert.ok(peak>5 && peak<64,'HDR range')
    assert.ok(edge/256<.06,'meridian discontinuity')
    digests.add(checksum(pixels))
  }
  assert.equal(digests.size,2)
})

test('smooth shading stays local to the painted cloud group',()=>{
  const shape=new Paint().box([0,0,0],[1,1,1],'#feebcf')
  shape.face([[0,0,0],[1,0,0],[0,1,0]],'#efffff','smooth')
  shape.face([[0,0,0],[0,1,0],[0,0,1]],'#efffff','smooth')
  const gltf=JSON.parse(shape.model().source)
  const [wood,cloud]=gltf.meshes[0].primitives
  assert.equal(wood.attributes.NORMAL,undefined)
  const attr=gltf.accessors[cloud.attributes.NORMAL]
  const view=gltf.bufferViews[attr.bufferView]
  const buf=Buffer.from(gltf.buffers[0].uri.split(',')[1],'base64')
  assert.equal(attr.count,4)
  for(let i=0;i<attr.count;i++){
    const start=view.byteOffset+i*12
    const n=[0,4,8].map(offset=>buf.readFloatLE(start+offset))
    assert.ok(Math.abs(Math.hypot(...n)-1)<1e-6)
    if(!i)assert.ok(n[0]>.7&&n[2]>.7)
  }
})

test('visual layers are independent of gameplay, and ship wash is hidden on foot',()=>{
  for(const name of ['Driftwood','Bellspire']){
    const p=validateProject(JSON.parse(readFileSync(new URL('../projects/'+name+'.game.json',import.meta.url))))
    const decorative=p.nodes.filter(n=>/^(wake$|cloudbank_|wisp_|shade_)/.test(n.id))
    assert.ok(decorative.length>=22)
    assert.ok(decorative.every(n=>n.role==='scenery'&&!n.body&&n.resident))
    assert.equal(p.nodes.find(n=>n.id==='wake').hidden,true)
    assert.equal(p.nodes.filter(n=>n.role==='player').length,1)
  }
})
