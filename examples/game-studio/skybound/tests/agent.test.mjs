import test from 'node:test'
import assert from 'node:assert/strict'
import {createGameSession,gameStateHash} from '@softn/game'
import {strFromU8,unzipSync} from 'fflate'
import {createHooks} from '../src/game.ts'
import {saveSlot} from '../src/session.ts'
import {skyboundBackend} from '../tools/backend.mjs'
import driftwood from '../projects/Driftwood.game.json' with {type:'json'}
import bellspire from '../projects/Bellspire.game.json' with {type:'json'}

test('both editable islands carry the hooks and the parent retains the only ZIPP journal',()=>{
  const linked=unzipSync(Buffer.from(driftwood.levels[0].bundle,'base64'))
  const manifest=JSON.parse(strFromU8(linked['manifest.json']))
  assert.equal(manifest.agent.mode,'headless')
  assert.equal(manifest.backend,undefined)
  assert.equal(bellspire.backend,undefined)
  const journal=skyboundBackend()
  assert.equal(driftwood.backend.language,journal.language)
  assert.equal(driftwood.backend.code,journal.code)
  assert.equal(driftwood.backend.schema.replaceAll('\r\n','\n'),journal.schema.replaceAll('\r\n','\n'))
  for(const project of [driftwood,bellspire]){
    assert.equal(project.agent,true)
    assert.ok(project.sounds.meow && project.sounds.repair && project.sounds.tower)
    assert.ok(project.code.includes('createHooks'))
    assert.ok(project.code===strFromU8(linked['game.js']))
  }
})

test('opt-in alone does not put a human save slot into session-only mode',async t=>{
  const fetch=t.mock.method(globalThis,'fetch',async(path,options)=>{
    assert.equal(path,'/api/save')
    const {record}=JSON.parse(options.body)
    return Response.json({record:{...record,revision:record.revision+1}})
  })
  for(const headless of [true,false]){
    const slot=saveSlot({stats:{},project:driftwood,headless,time:0},false,assert.fail)
    await slot.commit()
    assert.equal(slot.local,headless)
    assert.equal(fetch.mock.callCount(),headless?0:1)
    assert.equal(slot.data.revision,headless?0:1)
  }
})

test('isolated Driftwood uses real navigation, hint, dialogue and repair part rules', async t=>{
  const net=t.mock.method(globalThis,'fetch',()=>{throw Error('Unexpected network or backend access')})
  const session=createGameSession(driftwood,createHooks,{mode:'headless',clock:'manual',seed:42})
  t.after(()=>session.dispose())
  await session.ready
  const use=target=>session.perform('game.interact',{target})
  const initial=session.observe()
  assert.equal(initial.publicState.activity,'intro')
  await use('skip')
  await assert.rejects(use('mara'),{code:'NOT_AVAILABLE'})
  assert.equal((await use('sinder')).state.publicState.hints,1)
  await assert.rejects(use('sinder'),{code:'NOT_AVAILABLE'})
  await session.advance(54,['right'])
  const arrival=await session.advance(100,['forward'])
  assert.ok(Math.abs(arrival.state.player.position[0]-4.05)<.0001)
  assert.ok(Math.abs(arrival.state.player.position[2]-6.5)<.0001)
  assert.equal((await use('mara')).state.publicState.activity,'dialogue')
  await assert.rejects(session.advance(1),{code:'NOT_READY'})
  await use('continue')
  await session.advance(103,['right'])
  await session.advance(40,['forward'])
  assert.deepEqual((await use('repair_coil_a')).state.publicState.parts,['repair_coil_a'])
  await assert.rejects(use('repair_coil_a'),{code:'NOT_AVAILABLE'})
  assert.equal(gameStateHash(await session.reset(42)),gameStateHash(initial))
  assert.equal(net.mock.callCount(),0)
})

