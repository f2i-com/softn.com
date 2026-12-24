import {test} from 'node:test'
import assert from 'node:assert/strict'
import driftwood from '../projects/Driftwood.game.json' with {type:'json'}
import {openPage} from '../../pad-page.mjs'
import {initial} from '../src/save.ts'
import {toward} from '../src/pad.ts'

const option='#actions button'
let pages=0
/** The first island as somebody finds it, with this journey in the logbook. */
async function quay(t,record=null,mouse){
  let saved=record
  // The script keeps one journey for its page.
  const {createHooks}=await import('../src/game.ts?page='+ ++pages)
  const page=await openPage(t,{project:driftwood,createHooks,mouse,session:{id:'home',levels:[],open(){}},
    async fetch(_,options){
      if(options?.method){const {expectedRevision,record}=JSON.parse(options.body);saved={...record,revision:expectedRevision+1}}
      return {ok:true,status:200,json:async()=>structuredClone({record:saved})}
    }})
  const view=()=>{const e=page.game.camera.matrixWorld.elements;return Math.atan2(-e[8],e[10])}
  return Object.assign(page,{menu:()=>page.text('#heading'),mark:()=>page.marked(option),
    /** Where the camera looks, over the courier’s shoulder: to the right is more. */
    view,
    saved:()=>saved,
    async walk(x,z){
      for(let i=0;i<900;i++){
        const p=page.game.player.position,dx=x-p.x,dz=z-p.z,far=Math.hypot(dx,dz)
        if(far<.35)break
        page.hold([],{lx:dx/far*Math.min(1,.5+far),ly:dz/far*Math.min(1,.5+far)})
        await page.frame()
      }
      page.hold();await page.frame(2)
    }})
}

test('a gamepad goes through the menus, and each comes back to where it was',async t=>{
  const page=await quay(t)
  assert.deepEqual(page.buttons(option),['New Game    N','Settings    O'])
  assert.equal(page.mark(),'')
  await page.tap('down')
  assert.equal(page.mark(),'New Game','the first press only shows the choice, without its letter')
  await page.tap('down','south')
  assert.equal(page.menu(),'Settings')
  await page.tap('right')
  assert.match(page.mark(),/^Music +60%/)
  await page.tap('south')
  assert.match(page.mark(),/^Music +80%/,'A changes it and stays there')
  page.hold([],{ly:1});await page.frame(6);page.hold();await page.frame(2)
  assert.match(page.mark(),/^Effects/,'one lean of the stick is one step')
  await page.tap('east')
  assert.equal(page.menu(),'Skybound')
  assert.equal(page.mark(),'Settings')
  await page.tap('up','south','south','start')
  assert.equal(page.menu(),'Journey paused')
  assert.match(page.text('#story'),/Left stick +Walk .* A \/ Cross +Jump/)
  await page.tap('left','south')
  assert.equal(page.menu(),'Start again?')
  assert.equal(page.mark(),'Keep journey')
  await page.tap('south')
  assert.equal(page.mark(),'New Game')
  await page.key('x')
  assert.deepEqual(page.buttons(option),['Resume    P','Settings    O','Chart    C','New Game    N'])
  assert.match(page.text('#story'),/WASD +Walk/,'a key brings the letters back')
  await page.tap('start')
  assert.equal(page.menu(),'')
  await page.tap('select')
  assert.equal(page.menu(),'Courier’s log')
  await page.tap('select')
  assert.equal(page.menu(),'')
})

test('a gamepad walks as far as it leans, looks, jumps and talks',async t=>{
  const page=await quay(t),{game}=page
  await page.tap('south')
  assert.match(page.text('#prompt'),/^A \/ Cross +Skip$/)
  await page.tap('south')
  assert.match(page.text('#cue'),/Left stick +Walk .* Right stick +Look/)
  const steps=async lean=>{const from=game.player.position.z;page.hold([],{ly:-lean});await page.frame(30);page.hold();await page.frame(20);return from-game.player.position.z}
  const slow=await steps(.5),fast=await steps(1)
  assert.ok(slow>.3&&fast>1.6*slow,'half a lean goes '+slow+' and a full one '+fast)
  const north=page.view()
  page.hold([],{rx:1});await page.frame(20);page.hold();await page.frame(2)
  assert.ok(page.view()>north+.5,'to the right')
  await page.tap('right-stick')
  assert.equal(page.view(),north)
  const ground=game.player.position.y
  page.hold('south');await page.frame(8)
  assert.ok(game.player.position.y>ground+.1)
  page.hold();await page.frame(60)
  await page.walk(4,6)
  assert.match(page.text('#prompt'),/^X \/ Square +Talk to Mara$/)
  await page.tap('west')
  assert.equal(page.menu(),'Mara')
  await page.tap('east')
  assert.equal(page.menu(),'')
  assert.ok(game.player.visible)
})

