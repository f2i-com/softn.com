import {test} from 'node:test'
import assert from 'node:assert/strict'
import {saveSlot} from '../src/session.ts'
import {initial} from '../src/save.ts'
import {navigator} from '../src/navigation.ts'
test('save queue commits departure before travel, ignores doubles and keeps departure after interruption',async t=>{
 const old=global.fetch
 t.after(()=>global.fetch=old)
 let record=null,requests=0
 global.fetch=async(url,opts)=>{
  const {expectedRevision,record:s}=JSON.parse(opts.body)
  assert.equal(expectedRevision,record?.revision||0)
  record={...s,revision:expectedRevision+1}
  return Response.json({record})
 }
 const game={time:1,stats:{},travel(id,data){
   assert.equal(record.revision,2)
   assert.equal(JSON.parse(data.record).revision,2)
   requests++;return true
 }}
 const slot=saveSlot(game,false,assert.fail)
 const departure={...initial(),parts:7,checkpoint:'ship',repaired:true,hasChart:true}
 slot.resume(departure)
 slot.commit();slot.commit()
 const to={...departure,currentLevel:'bellspire',checkpoint:'ridgeDock'}
 await Promise.all([slot.travel(to,'travel',assert.fail),slot.travel(to,'travel',assert.fail)])
 assert.equal(requests,1)
 assert.equal(record.currentLevel,'home')
 let failed=0
 const retry=saveSlot({...game,travel:()=>false},false,assert.fail)
 await retry.travel(to,'travel',()=>failed++)
 assert.equal(failed,1)
 global.fetch=async()=>{throw Error('quota')}
 const full=saveSlot(game,false,()=>failed++)
 await full.commit()
 await full.travel(to,'travel',assert.fail)
 assert.equal(failed,2)
 assert.equal(requests,1)
})
test('player cannot cross the void or airship and a separated Sinder catches up',()=>{
 function object(x,z){
  return {position:{x,z,y:2,set(x,y,z){Object.assign(this,{x,y,z})}},rotation:{}}
 }
 const player=object(0,9),cat=object(37,10)
 const nav=navigator({objects:new Map([['sinder',cat],['airship',object(0,0)]]),player,solids:[],time:0,camera:{...object(0,0),lookAt(){}}},false)
 nav.guide('',.1)
 assert.ok(Math.abs(cat.position.x)<1)
 for(let i=0;i<30;i++)nav.move(.1,0,-1,true,false,0,0,false)
 assert.ok(player.position.z>3.6)
 assert.ok(!nav.free(0,-11))
})
