import {direct,finishShot,portrait} from './cinematics.ts'
import {bindAudio,music,cue} from './audio.ts'
import {updateActors,ringBell} from './actors.ts'
import type {Game, GameHooks, GameTarget, GamepadButtonName} from '@softn/game'
import {initial,validate,type Progress} from './save.ts'
import {names,parts,sequence,missing,targets,dialogue,use} from './rules.ts'
import {distance,navigator} from './navigation.ts'
import {launch,fly,reset,clamp,type Flight} from './flight.ts'
import {saveSlot} from './session.ts'
import {interfaceFor,prefs,configure,storeOptions} from './ui.ts'
import {backOf,commandOf,ways,wayKeys} from './pad.ts'
import {updateWorld} from './atmosphere.ts'

let play:ReturnType<typeof journey>
let ui:ReturnType<typeof interfaceFor>
export function start(game:Game){
 game.manualPlayer=true
 bindAudio(game.project.sounds)
 const saved=play?.restart()
 ui??=interfaceFor(game)
 play=journey(game,saved,ui)
}
export function update(_game:Game,dt:number){play.tick(dt)}
export function gamepad(_game:Game,button:GamepadButtonName){return play.press(button)}

/** The same campaign starts with a temporary journal only in a headless
 * session. Rendered play retains its title screen, controls and saved game. */
export function createHooks():GameHooks {
 let run:ReturnType<typeof journey>
 return {
   start(game){
     if(!game.headless)return start(game)
     game.manualPlayer=true
     run=journey(game)
   },
   update(game,dt){if(game.headless)run.tick(dt);else update(game,dt)},
   gamepad:(game,button)=>!game.headless&&gamepad(game,button),
   interactions:game=>game.headless?run.interactions():[],
   use:(game,target)=>game.headless && run.useTarget(target),
   publicState:game=>game.headless?run.observe():{}
 }
}

