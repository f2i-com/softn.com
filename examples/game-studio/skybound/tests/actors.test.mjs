import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createProject,makeNode,inspectModel,validateProject,createPrefab,instantiatePrefab} from '@softn/game'
import {dressActors} from '../tools/actors.ts'
import {updateActors,ringBell} from '../src/actors.ts'

function scene(bell){
  const p=createProject(bell?'Bellspire':'Driftwood')
  const ids=['player','sinder','airship','quay_helm','practice_bell','hoop1','hoop2',
    ...(bell?['bell_arch','bell_feather','bell_sun','beacon_lens']:
      ['mara','tavi','oren','hoop3','harbour_bell','washer','hull','repair_patch','repair_coil_a','repair_coil_b'])]
  p.nodes=ids.map((id,i)=>makeNode('box',id,{position:[i,i/10,-i],role:id==='player'?'player':'scenery'}))
  dressActors(p,bell)
  return validateProject(p)
}

test('Studio can read all original actor models and clips, and dressing keeps editable positions',async()=>{
  // Node 24 lacks the browser progress event used by the glTF reader.
  const previous=globalThis.ProgressEvent
  globalThis.ProgressEvent??=class ProgressEvent extends Event {}
  try{
    const checked=new Set()
    for(const bell of [false,true]){
      const p=scene(bell)
      for(const [i,n] of p.nodes.entries()){
        if(n.id!=='gangway')assert.deepEqual(n.position,[i,i/10,-i])
        assert.equal(n.kind,'gltf')
        if(checked.has(n.model.source))continue
        checked.add(n.model.source)
        const model=await inspectModel(n.model.source)
        assert.deepEqual(model.clips.map(c=>c.name),n.model.clips.map(c=>c.name))
        model.size.forEach((v,k)=>assert.ok(Math.abs(v-n.model.size[k])<.001,n.id))
        model.clips.forEach((c,k)=>assert.ok(Math.abs(c.duration-n.model.clips[k].duration)<.001,n.id))
      }
    }
  }finally{
    if(previous)globalThis.ProgressEvent=previous
    else delete globalThis.ProgressEvent
  }
})

test('a second courier prefab keeps its clips and cannot replace the active player',()=>{
  const p=scene(false)
  const player=p.nodes.find(n=>n.id==='player')
  const [copy]=instantiatePrefab(p,createPrefab('Courier',[player]),[1,2,3])
  assert.equal(copy.role,'scenery')
  assert.deepEqual(copy.model.clips.map(c=>c.name),['Idle','Stride'])
  assert.deepEqual(copy.position,[1,2,3])
  assert.notEqual(copy.id,player.id)
})

test('Sinder, boarding, repair, bells and lens choose working clips on state changes',()=>{
  const played={}
  let calls=0
  const game={
    project:scene(false),runId:1,objects:new Map([['gangway',{scale:{}}]]),
    animationState:id=>game.project.nodes.find(n=>n.id===id).animation,
    setAnimation(id,settings){
      calls++
      const asset=game.project.nodes.find(n=>n.id===id).model
      played[id]=asset.clips[settings.clip].name
    }
  }
  updateActors(game,0,0,'idle',false,false,false)
  assert.equal(played.airship,'Moored')
  assert.equal(game.objects.get('gangway').visible,false)
  const initial=calls
  updateActors(game,.1,0,'idle',false,false,false)
  assert.equal(calls,initial)
  updateActors(game,1,.65,'follow',false,true,false)
  assert.equal(played.player,'Stride')
  assert.equal(played.sinder,'Trot')
  assert.equal(played.airship,'Unfurl')
  updateActors(game,2.4,0,'sniff',false,true,false)
  assert.equal(game.objects.get('gangway').visible,true)
  assert.equal(played.airship,'Sailing')
  assert.equal(played.sinder,'Sniff')
  updateActors(game,3,0,'aboard',true,true,false)
  assert.equal(played.sinder,'Sit')
  assert.equal(game.objects.get('gangway').visible,false)
  game.runId++
  game.project=scene(true)
  updateActors(game,0,0,'listen',false,true,false)
  assert.equal(played.sinder,'Listen')
  assert.equal(played.airship,'Sailing')
  ringBell(game,'bell_feather')
  assert.equal(played.bell_feather,'Ring')
  updateActors(game,1,0,'curl',false,true,true)
  assert.equal(played.beacon_lens,'Lit')
  assert.equal(played.sinder,'Curl')
})
