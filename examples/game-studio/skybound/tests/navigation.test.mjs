import test from 'node:test'
import assert from 'node:assert/strict'
import {navigator,distance} from '../src/navigation.ts'
import {height} from '../src/ground.ts'

function mock(x,z,bell=false){
  function body(x,z) {
    return {visible:true,position:{x,z,y:height(bell,x,z,true),set(x,y,z){Object.assign(this,{x,y,z})}},
      rotation:{y:0},scale:{x:1,y:1,z:1}}
  }
  const player=body(x,z),cat=body(x+1,z),camera={...body(0,0),lookAt(){}}
  const ship=body(0,bell?23:0),house=body(24,9)
  house.rotation.y=206*Math.PI/180
  const objects=new Map([['sinder',cat],['airship',ship],['cottage_7',house],['mara',body(4,5)],
    ['bell_arch',body(-5,-10)],['beacon_lens',body(0,-26)]])
  const nav=navigator({player,camera,objects,time:0,solids:bell?[]:[{id:'cottage_7'}]},bell)
  const move=(x,z)=>nav.move(.05,x,z,false,false,0,0,false)
  return {nav,move,objects,p:player.position,c:cat.position,camera:camera.position,house}
}

test('bearing follows the orbit and resets on a checkpoint',()=>{
  const {nav}=mock(0,14)
  const north={x:0,z:0}
  assert.equal(nav.bearing(north),'↑')
  nav.move(.05,0,0,false,true,Math.PI/2,0,false)
  assert.equal(nav.bearing(north),'→')
  nav.reset()
  assert.equal(nav.bearing(north),'↑')
})
test('Mara and the arch stop movement but preserve their own prompts',()=>{
  for(const child of [false,true]){
    const id=child?'bell_arch':'mara'
    const {nav,objects,p,move}=mock(child?-5:4,child?-7:7,child)
    const point=objects.get(id).position
    for(let i=0;i<20;i++)move(0,-1)
    assert.ok(distance(p,point)>.58)
    assert.ok(distance(p,point)<2.2)
    assert.ok(nav.sight(p,point))
    assert.equal(nav.free(point.x,point.z),false)
  }
})
test('a glancing collision slides past the bell instead of pinning the courier',()=>{
  const {p,move}=mock(-4.4,-9.5,true)
  for(let i=0;i<16;i++)move(0,-1)
  assert.ok(p.z< -12)
})
test('arm obstruction at the eaves clears when the camera leaves and at reset',()=>{
  const {nav,house,move,p,camera}=mock(24.4,5.4)
  move(0,0)
  assert.equal(house.visible,false)
  assert.ok(distance(camera,p)>2)
  nav.reset()
  assert.equal(house.visible,true)
  move(0,0)
  for(let i=0;i<30;i++)move(0,-1)
  assert.equal(house.visible,true)
})
test('a compressed arm stays above the head, a returning cat settles in sight',()=>{
  const {nav,camera,c,p,move}=mock(0,18,true)
  move(0,0)
  assert.ok(camera.y-p.y>2.1)
  c.set(0,3,19.6)
  for(let i=0;i<80;i++)nav.guide('',.05)
  assert.equal(nav.guide('',.05),'sit')
  assert.ok(c.z<p.z+1)
  assert.ok(distance(p,c)<1.81)
})
test('guiding Sinder catches up when trailing but waits ahead of the courier',()=>{
  const {nav,c}=mock(-2,5,true)
  c.set(-1,3,12)
  assert.equal(nav.guide('bell_arch',.08),'guide')
  assert.ok(c.z<12)
  c.set(-1,3,-2)
  assert.equal(nav.guide('bell_arch',.08),'sniff')
  assert.equal(c.z,-2)
})
test('the lantern room floor starts at the near edge of the lens deck',()=>{
  const {nav,c,move}=mock(0,-24,true)
  assert.equal(nav.floor(0,-19),-100)
  nav.unlock(true)
  assert.equal(nav.floor(0,-19),6)
  for(let z=-21;z>=-26;z-=.25)assert.equal(nav.floor(0,z),8)
  c.set(0,3,-22.5)
  move(0,0)
  nav.guide('',.05)
  assert.ok(c.y>=8)
})
