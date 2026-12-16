import {test} from 'node:test'
import assert from 'node:assert/strict'
import {initial,validate} from '../src/save.ts'
import {sequence,parts,targets,use} from '../src/rules.ts'
import {crossed,launch,fly,reset} from '../src/flight.ts'
import {height} from '../src/ground.ts'
function lake(){
 const s=initial()
 for(const id in parts)use(s,id)
 use(s,'hull');use(s,'quay_helm')
 return validate({...s,currentLevel:'bellspire',checkpoint:'ridgeDock'})
}
test('any pickup order, duplicates and premature repairs',()=>{
 const ids=Object.keys(parts)
 for(const a of ids)for(const b of ids)if(b!==a){
   const s=initial()
   for(const id of [a,b,ids.find(id=>id!==a&&id!==b)]){
     use(s,'hull');assert.ok(!s.repaired)
     use(s,id);use(s,id)
     assert.ok(!targets(s).includes(id))
   }
   assert.equal(s.parts,7)
   use(s,'hull');use(s,'hull');use(s,'oren')
   assert.ok(s.repaired&&s.hasChart&&s.parts===7)
   assert.deepEqual(validate(JSON.parse(JSON.stringify(s))),s)
 }
})
test('all 27 bell triples, resets, solved latch and returning home',()=>{
 for(const a of sequence)for(const b of sequence)for(const c of sequence){
   const s=lake()
   use(s,'beacon_lens');assert.ok(!s.beaconLit)
   for(const id of [a,b,c])use(s,id)
   assert.equal(s.bellStep===3,[a,b,c].join()===sequence.join())
 }
 const s=lake()
 use(s,sequence[0]);use(s,'practice_bell');assert.equal(s.bellStep,1)
 use(s,sequence[2]);assert.equal(s.bellStep,0)
 for(const id of sequence)use(s,id)
 use(s,sequence[0]);use(s,'beacon_lens');use(s,'beacon_lens')
 use(s,'harbour_bell');assert.ok(!s.finished)
 const home=validate({...s,currentLevel:'home',checkpoint:'homecoming'})
 use(home,'harbour_bell');use(home,'harbour_bell')
 assert.ok(validate(home).finished)
})
test('gate planes count forward segments only, including boundary and skipped frames',()=>{
 const g={x:0,y:18,z:-80},a={...g,z:-53},b={...g,z:-85}
 assert.ok(crossed(a,b,g,-1))
 assert.ok(!crossed(b,a,g,-1))
 assert.ok(!crossed(g,b,g,-1))
 assert.ok(!crossed({...a,x:12.01},{...b,x:12.01},g,-1))
 assert.ok(crossed({...a,x:12},{...b,x:12},g,-1))
 const f=launch({x:0,y:18,z:0},[g,{...g,z:-10}],-1)
 fly(f,.1,1,1,1,true);assert.equal(f.z,0)
 fly(f,.1,0,0,0,true)
 for(let i=0;i<85;i++)fly(f,1/15,0,1,0,true)
 assert.equal(f.next,1)
 reset(f);assert.equal(f.speed,0);assert.equal(f.next,1)
})
test('both assisted routes, maximum throttle at 15 fps',()=>{
 for(const dir of [-1,1]){
   const gates=(dir<0?[[12,10,-80],[-12,24,-185],[18,16,-300]]:[[-15,13,93],[6,19,188]]).map(([x,y,z])=>({x,y,z}))
   const f=launch({x:0,y:dir<0?2:3,z:dir<0?0:23},gates,dir)
   fly(f,.01,0,0,0,true)
   for(let i=0;i<450;i++)fly(f,1/15,0,1,0,true)
   assert.equal(f.next,gates.length)
 }
})
test('bridge, stair lock and safe spawns',()=>{
 assert.equal(height(false,0,14,false),2)
 assert.equal(height(true,0,18,false),3)
 assert.ok(height(true,3,5,true)<0)
 assert.ok(height(true,0,-20,false)<0)
 assert.equal(height(true,0,-20,true),7)
})
