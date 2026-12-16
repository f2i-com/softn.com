import type {Game} from '@softn/game'

// State local to this ZIPP scene. Change clips on edges only, allowing
// Studio to sample the current one at the project's animation LOD.
let run=-1, rig:Game|undefined, wasRepaired:boolean|undefined, repairAt=-10
let playing:Record<string,string>={}
const cats:Record<string,string>={
  follow:'Trot',guide:'Trot',sniff:'Sniff',listen:'Listen',idle:'Idle',
  sit:'Sit',aboard:'Sit',curl:'Curl'
}
function play(game:Game,id:string,name:string,speed=1,loop=true){
  const state=name+speed
  if(playing[id]===state)return
  playing[id]=state
  const node=game.project.nodes.find(n=>n.id===id)
  const clip=node?.model?.clips.findIndex(c=>c.name===name)??-1
  if(clip>=0)game.setAnimation(id,{clip,speed,time:0,playing:true,loop})
}

export function ringBell(game:Game,id:string){
  // All five bells share the same Rest, Ring clip pair.
  if(game.animationState(id))game.setAnimation(id,{clip:1,time:0,speed:1,playing:true,loop:false})
}

export function updateActors(game:Game,time:number,walk:number,catMode:string,flight:unknown,repaired:boolean,lit:boolean){
  if(game!==rig||run!==game.runId){
    rig=game
    run=game.runId
    wasRepaired=undefined
    repairAt=-10
    playing={}
  }
  if(repaired&&wasRepaired===false)repairAt=time
  wasRepaired=repaired
  const unfurl=time-repairAt
  play(game,'player',walk>.02?'Stride':'Idle',walk>.8?1.55:1)
  play(game,'sinder',flight?'Sit':cats[catMode]||'Idle',catMode==='guide'?1.45:1)
  play(game,'airship',!repaired?'Moored':unfurl<1.3?'Unfurl':'Sailing',flight?7:1)
  if(lit)play(game,'beacon_lens','Lit')
  const gangway=game.objects.get('gangway')
  if(gangway){
    gangway.visible=repaired&&!flight
    if(gangway.visible)gangway.scale.z=Math.max(.001,Math.min(1,unfurl/1.3))
  }
}
