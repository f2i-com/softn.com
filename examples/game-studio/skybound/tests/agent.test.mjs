import test from 'node:test'
import assert from 'node:assert/strict'
import {createGameSession,gameStateHash} from '@softn/game'
import {createHooks} from '../src/game.ts'
import driftwood from '../projects/Driftwood.game.json' with {type:'json'}
import bellspire from '../projects/Bellspire.game.json' with {type:'json'}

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
