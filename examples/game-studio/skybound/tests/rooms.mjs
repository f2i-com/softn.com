import {createProject,createGameBackend,makeNode,validateProject} from '@softn/game'
import {writeFileSync} from 'node:fs'
import {dist,studio} from '../tools/studio.mjs'
await studio(({bundleGame,embeddedLevel})=>{
  function room(child){
    const p=createProject(child?'Bellspire Lab':'Quay Lab')
    p.background=child?'#375788':'#e8a850'
    p.camera={position:[0,3,7],target:[0,0,0],fov:55}
    p.nodes=[makeNode('box','deck',{scale:[9,.3,10],position:[0,-.5,0]}),
      makeNode('cone','ship',{role:'player',color:'#fe5528',rotation:[-90,0,0],scale:[1,2,1]}),
      makeNode('box','metre',{position:[3,.2,0],color:'#336699'})]
    p.speed=0
    p.code=`const say=t=>document.getElementById('message').textContent=t
let ready=false, busy=false
export function start(g){
 if(g.levelId==='bellspire'){
   if(g.stats.resume){say('Resumed '+g.stats.flag);ready=true;return}
   fetch('/api/save',{method:'POST',body:JSON.stringify({flag:g.stats.flag+1})}).then(r=>r.json()).then(v=>{say('Saved '+v.flag);ready=true})
 }else if(g.previousLevel){say('Home '+g.stats.flag);ready=true}
 else fetch('/api/save').then(r=>r.json()).then(v=>{
   if(v.flag)g.travel('bellspire',{flag:v.flag,resume:true})
   else{say('Steer with D'); ready=true}
 })
}
export function update(g,dt){
 if(!ready||busy)return
 const p=g.player.position
 if(g.keys.has('d'))p.x+=dt*2
 g.camera.position.x=p.x
 g.camera.lookAt(p.x,0,0)
 if(g.levelId==='home' && p.x>1)say('E · Cross')
 if(g.keys.has('e')&&(g.levelId!=='home'||p.x>1)){
    busy=true
    g.travel(g.levelId==='home'?'bellspire':'home',{flag:g.stats.flag||7})
 }
}`
    return p
  }
  const p=room(false)
  p.backend={...createGameBackend('ts'),schema:'CREATE TABLE IF NOT EXISTS room(flag INTEGER);',code:`function handleRequest(req){
    const db=sqlite.open('game.db')
    try{
      if(req.method==='POST')db.execute('INSERT INTO room VALUES (?)',[JSON.parse(req.body).flag])
      const rows=db.query('SELECT flag FROM room').rows
      return {status:200,json:rows[0]||{flag:0}}
    }finally{db.close()}
  }`}
  p.levelMenu=false
  p.levels=[embeddedLevel('bellspire',bundleGame(validateProject(room(true))))]
  writeFileSync(dist+'Rooms.softn',bundleGame(validateProject(p)))
})