function journey(g:Game,restart?:Progress,ui?:ReturnType<typeof interfaceFor>){
 const obj=(id:string)=>g.objects.get(id)!
 const pos=(id:string)=>obj(id).position
 const p=g.player!.position,cat=obj('sinder'),ship=obj('airship'),cam=g.camera
 cam.near=.18
 cam.updateProjectionMatrix()
 const wake=obj('wake')
 const bell=!!obj('bell_arch'),standalone=bell&&g.levelId!=='bellspire'
 const nav=navigator(g,bell)
 const dock=g.project.nodes.find(n=>n.id==='airship')!
 const courier=g.playerNode!

 let arrivalPending=false
 const list=Object.keys(names).filter(id=>obj(id))
 let s=initial(),mode='',from='',action='',flight:Flight|undefined,showNav=false
 let footAt=0,called=false,missed=0,guide='',guideUntil=0,note:string|(()=>string)='',noteUntil=0,hintAt=-4
 let focus=''
 let previous=new Set<string>(),shot='',clock=0,alive=true,walk=0,catMode='idle'
 let retry=()=>{},recover=()=>{},afterSave=()=>{}
 const slot=saveSlot(g,standalone,(message,conflict)=>{
   menu('failure','Journal unavailable',message,[[conflict?'l':'t',conflict?'L   Reload':'T   Retry'],['u','U   Session only']])
 })
 function menu(id:string,title='',body:string|(()=>string)='',actions:string[][]=[],tag='Skybound'){
   mode=id;g.paused=!!id&&id!=='title'
   ui?.menu(id,tag,title,body,actions,s.parts)
   if(id)ui?.hud(false,'','','',slot.status,'',false)
 }
 function flash(text:string|(()=>string),seconds=3){note=text;noteUntil=g.time+seconds}
 /** What a hint calls a key: its letter, or the button of a gamepad. */
 const key=(k:string)=>ui?.key(k)??k.toUpperCase()
 function title(){
   const options=[['n','New Game    N'],['o','Settings    O']]
   if(slot.saved)options.unshift(['enter','Continue    ↵'])
   menu('title','Skybound','THE SHATTERED ISLES',options,'✦   SoftN Game Studio')
 }
 function spawn(record:Progress){
   slot.resume(record);s=slot.data
   nav.unlock(s.bellStep===3)
   nav.reset()
   p.set(...courier.position)
   ship.position.set(...dock.position)
   ship.rotation.set(0,dock.rotation[1]*Math.PI/180,0)
   if(!bell){
     const a=g.project.nodes.find(n=>n.id==='mara')!
     pos('mara').set(...a.position)
     if(s.repaired)finishShot(g,'repair')
   }
   noteUntil=0;missed=0;called=false
   if(wake)wake.visible=false
   flight=undefined;shot='';action='';guide=''
   g.player!.visible=true
   const anchor=s.checkpoint==='lens'?'beacon_lens':s.checkpoint==='chamber'?'practice_bell':
     s.checkpoint==='ship'||s.checkpoint==='homecoming'?'hull':''
   if(anchor&&obj(anchor)){
     const a=pos(anchor)
     if(s.checkpoint==='chamber')p.set(0,3,-5)
     else p.set(a.x,a.y,a.z+1.6)
   }
   cat.position.set(p.x+1,p.y,p.z)
   for(const id of Object.keys(parts))if(obj(id))obj(id).visible=!(s.parts&parts[id])
   updateWorld(g,g.time,s.beaconLit,s.bellStep)
   menu('')
 }
 function transfer(record:Progress,reason:string){
   retry=()=>transfer(record,reason)
   recover=()=>{
     if(!bell){
       spawn({...(s.hasChart?s:record),currentLevel:'home',checkpoint:'ship'})
       slot.commit()
     }else{spawn(s);g.restart()}
   }
   menu('loading',record.currentLevel==='home'?'Driftwood Quay':'Bellspire','Crossing the cloud sea…')
   slot.travel(record,reason,()=>menu('link','Clouds ahead','Unable to open the destination.',[['t','T   Retry'],['u','U   Safe dock']]))
 }
 function resume(record:Progress){
   if(record.currentLevel==='bellspire'&&!bell)transfer(record,'resume')
   else spawn(record)
 }
 function cut(id:string){shot=id;clock=0;ui?.clear()}
 function newGame(){
   if(bell){
     if(standalone){spawn({...initial(),currentLevel:'bellspire',parts:7,hasChart:true,repaired:true,checkpoint:'ridgeDock'});return}
     transfer({...initial(),revision:s.revision},'fresh');return
   }
   const a=g.playerNode!.position;p.set(...a)
   spawn({...initial(),revision:slot.saved?.revision||s.revision})
   slot.commit()
   if(prefs.motion)cut('intro')
 }
 function init(){
   if(!g.headless)configure()
   if(restart){spawn(restart);return}
   if(standalone){newGame();return}
   if(g.stats.record){
     const record=validate(JSON.parse(String(g.stats.record)))
     if(g.stats.options)Object.assign(prefs,JSON.parse(String(g.stats.options)))
     if((record.currentLevel==='bellspire')!==bell){
       retry=()=>transfer(record,'resume')
       recover=()=>{spawn({...record,currentLevel:'home',checkpoint:'ship'});slot.commit()}
       menu('link','Lost in the mist','Destination failed to start.',[['t','Retry'],['u','Safe dock']]);return
     }
     spawn(record)
     if(g.stats.reason!=='resume')arrivalPending=true
     if(g.stats.reason==='fresh'&&prefs.motion)cut('intro')
     if(bell&&!s.beaconLit&&g.stats.reason!=='resume'){guide=s.bellStep?targets(s)[0]:'practice_bell';guideUntil=g.time+5}
     return
   }
   if(g.headless){newGame();return}
   menu('loading','Skybound','Opening the logbook…')
   retry=init
   slot.load().then(ok=>{if(ok&&alive)title()})
 }
 function settings(){
   const items=[['1','Master','master'],['2','Music','music'],['3','Effects','effects'],['4','Captions','subtitles'],['5','Camera motion','motion'],['6','Contrast','contrast'],['7','Flight assist','assist'],['8','Low detail','low'],['9','Touch','touch']]
   menu('settings','Settings','',items.map(([key,label,k])=>{
     const value=prefs[k as keyof typeof prefs]
     return [key,key+'   '+label+'  '+(typeof value==='number'?Math.round(value*100)+'%':value?'On':'Off')]
   }).concat([['p','Back']]))
 }
 function pause(){
   menu('pause','Journey paused',()=>(g.input.device==='gamepad'?
     'Left stick   Walk   •   '+key('shift')+'   Run   •   '+key(' ')+'   Jump\nRight stick   Look   •   '+key('f')+'   North   •   '+key('e')+'   Use\n'+key('q')+'   Sinder   •   '+key('c')+'   Chart':
     'WASD   Walk   /   Shift   Run   /   Space   Jump\n'+(ui?.looks()==='Click'?'Mouse':'Drag')+'   Look   /   F   North   /   N   Coordinates\nQ   Sinder   /   C   Chart   /   E   Use')+'\nIn flight, reload returns to the departure dock.',[['p','Resume    P'],['o','Settings    O'],['c','Chart    C'],['n','New Game    N']])
 }
 function chart(){
   menu('chart','Courier’s log',Object.keys(parts).map(id=>((s.parts&parts[id])?'◆  ':'◇  ')+names[id]).join('\n')+
    '\n\n'+(s.hasChart?'Route     ∩  Arch     ❧  Feather     ☼  Sun':'Route chart   /   Ask Oren after repairs')+
    '\nMara   '+(s.repaired?'Repaired':'Repair the lift')+'     Tavi   '+(s.lessonDone?'Heard':'Try the loom bell')+
    '\nOren   '+(s.finished?'Home safe':s.beaconLit?'Ring the harbour bell':'Restore the beacon'),[['c','Close   C']])
 }
 function end(){
   menu('end','A wind to carry us','The last supply ship is home. Sinder has claimed the warmest spot on the quay.\n\nFlight   '+(s.flightMs/1000).toFixed(1)+' s     Hints   '+s.hints,
     [['e','Explore    E'],['c','Credits    C'],['n','New Game    N']],'✦   The Shattered Isles')
 }
 function modal(k:string){
   if(!k||mode==='loading')return
   if(mode==='link'){if(k==='u')recover();if(k==='t')retry();return}
   if(mode==='failure'){
     if(k==='l'&&slot.saved){resume(slot.saved);return}
     if(k==='u'){slot.sessionOnly();if(s===slot.data){menu('');g.player!.visible=!flight;afterSave()}else title()}
     if(k==='t'){if(s===slot.data){slot.resume(s);s=slot.data;menu('');g.player!.visible=!flight;slot.commit().then(()=>{if(!mode)afterSave()})}else init()}
     return
   }
   if(mode==='settings'){
     const key=(['master','music','effects','subtitles','motion','contrast','assist','low','touch'] as const)[Number(k)-1]
     if(key){
       const v=prefs[key]
       Object.assign(prefs,{[key]:typeof v==='number'?(v>=1?0:Math.min(1,v+.2)):!v})
       storeOptions();settings();return
     }
     if(['p','escape','o'].includes(k)){
       if(from==='title')title()
       else pause()
     }
     return
   }
   if(mode==='confirm'){
     if(k==='y')newGame()
     else if(['p','escape','n'].includes(k)){
       if(from==='title')title()
       else if(from==='end')end()
       else pause()
     }
     return
   }
   if(mode==='credits'){end();return}
   if(mode==='dialogue'){if(['e','enter','escape'].includes(k)){g.player!.visible=true;menu('')};return}
   if(mode==='chart'){if(['c','e','escape','p'].includes(k))menu('');return}
   if(k==='n'){
     if(mode==='title'&&!slot.saved){newGame();return}
     from=mode;menu('confirm','Start again?','This replaces the saved journey.',[['p','Keep journey'],['y','Y   Replace save']]);return
   }
   if(mode==='end'){
     if(k==='e')menu('')
     if(k==='c')menu('credits','Skybound','The Shattered Isles\n\nAn original SoftN Game Studio adventure\nMusic   /   The three winds, D – A – E\nBuilt with SoftN, ZIPP and XDB',[['e','Return']])
     return
   }
   if(k==='o'){from=mode;settings();return}
   if(mode==='title'){
     if(k==='enter'){
       if(slot.saved)resume(slot.saved)
       else newGame()
     }
     return
   }
   if(k==='c')chart()
   else if(['escape','p','enter'].includes(k))menu('')
 }
 function board(){
   const gates=Array.from({length:bell?2:3},(_,i)=>pos('hoop'+(i+1)))
   flight=launch(ship.position,gates,bell?1:-1)
   g.player!.visible=false;ui?.clear()
   flash(()=>ui?.touch()?'Stick to steer and throttle   •   Rise or Dive':g.input.device==='gamepad'?
     'Left stick   Steer and throttle   •   '+key(' ')+'   Rise   •   '+key('shift')+'   Dive':'W / S   Throttle     A / D   Steer     Space / Shift   Rise / Dive',4)
 }
 function interact(id:string){
   if(!id)return
   const before=JSON.stringify(s),was=s.repaired,lit=s.beaconLit,done=s.finished
   use(s,id)
   if(JSON.stringify(s)!==before)slot.commit()
   if(parts[id])cue('part')
   else if(id==='hull'&&!was&&s.repaired)cue('repair')
   else if(['mara','oren','tavi'].includes(id))cue('talk')
   else if(id==='practice_bell'||id==='harbour_bell'||sequence.includes(id)){
     ringBell(g,id)
     cue(sequence.includes(id)?s.bellStep?id.slice(5):'clunk':'tune')
   }else if(s.beaconLit&&!lit)cue('tune')
   if(parts[id]){obj(id).visible=false;flash(names[id]+' collected');guide=''}
   if(id==='practice_bell'){
     guide=!bell&&obj('repair_patch').visible?'repair_patch':''
     guideUntil=g.time+7
     flash('∩   Arch     ❧   Feather     ☼   Sun',2)
   }
   if(['mara','tavi','oren'].includes(id)){
     g.player!.visible=false
     portrait(g,id)
     menu('dialogue',names[id],dialogue(id,s),[['e','Continue    E']],id==='mara'?'Mechanic':id==='oren'?'Route keeper':'Bell keeper')
   }
   if(id==='hull'){
     if(!s.repaired)flash('Missing   '+missing(s).map(k=>names[k]).join('  /  '))
     else if(!was){flash('The lift catches. Board at the helm.');cut('repair')}
   }
   if(id==='quay_helm'){
     if(!s.repaired)flash('Repair the hull first')
     else if(bell&&!s.beaconLit)flash('Turn the beacon lens before leaving')
     else if(standalone)flash('Open Skybound to fly the linked route')
     else if(!s.finished)board()
   }
   if(sequence.includes(id)){
     guide=''
     if(!s.bellStep){missed++;flash(missed>=4?'Ask Sinder with '+key('q')+' for each bell':missed>=2?'The tune slipped. Check the chart with '+key('c')+'.':'A dull clunk. Try again.')}
     else flash(s.bellStep===3?'The stair rises. Turn the lens.':names[id]+'   '+s.bellStep+' / 3')
     nav.unlock(s.bellStep===3)
   }
   if(!lit&&s.beaconLit){guide='';cut('light')}

   if(!done&&s.finished)cut('end')
   else if(id==='harbour_bell')flash(done?'Welcome home':'The route is still dark')
 }
 function crossing(f:Flight,dt:number,x:number,z:number,lift:number,k:string){
   if(k==='e')reset(f)
   const gate=f.next
   fly(f,dt,x,-z,lift,prefs.assist)
   if(gate!==f.next)cue(f.next===f.gates.length?'tune':'wind')
   ship.position.set(f.x,f.y,f.z)
   ship.rotation.set(0,(bell?Math.PI:0)-f.heading,-f.bank)
   if(wake){
     wake.visible=prefs.motion&&!prefs.low&&f.speed>3
     if(wake.visible){
       wake.position.copy(ship.position)
       wake.rotation.copy(ship.rotation)
       const scale=clamp(f.speed/17,.35,1)+.05*Math.sin(g.time*10)
       wake.scale.z=scale
       const delta=2.8*(1-scale)
       wake.position.x+=delta*Math.sin(ship.rotation.y)
       wake.position.z+=delta*Math.cos(ship.rotation.y)
     }
   }
   cat.position.set(f.x-3.2*f.dir*Math.sin(f.heading),f.y+1.7,f.z+3.2*f.dir*Math.cos(f.heading))
   cat.rotation.y=ship.rotation.y+Math.PI
   catMode='aboard'
   const dx=-f.dir*Math.sin(f.heading),dz=f.dir*Math.cos(f.heading)
   cam.position.set(f.x-20*dx,f.y+11,f.z-20*dz)
   cam.lookAt(f.x+dx*10,f.y+4.65,f.z+dz*10)
   if(f.next===f.gates.length){
     s.checkpoint=bell?'ridgeDock':'ship'
     menu('loading','Land in sight','Securing the logbook…')
     afterSave=()=>transfer({...s,currentLevel:bell?'home':'bellspire',checkpoint:bell?'homecoming':'ridgeDock',flightMs:s.flightMs+Math.round(f.elapsed*1000)},'travel')
     slot.commit().then(()=>{if(alive&&mode==='loading')afterSave()})
   }
 }
 function nearest(){
   let best='',weight=99
   for(const id of list){
     if(!obj(id).visible||id==='beacon_lens'&&s.beaconLit||id==='harbour_bell'&&s.finished||id==='hull'&&s.repaired||id==='quay_helm'&&s.finished)continue
     const q=pos(id),d=distance(p,q)
     if(d>2.2||Math.abs(q.y-p.y)>2||!nav.sight(p,q))continue
     const dot=((p.x-cam.position.x)*(q.x-p.x)+(p.z-cam.position.z)*(q.z-p.z))/Math.max(.01,d*distance(p,cam.position))
     const rank=d-dot*.24
     if(rank<weight||rank===weight&&id<best){weight=rank;best=id}
   }
   return best
 }
 function walkTick(dt:number,x:number,z:number,k:string,dx:number,dy:number){
   if(k==='n')showNav=!showNav
   if(k==='c'){chart();return}
   // A drag moves the camera round the courier. A stick or a held mouse turns where one looks.
   walk=nav.move(dt,x,z,g.keys.has('shift'),k===' ',dx-g.input.lookX,dy-g.input.lookY,k==='f')
   if(k===' ')cue('jump')
   if(walk&&g.time>footAt){cue('foot');footAt=g.time+(walk>.8?.31:.44)}
   if(!bell&&!called&&!s.repaired&&distance(p,pos('mara'))<4.7){
     called=true
     if(prefs.subtitles)flash('Mara   /   The mast will hold. The lift won’t.',3)
   }
   action=nearest()
   if(k==='e'){interact(action);action=nearest()}
   if(mode||flight)return
   if(k==='q'&&g.time-hintAt>=2)askSinder()
   if(g.time>guideUntil)guide=''
   catMode=nav.guide(guide,dt)
   if(bell&&catMode==='sniff')catMode='listen'
 }
 function askSinder(){
   cue('meow');guide=nav.closest(targets(s));guideUntil=g.time+14;s.hints++;hintAt=g.time
   flash((prefs.subtitles?'Meow!   /   ':'')+'Sinder   '+nav.bearing(pos(guide))+'   '+names[guide],2)
 }
 function cinematic(dt:number,k:string){
   clock+=dt
   const t=clock
   catMode=direct(g,shot,t)
   if(k==='e'||k==='escape'||!prefs.motion||t>(shot==='repair'?2:6)){
     finishShot(g,shot)
     if(shot==='intro')flash(()=>ui?.touch()?'Left thumb to walk    •    Drag right to look':(g.input.device==='gamepad'?'Left stick':'WASD')+'    Walk     •     '+(ui?.looks()??'Drag')+'    Look     •     '+key('q')+'    Ask Sinder     •     '+key('c')+'    Chart',6)
     if(shot==='end')end()
     shot='';ui?.clear()
   }
 }
 function hud(){
   if(!ui)return
   const f=flight,gate=f?.gates[f.next]
   let status=s.finished?'The route is open':s.beaconLit?bell?'Return to the helm':'Ring the harbour bell':
     bell?s.bellStep===3?'Turn the beacon lens':'Ring the three bells   '+s.bellStep+' / 3':
     s.repaired?'Take the helm':s.parts===7?'Repair the hull':'Mend the airship   '+(3-missing(s).length)+' / 3'
   let verb=action?(parts[action]?'Take ':action.includes('bell')||sequence.includes(action)?'Ring ':action==='hull'?'Repair ':action==='quay_helm'?'Board ':action==='beacon_lens'?'Turn ':'Talk to ')+names[action]:''
   let target=''
   if(f&&gate){
     status='Hoop   '+(f.next+1)+' / '+f.gates.length+'     '+Math.round(distance(f,gate))+' m     '+f.speed.toFixed(0)+' m/s'
     verb=f.missed?'Reset to last hoop':''
     target=(Math.abs(gate.x-f.x)<5?'◆':(gate.x-f.x)*f.dir<0?'→':'←')+'   '+(Math.abs(gate.y-f.y)<6?'Level':gate.y>f.y?'Rise':'Dive')
   }else if(guide){
     const q=pos(guide)
     target=(Math.floor(g.time*3)%2?'✦':'✧')+'  '+nav.bearing(q)+'   '+names[guide]+'    '+Math.round(distance(p,q))+' m'
   }
   if(shot){verb='Skip';status='';target=''}
   const loc=showNav&&!shot?(f||p).x.toFixed(1)+'  /  '+(f||p).z.toFixed(1):''
   const said=typeof note==='string'?note:note()
   ui.hud(!mode,status,verb?(ui.touch()?'':ui.key(shot&&g.input.device==='gamepad'?' ':'e')+'    ')+verb:'',g.time<noteUntil&&!shot?said:target,slot.status,loc,!!f)
 }
 function interactions():GameTarget[]{
   const command=mode==='dialogue'||mode==='end'?'continue':mode?'':shot?'skip':flight?'reset_flight':''
   if(command)return [{id:command,position:p.toArray(),available:true}]
   if(mode)return []
   const active=nearest()
   return ['sinder',...list].filter(id=>obj(id).visible && (id==='sinder'||distance(p,pos(id))<=24 && nav.sight(p,pos(id))))
     .map(id=>({id,position:pos(id).toArray(),available:id==='sinder'?g.time-hintAt>=2:id===active}))
 }
 init()
 return {
  interactions,
  useTarget(id:string){
   if(!interactions().some(t=>t.id===id && t.available))return false
   if(id==='skip')cinematic(0,'e')
   else if(id==='continue')modal('e')
   else if(id==='reset_flight'&&flight)reset(flight)
   else if(id==='sinder')askSinder()
   else interact(id)
   return true
  },
  observe(){
   return {activity:mode||shot||(flight?'flight':'walk'),parts:Object.keys(parts).filter(id=>s.parts&parts[id]),
     repaired:s.repaired,beaconLit:s.beaconLit,finished:s.finished,hints:s.hints,
     direction:guide && g.time<guideUntil?nav.bearing(pos(guide)):'',hoops:flight?.next??0}
  },
  /** A button of a gamepad has gone down. True keeps it from what the SDK does with it. */
  press(button:GamepadButtonName){
   if(!ui)return false
   // The first press in an open menu shows where one is, and moves nothing yet.
   const fresh=ui.pad(true),way=ways[button]
   if(mode){
     if(way){if(!fresh)ui.step(...way)}
     else if(button==='south'||button==='start'&&mode==='title')ui.pick()
     else if(button==='east'||button==='start'||button==='select'&&mode==='chart')ui.tap(backOf[mode]||'')
     return true
   }
   if(shot){
     if(['south','west','east','start'].includes(button))ui.tap('e')
     return true
   }
   const command=commandOf(button,!!flight)
   if(command)ui.tap(command)
   return command!==undefined
  },
  restart(){alive=false;slot.abandon();return s===slot.data?slot.saved||s:undefined},
  tick(dt:number){
   const input=ui?.read()??{command:'',ax:0,az:0,yaw:0,pitch:0},held=(a:string,b:string)=>Number(g.keys.has(a)||g.keys.has(b))
   let k=input.command
   for(const key of g.keys)if(!previous.has(key)&&!k)k=key
   const pad=g.input.device==='gamepad'
   if(!ui?.pad(pad)&&mode&&pad)for(const [key,x,y] of wayKeys)if(g.keys.has(key)&&!previous.has(key))ui?.step(x,y)
   previous=new Set(g.keys)
   if(mode)modal(k)
   else if(shot)cinematic(dt,k)
   else if(k==='escape'||k==='p')pause()
   else{
     // A key is all the way, and a gamepad's stick as far as it leans.
     const x=clamp(input.ax+(pad?g.input.moveX:held('d','arrowright')-held('a','arrowleft')),-1,1)
     const z=clamp(input.az+(pad?-g.input.moveY:held('s','arrowdown')-held('w','arrowup')),-1,1)
     if(flight)crossing(flight,dt,x,z,Number(g.keys.has(' '))-Number(g.keys.has('shift')),k)
     else walkTick(dt,x,z,k,input.yaw,input.pitch)
   }
   if(arrivalPending&&!mode&&!g.loadingLevel&&nav.floor(p.x,p.z)>0){
     arrivalPending=false;slot.commit()
   }
   // Resolve the subject plane once per cut. Never blur the chart,
   // walking route or hoops. Low detail uses the plain grading pass.
   const plane=prefs.low?'':mode==='dialogue'?'portrait':
     shot==='intro'&&clock<2.81?'washer':(shot==='end'&&clock>2.1||mode==='end')?'sinder':''
   if(plane!==focus){
     focus=plane
     const d=plane==='portrait'?1.63:plane==='washer'?.91:1.87
     g.setLens(plane?{aperture:4.6,focusDistance:d,focusRange:plane==='washer'?.4:.68}:
       {aperture:g.project.lens?.aperture??0,focusDistance:g.project.lens?.focusDistance??8,focusRange:g.project.lens?.focusRange??1})
   }
   ui?.animate(g.time,mode==='title')
   if(mode==='title'){
     cam.position.set(-11+(prefs.motion?Math.sin(g.time*.14)*1.55:0),6.6,15);cam.lookAt(-5,5.9,1.35)
   }
   if(!g.paused){
     updateWorld(g,g.time,s.beaconLit,s.bellStep)
     updateActors(g,g.time,shot||flight?0:walk,catMode,flight,s.repaired,s.beaconLit)
     for(let i=1;i<=(bell?2:3);i++)obj('hoop'+i).visible=!!flight&&flight.next<i
     if(!bell){
       obj('washer').visible=shot==='intro'
       obj('hull').visible=!s.repaired
       obj('quay_helm').visible=s.repaired
     }
   }
   if(ui)music(g.time,['pause','loading','settings'].includes(mode)?'pause':flight?'flight'+flight.next:s.beaconLit?'finale':bell?'tower':mode==='title'?'title':'workshop',prefs.master*prefs.music,prefs.master*prefs.effects)
   hud()
  }
 }
}
