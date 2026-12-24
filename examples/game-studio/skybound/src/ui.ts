import type {Game} from '@softn/game'
import {steadyMouse} from './steady.ts'
import {buttonNames,toward} from './pad.ts'
export const prefs={master:1,music:.6,effects:.8,assist:true,motion:true,contrast:false,subtitles:true,low:false,touch:false}
export function configure(){
 let stored:unknown
 try{
  stored=JSON.parse(localStorage.getItem('skyOptions')||'{}')
 }catch{
  // Keep the current preferences if storage is blocked or the JSON is corrupt.
  return
 }
 if(!stored||typeof stored!=='object'||Array.isArray(stored))return
 for(const key of Object.keys(prefs) as (keyof typeof prefs)[]){
  const value=(stored as Record<string,unknown>)[key]
  if(typeof value===typeof prefs[key])Object.assign(prefs,{[key]:value})
 }
}
export function storeOptions(){
 try{localStorage.setItem('skyOptions',JSON.stringify(prefs))}catch{
  // The settings already apply in memory, including for the next island.
 }
}
export function interfaceFor(game:Game){
 for(const id of ['score','restart','message','pad'])document.getElementById(id)!.style.display='none'
 const el=(tag:string,id:string,parent:HTMLElement,css:string)=>{
   const n=document.createElement(tag)
   n.id=id
   n.style.cssText=css
   parent.appendChild(n)
   return n
 }
 const root=el('div','sky',document.body,'position:absolute;inset:0;pointer-events:none;color:#fff4d2;font:15px system-ui;z-index:3;user-select:none')
 const panel='position:absolute;background:#0b2835ed;border:1px solid #eabf77ba;border-radius:3px 13px 3px 13px;box-shadow:inset 0 0 0 3px #143c46a6,inset 0 0 0 4px #ffde941d,0 3px 12px #04182444;padding:12px 18px;white-space:pre-line'
 const quest=el('div','quest',root,panel+';left:2%;top:4%;font-weight:600;letter-spacing:.25px;border-left:3px solid #f9cd78')
 const save=el('div','save',root,'position:absolute;right:2%;top:max(58px,13%);text-shadow:0 1px 4px black')
 const prompt=el('div','prompt',root,panel+';bottom:12%;left:50%;transform:translateX(-50%);font-weight:bold;border-radius:24px;min-height:20px;padding:12px 26px;text-align:center;cursor:pointer;pointer-events:auto')
 const cue=el('div','cue',root,panel+';top:21%;left:50%;transform:translateX(-50%);text-align:center;border-radius:3px 3px 14px 14px;font-weight:500')
 const nav=el('div','nav',root,panel+';bottom:2%;right:2%;font:12px monospace;padding:6px 10px;border-radius:4px;opacity:.77')
 const shade=el('div','shade',root,'position:absolute;inset:0;background:linear-gradient(90deg,#062938f2,#092a3766 50%,transparent 85%);pointer-events:auto;display:flex;align-items:center')
 const card=el('div','card',shade,'margin-left:8%;max-width:min(84%,520px);max-height:95%;overflow:auto;padding:6px 10px')
 const badge=el('div','badge',card,'display:flex;align-items:center;gap:14px;margin:10px 0 26px 7px')
 const wheel=el('div','crest',badge,'position:relative;width:60px;height:60px;border:1px solid #ffe3a0;border-radius:50%;text-align:center;box-shadow:inset 0 0 0 4px #153a44,inset 0 0 0 5px #f2c367,0 0 18px #fccc6224')
 // A miniature of the inlaid compass on the deck and the ship's tail.
 for(let i=0;i<8;i++){
   const size=i%2?21:35
   const spoke=el('div','spoke'+i,wheel,'position:absolute;width:14px;left:23px;bottom:30px;transform-origin:50% 100%;background:linear-gradient(90deg,#daa75e 50%,#fff2b6 50%);clip-path:polygon(50% 0,100% 83%,50% 100%,0 83%)')
   spoke.style.height=size+'px'
   spoke.style.transform='rotate('+(i*45)+'deg)'
 }
 el('div','hub',wheel,'position:absolute;left:26px;top:26px;width:6px;height:6px;background:#4cd5c9;border:1px solid #fff0b7;border-radius:50%')
 const filigree=el('div','rule',badge,'position:relative;width:clamp(96px,16vw,240px);height:1px;background:linear-gradient(90deg,#ffe6a3,#e8c0748c 80%,transparent)')
 el('div','ruleEnd',filigree,'position:absolute;top:-4px;right:13%;width:7px;height:7px;background:#163748;transform:rotate(45deg);border:1px solid #ffd37b')
 const tag=el('div','tag',card,'letter-spacing:4px;text-transform:uppercase;color:#ffda89;font:bold 12px system-ui')
 const title=el('div','heading',card,'font:44px Georgia,serif;color:#fff3cd;margin:12px 0')
 const body=el('div','story',card,'white-space:pre-line;font:18px/1.45 Georgia,serif;margin:12px 0 20px')
 const hull=el('div','plan',card,'position:relative;width:230px;height:104px;margin:4px 0 24px')
 const line='position:absolute;border:2px solid #dfbf86;'
 el('div','balloon',hull,line+'left:17px;top:0;width:190px;height:48px;border-radius:60%')
 el('div','skiff',hull,line+'left:44px;top:73px;width:132px;height:24px;border-radius:4px 4px 60px 43px')
 const slots=['left:52px;top:61px;width:25px;height:23px;border-radius:50%','left:141px;top:61px;width:25px;height:23px;border-radius:50%','left:91px;top:6px;width:39px;height:36px;transform:skew(-15deg)'].map((css,i)=>{
    const slot=el('div','piece'+i,hull,line+'text-align:center;color:#1b3a42;font:bold 14px/22px system-ui;'+css)
    return slot
 })
 const actions=el('div','actions',card,'display:flex;flex-wrap:wrap;gap:7px')
 const button='position:static;letter-spacing:.5px;padding:11px 18px;min-height:44px;min-width:112px;background:#143c49;color:#ffecbb;border:1px solid #e7c48199;border-radius:5px;cursor:pointer;font:600 15px system-ui;pointer-events:auto;touch-action:none'
 const touches=el('div','controls',root,'position:absolute;inset:0;pointer-events:none')
 let command='',yaw=0,pitch=0,drag=-1,px=0,py=0,stick=-1,sx=0,sy=0,ax=0,az=0
 const tap=(key:string)=>{command=key}
 prompt.addEventListener('click',()=>tap('e'))
 // Letters are for a keyboard. A gamepad marks one choice, and each menu keeps its mark until all are closed.
 let choices:string[]=[],labels:string[]=[],tale:string|(()=>string)='',open='',pad=false,marked=-1,opened=false
 const marks:Record<string,number>={}
 const key=(k:string)=>!pad?k===' '?'Space':k.toUpperCase():k===' '?game.input.nameOf('jump'):k==='e'?game.input.nameOf('use'):buttonNames[k]
 function words(){
   body.textContent=typeof tale==='string'?tale:tale()
   buttons.forEach((b,i)=>{b.textContent=pad?(labels[i]||'').replace(/^\S {3}| {3,}\S$/g,''):labels[i]||''})
 }
 function mark(next:number){
   if(marked>=0)buttons[marked].style.outline='none'
   marked=next
   if(next<0)return
   marks[open]=next
   Object.assign(buttons[next].style,{outline:'3px solid #fffad9',outlineOffset:'3px'})
   reveal()
 }
 const reveal=()=>buttons[marked]?.scrollIntoView?.({block:'nearest'})
 const boxes=()=>choices.map((_,i)=>buttons[i].getBoundingClientRect())
 const buttons=Array.from({length:14},(_,i)=>{
   const b=el('button','option'+i,actions,button)
   b.addEventListener('click',()=>{if(mouse)again=true;tap(choices[i])})
   b.addEventListener('pointerenter',()=>{b.style.borderColor='#fffad9';b.style.transform='translateY(-2px)'})
   b.addEventListener('pointerleave',()=>{b.style.borderColor='#e7c48199';b.style.transform='none'})
   return b
 })
 const write=(n:HTMLElement,t:string)=>{
   if(n.textContent!==t)n.textContent=t
   const display=t?'block':'none'
   if(n.style.display!==display)n.style.display=display
 }
 const touchButtons:Record<string,HTMLElement>={}
 for(const [key,label,pos] of [['p','Ⅱ','right:2%;top:3%'],['q','Cat','right:136px;bottom:22px'],['c','Chart','right:136px;bottom:80px'],['e','Use','right:20px;bottom:26px'],[' ','Jump','right:20px;bottom:86px'],['shift','Run','right:20px;bottom:146px'],['f','North','right:82px;top:3%']]){
   const b=touchButtons[key]=el('button','key'+label,touches,button+';position:absolute;min-width:57px;'+pos)
   b.textContent=label
   b.addEventListener('pointerdown',e=>{e.preventDefault();game.setKey(key,true)})
   b.addEventListener('click',()=>canvas.focus())
   for(const type of ['pointerup','pointercancel','pointerleave'])b.addEventListener(type,()=>game.setKey(key,false))
 }
 const disc=el('div','stick',touches,'position:absolute;left:22px;bottom:24px;border-radius:50%;width:128px;height:128px;background:#06263388;border:2px solid #ffebbb99;touch-action:none;pointer-events:auto')
 const thumb=el('div','thumb',disc,'position:absolute;top:42px;left:42px;width:44px;height:44px;border-radius:50%;background:#ffeaba;pointer-events:none')
 disc.addEventListener('pointerdown',e=>{stick=e.pointerId;sx=e.clientX;sy=e.clientY})
 const canvas=document.getElementById('view')!
 canvas.style.touchAction='none'
 // The mouse is held from a click in the scene until Escape, and each movement turns the view.
 // Where a browser keeps it to itself, and for a finger, dragging turns it.
 let able=typeof canvas.requestPointerLock==='function',held=false,asking=false,settling=false
 /** This page is letting go of it for a menu. */
 let leaving=false
 /** Take it again once the menus are closed. */
 let again=false
 let mouse=false,aimed=false,flying=false
 // The mouse’s own raw movement. What Chromium adjusts holds invented jumps of hundreds of pixels whenever
 // the page over the view is laid out again, and the view then spins by itself.
 let raw=true
 const steady=steadyMouse()
 function take(last=false){
   if(!able||held||asking||open||flying)return
   asking=true
   Promise.resolve(raw?canvas.requestPointerLock({unadjustedMovement:true}):canvas.requestPointerLock()).then(()=>{asking=false},(e?:Error)=>{
     asking=false
     if(e?.name==='NotSupportedError'&&raw){raw=false;take(last)}
     else if(e?.name==='NotSupportedError')able=false
     // After Escape a browser refuses it for a little over a second.
     else if(!last)setTimeout(()=>{if(drag<0)take(true)},1400)
   })
 }
 document.addEventListener('pointerlockchange',()=>{
   const now=document.pointerLockElement===canvas
   if(now===held)return
   held=settling=now
   drag=-1
   const own=leaving
   leaving=false
   if(now){if(open||flying)letGo()}
   else if(!own){again=true;if(!open)tap('escape')}
   else if(!open)resume()
 })
 function letGo(){if(held&&!leaving){again=leaving=true;document.exitPointerLock()}}
 function resume(){if(again&&!leaving){again=false;take()}}
 window.addEventListener('mousemove',e=>{
   // It turns less for each pixel than a drag, to aim by. The first is the browser's own, to the middle.
   if(held&&!settling){const [x,y]=steady.move(e.movementX,e.movementY,performance.now());if(x||y)game.input.look(x*.4,y*.4)}
   settling=false
 })
 window.addEventListener('pointerdown',e=>{mouse=e.pointerType==='mouse'},true)
 canvas.addEventListener('pointerdown',e=>{
   aimed=held
   if(held)return
   drag=e.pointerId;px=e.clientX;py=e.clientY
   if(mouse&&!e.button)take()
 })
 // With the mouse held there is no pointer to click the prompt with. Any click does.
 canvas.addEventListener('click',()=>{if(aimed&&prompt.style.display!=='none')tap('e');aimed=false})
 window.addEventListener('pointermove',e=>{
   if(stick===e.pointerId){
     ax=(e.clientX-sx)/46;az=(e.clientY-sy)/46
     const m=Math.max(1,Math.hypot(ax,az));ax/=m;az/=m
     thumb.style.transform='translate('+ax*42+'px,'+az*42+'px)'
   }else if(drag===e.pointerId&&!asking){
     yaw+=(e.clientX-px)*.006;pitch+=(e.clientY-py)*.004;px=e.clientX;py=e.clientY
   }
 })
 function release(){stick=-1;ax=az=0;thumb.style.transform='none'}
 for(const type of ['pointerup','pointercancel'] as const)window.addEventListener(type,e=>{
   if(e.pointerId===stick)release()
   if(e.pointerId===drag)drag=-1
 })
 function clear(){release();drag=-1;yaw=pitch=0;game.clearInput();command=''}
 window.addEventListener('blur',clear)
 // The journey has a pause of its own, which opens with the next step. Without this the player's opens as well.
 window.addEventListener('keydown',e=>{if(e.key==='Escape')e.preventDefault()},true)
 const coarse=typeof matchMedia==='function'&&matchMedia('(pointer: coarse)').matches
 let cached=''
 return {
  touch:()=>!pad&&(coarse||prefs.touch),
  key,tap,
  /** How the view turns, for a hint. */
  looks:()=>pad?'Right stick':able&&game.input.device==='keys'?'Click':'Drag',
  /** Whether a gamepad was used last. The words follow it, in an open menu too. True when that is new. */
  pad(on:boolean){
   if(pad===on)return false
   pad=on
   words()
   mark(pad&&open&&choices.length?marks[open]??0:-1)
   // The first answer to where a button is comes too late, so ask before it matters.
   boxes()
   return true
  },
  step(dx:number,dy:number){if(choices.length)mark(toward(boxes(),marked,dx,dy))},
  pick(){tap(choices[Math.max(0,marked)]||'')},
  clear,read(){
   steady.drawn(performance.now())
   // The page scrolls a new menu to its top after everything else of the step that opened it.
   if(opened){opened=false;reveal()}
   const input={command,yaw,pitch,ax,az};command='';yaw=pitch=0;return input
  },
  menu(mode:string,label='',heading='',story:string|(()=>string)='',options:string[][]=[],mask=0){
   clear()
   shade.style.display=mode?'flex':'none'
   open=mode
   if(!mode){
     mark(-1)
     for(const id of Object.keys(marks))delete marks[id]
     canvas.focus()
     resume()
     return
   }
   letGo()
   const cover=mode==='title',side=mode==='dialogue'||mode==='end'||mode==='credits'
   badge.style.display=cover&&window.innerHeight>460?'flex':'none'
   hull.style.display=mode==='chart'?'block':'none'
   slots.forEach((slot,i)=>{
     const found=!!(mask&(1<<i))
     slot.style.borderStyle=found?'solid':'dashed'
     slot.style.background=found?'#ffc872':'#10313f'
     slot.textContent=found?'✓':''
   })
   body.style.letterSpacing=cover?'clamp(2px,.38vw,6px)':'normal'
   body.style.fontSize=cover?'clamp(12px,1.45vw,20px)':'clamp(16px,1.75vw,23px)'
   body.style.marginBottom=cover?'34px':'18px'
   title.style.letterSpacing=cover?'-2px':'normal'
   title.style.textShadow='0 2px 0 #93643c,0 6px 23px #041e2ca6'
   card.style.maxWidth=side&&window.innerWidth>680?'40%':'min(84%,600px)'
   card.scrollTop=0
   tag.textContent=label
   title.textContent=heading
   title.style.fontSize=mode==='title'?'clamp(42px,7vw,100px)':'clamp(26px,4vw,46px)'
   shade.style.background=(cover||side)&&!prefs.contrast?'linear-gradient(90deg,#042436f5 1%,#0d2e3cc9 29%,#0d2a38a1 41%,transparent 65%)':prefs.contrast?'#041d2bf9':'#041d2be0'
   choices=options.map(o=>o[0]);labels=options.map(o=>o[1]);tale=story
   words()
   buttons.forEach((b,i)=>{
     b.style.display=options[i]?'block':'none'
     b.style.background=i===0?'linear-gradient(140deg,#ffebad,#eab963 82%,#f4c678)':'linear-gradient(120deg,#104853ed,#0c2d3fed)'
     b.style.borderRadius=cover?'3px 13px 3px 13px':'5px'
     b.style.marginLeft=options[i]?.[0]==='n'&&mode!=='title'?'16px':'0'
     b.style.boxShadow='inset 0 0 0 2px #70502636,inset 0 0 0 3px #ffeca43b,0 3px 8px #06172440'
     b.style.color=i===0?'#142e36':'#ffedbf'
   })
   mark(pad&&choices.length?marks[mode]??0:-1)
   if(pad){opened=true;boxes()}
  },
  animate(time:number,cover:boolean){
    if(cover&&prefs.motion)wheel.style.transform='rotate('+Math.sin(time*.55)*14+'deg)'
  },
  hud(active:boolean,status:string,verb:string,note:string,state:string,loc:string,flight:boolean){
    // A ship is steered with keys, and the view goes with it.
    if(flight&&!flying)letGo()
    flying=flight
    const view=[active,status,verb,note,state,loc,flight,pad,prefs.touch,prefs.contrast,window.innerWidth].join('|')
    if(cached===view)return
    cached=view
    write(quest,active?status:'');write(prompt,active?verb:'');write(cue,active?note:'')
    write(save,state);write(nav,active?loc:'')
    touches.style.display=active?'block':'none'
    const touch=!pad&&(coarse||prefs.touch)
    const narrow=window.innerWidth<700
    if(!active)return
    quest.style.maxWidth=narrow?'48%':'60%'
    cue.style.top=flight&&(touch||pad&&narrow)?'24%':flight?'4%':narrow?'27%':!touch&&/^(WASD|Left stick)/.test(note)?'87%':'14%'
    cue.style.maxWidth=flight?'38%':'74%'
    // The names of buttons are longer than letters. Half the width, which is all it takes by itself, is not enough.
    cue.style.width=pad?'max-content':''
    prompt.style.bottom=touch&&narrow?'31%':'9%'
    root.style.fontSize=narrow?'13px':'15px'
    for(const n of [prompt,cue,quest])n.style.background=prefs.contrast?'#04141e':'linear-gradient(104deg,#062235f7,#113e4aec)'
    touchButtons.p.style.borderRadius='50%'
    touchButtons.p.style.minWidth='46px'
    touchButtons.p.style.padding='10px'
    nav.style.right=touch?'40%':'2%'
    disc.style.display=touch?'block':'none'
    for(const k of Object.keys(touchButtons))touchButtons[k].style.display=k==='p'||touch&&(!flight||[' ','shift','e'].includes(k))?'block':'none'
    if(touch){
      write(touchButtons[' '],flight?'Rise':'Jump');write(touchButtons.shift,flight?'Dive':'Run')
      write(touchButtons.e,flight?'Reset':'Use')
    }
  }
 }
}