test('the journey ends and begins again with a gamepad',async t=>{
  const page=await quay(t,{...initial(),revision:3,parts:7,repaired:true,hasChart:true,lessonDone:true,bellStep:3,beaconLit:true,checkpoint:'homecoming'})
  await page.tap('south')
  assert.equal(page.menu(),'')
  await page.walk(-3,8);await page.walk(-6,10)
  await page.tap('west')
  assert.match(page.text('#prompt'),/Skip/)
  await page.tap('south')
  assert.equal(page.menu(),'A wind to carry us')
  await page.tap('right','south')
  assert.match(page.text('#story'),/original SoftN Game Studio adventure/)
  await page.tap('east','right','south','right')
  assert.equal(page.mark(),'Replace save')
  await page.tap('south','south')
  assert.match(page.text('#quest'),/0 \/ 3/)
  assert.equal(page.saved().finished,false)
})

test('a click holds the mouse to look with, and every menu gives it back',async t=>{
  const page=await quay(t,null,()=>''),{document,window}=page,view=page.$('#view')
  await page.click(page.$('#option0'))
  assert.ok(page.held(),'who begins with the mouse has clicked already')
  await page.key('e')
  assert.match(page.text('#cue'),/Click +Look/)
  const north=page.view()
  await page.send(window,'mousemove',{dx:200})
  assert.ok(Math.abs(page.view()-north)<.01,'the first movement is the browser’s own')
  for(const dx of [60,120,200])await page.send(window,'mousemove',{dx})
  await page.frame(2)
  assert.ok(page.view()>north+.3,'to the right')
  await page.key('p')
  assert.equal(page.menu(),'Journey paused')
  assert.ok(!page.held())
  await page.key('p')
  assert.ok(page.held(),'and takes it again')
  page.lend(null);await page.frame(2)
  assert.equal(page.menu(),'Journey paused','Escape, which the browser keeps to itself')
  await page.click(page.$('#option0'))
  assert.equal(page.menu(),'')
  assert.ok(page.held())
  await page.walk(4,6)
  await page.click(view)
  assert.equal(page.menu(),'Mara','without a pointer any click presses the prompt')
  assert.equal(document.pointerLockElement,null)
})

test('jumps that no hand makes do not turn the view, with raw movement and without',async t=>{
  for(const first of ['','NotSupportedError']){
    let asked=0
    const page=await quay(t,null,()=>asked++?'':first),{window}=page
    await page.click(page.$('#option0'))
    assert.ok(page.held());assert.equal(asked,first?2:1,'asked for again, without')
    await page.key('e')
    await page.send(window,'mousemove',{dx:1})
    const north=page.view()
    // As a remote desktop sends them: away and back, and out of a mouse at rest.
    for(const dx of [560,-900,700,2,1196,-3])await page.send(window,'mousemove',{dx})
    await page.frame(2)
    assert.ok(Math.abs(page.view()-north)<.03,'still there')
    for(const dx of [60,150,260])await page.send(window,'mousemove',{dx})
    await page.frame(2)
    assert.ok(page.view()>north+.3,'a hand does')
  }
})

test('a finger, and a mouse that a browser keeps, drag the view as before',async t=>{
  const page=await quay(t,null,()=>'NotAllowedError'),view=page.$('#view')
  await page.key('n');await page.key('e')
  const drag=async kind=>{
    const from=page.view()
    await page.send(view,'pointerdown',{x:400,y:300,kind});await page.frame(2)
    await page.send(page.window,'pointermove',{x:500,y:300,kind});await page.send(page.window,'pointerup',{x:500,y:300,kind});await page.frame(2)
    return from-page.view()
  }
  const finger=await drag('touch')
  assert.ok(finger>.3,'the scene goes along with the finger')
  assert.equal(page.asked(),0)
  await page.key('f')
  assert.ok(Math.abs(await drag('mouse')-finger)<1e-9)
  assert.equal(page.asked(),1)
})

test('Escape is the journey’s own, and does not open the player’s pause as well',async t=>{
  const page=await quay(t)
  await page.key('n');await page.key('e')
  assert.ok((await page.key('Escape')).defaultPrevented)
  assert.equal(page.menu(),'Journey paused')
})

test('the choice that lies that way, over rows of different widths',()=>{
  const row=(y,...widths)=>{let x=0;return widths.map(width=>{const box={x,y,width,height:44};x+=width+7;return box})}
  const boxes=[...row(0,130,115,122,126),...row(51,174,127,148),...row(102,139,111,111)]
  assert.equal(toward(boxes,0,0,1),4)
  assert.equal(toward(boxes,1,0,1),5)
  assert.equal(toward(boxes,5,1,0),6)
  assert.equal(toward(boxes,2,0,1),6)
  assert.equal(toward(boxes,9,0,-1),6)
  assert.equal(toward(boxes,3,1,0),4,'past the end of a row comes the next')
  assert.equal(toward(boxes.map(()=>({x:0,y:0,width:0,height:0})),0,0,1),1,'nothing measured yet')
})