test('standalone Bellspire starts on the ridge and responds without a graphics context',async t=>{
  const session=createGameSession(bellspire,createHooks,{mode:'headless',clock:'manual'})
  t.after(()=>session.dispose())
  await session.ready
  const start=session.observe()
  assert.equal(start.publicState.repaired,true)
  const result=await session.advance(60,['forward'])
  assert.equal(result.ticksApplied,60)
  assert.ok(result.state.player.position[2]<start.player.position[2])
})

test('the isolated campaign flies to Bellspire, lights the beacon and returns home',async t=>{
  const net=t.mock.method(globalThis,'fetch',()=>{throw Error('Unexpected journal access')})
  let session,transition
  t.after(()=>session?.dispose())
  async function start(id,state){
    session?.dispose()
    transition=undefined
    const campaign={id,state,levels:[{id:'bellspire',name:'Bellspire'}],
      open(id,state){transition={id,state}}}
    session=createGameSession(id==='home'?driftwood:bellspire,
      ()=>({...createHooks(),session:campaign}),{mode:'headless',clock:'manual',seed:42})
    assert.ok(await session.ready)
    assert.equal(session.observe().scene,id)
  }
  const use=target=>session.perform('game.interact',{target})
  // Follow the same waypoints as tests/walk.mjs using only reported player
  // positions and directional keys. A blocked path fails after eight moves.
  async function walk(...points){
    for(const [x,z] of points){
      for(let i=0;;i++){
        const [px,,pz]=session.observe().player.position,dx=x-px,dz=z-pz
        if(Math.hypot(dx,dz)<.22)break
        assert.ok(i<8,'Blocked walking from '+[px,pz]+' towards '+[x,z])
        const keys=[]
        if(Math.abs(dx)>.14)keys.push(dx>0?'right':'left')
        if(Math.abs(dz)>.14)keys.push(dz>0?'backward':'forward')
        const distance=keys.length===2?Math.SQRT2*Math.min(Math.abs(dx),Math.abs(dz)):Math.max(Math.abs(dx),Math.abs(dz))
        await session.advance(Math.min(600,Math.round(distance*60/driftwood.speed)),keys)
      }
    }
  }
  async function fly(destination,hoops){
    await use('quay_helm')
    await session.advance(1) // release all keys before engaging the throttle
    for(let i=0;i<5&&!transition;i++)await session.advance(500,['forward'])
    assert.equal(session.observe().publicState.hoops,hoops)
    assert.equal(transition?.id,destination)
    await start(destination,transition.state)
  }
  await start('home')
  await use('skip')
  await walk([4,6],[12,4])
  await use('repair_coil_a')
  await walk([19,3],[25,-3],[35,-10],[35,-19.4])
  await use('repair_coil_b')
  await walk([36,-7],[27,-2],[19,3],[5,7],[-7,7],[-14,5],[-16,1],[-19,-7])
  await use('practice_bell')
  await walk([-22,-9])
  await use('repair_patch')
  await walk([-19,1],[-10,5.5],[1.5,5.3])
  await use('hull')
  await use('skip')
  await walk([-3,5],[-4.7,3])
  await use('oren')
  await use('continue')
  await walk([-2.2,4.25])
  await fly('bellspire',3)
  assert.equal(session.observe().publicState.parts.length,3)
  await walk([0,-5],[-4.8,-9])
  await use('bell_arch')
  await walk([-3.1,-12.8],[0,-14])
  await use('bell_feather')
  await walk([3.9,-12.1],[4.7,-11.25])
  await use('bell_sun')
  await walk([3,-12.8],[1.2,-15.7],[1.2,-19],[0,-25])
  await use('beacon_lens')
  await use('skip')
  await walk([1.2,-19],[1.2,-13.6],[0,-13.6],[-3,-11],[-1.3,-7],[0,-4],[0,14],[-2,19.65])
  await fly('home',2)
  assert.equal(session.observe().publicState.beaconLit,true)
  await walk([-6,10])
  await use('harbour_bell')
  await use('skip')
  assert.equal(session.observe().publicState.finished,true)
  assert.equal(net.mock.callCount(),0)
})
