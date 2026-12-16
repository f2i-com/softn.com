import assert from 'node:assert/strict'
import {readFileSync,writeFileSync} from 'node:fs'
import {centreOf} from '../../../../e2e/helpers/container.ts'
import {studio,root,dist} from '../tools/studio.mjs'
import {initial} from '../src/save.ts'
import {session} from './browser.mjs'

// Build disposable cockpit fixtures from the editable, release-script projects.
// Only skip the preflight story, expose telemetry on a hidden output, and stop
// before travel. All flight inputs go through the rendered player.
const fixtures=['Driftwood','Bellspire']
await studio(({bundleGame})=>{
  for(const name of fixtures){
    const child=name==='Bellspire'
    const scene=JSON.parse(readFileSync(root+'projects/'+name+'.game.json'))
    delete scene.levels
    delete scene.backend
    const record={...initial(),parts:7,repaired:true,hasChart:true,lessonDone:true,
      ...(child?{currentLevel:'bellspire',checkpoint:'ridgeDock',bellStep:3,beaconLit:true}:{checkpoint:'ship'})}
    const init='\n  init();'
    const finish='if (f.next === f.gates.length) {'
    assert.ok(scene.code.includes(init)&&scene.code.includes(finish),'Flight fixture hooks changed')
    scene.code=scene.code.replace(init,'\n  configure();prefs.assist=false;spawn('+JSON.stringify(record)+');board();')
      .replace(finish,`document.getElementById('score').textContent=JSON.stringify({
        x:f.x,y:f.y,z:f.z,speed:f.speed,heading:f.heading,next:f.next,dir:f.dir,lift,
        gates:f.gates.map(gate=>[gate.x,gate.y,gate.z]),assist:prefs.assist
      });
      if(f.next===f.gates.length)return;
      ${finish}`)
    writeFileSync(dist+'Touch-'+name+'.softn',bundleGame(scene))
  }
})
const {browser,ctx,open}=await session({hasTouch:true,viewport:{width:844,height:438}})
const report={}
try{
  for(const name of fixtures){
    const {page,shot,key,say,wait}=await open('Touch-'+name)
    const sample=async()=>JSON.parse(await say('#score'))
    const cdp=await ctx.newCDPSession(page)
    const delay=ms=>page.waitForTimeout(ms)
    const touch=(type,...points)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:points.map((point,i)=>({...point,id:i+1}))})
    const held=new Set()
    async function keys(...buttons){
      for(const k of held)if(!buttons.includes(k)){await key.up(k);held.delete(k)}
      for(const k of buttons)if(k&&!held.has(k)){await key.down(k);held.add(k)}
    }
    await wait('Hoop','#quest')
    await delay(400)
    const [stick,rise,dive,reset]=await Promise.all(['#stick','#keyJump','#keyRun','#keyUse'].map(s=>centreOf(page,s)))
    const start=await sample()
    assert.equal(start.assist,false)
    await touch('touchStart',stick,rise)
    await touch('touchMove',{x:stick.x+30,y:stick.y-35},rise)
    await delay(860)
    const up=await sample()
    await shot('touch-rise-'+name)
    await touch('touchEnd')
    assert.ok(up.heading>.16 && up.y>start.y+1.3 && up.speed>start.speed+1.2,'Touch climb, steer and throttle')
    await delay(170)
    const turned=await sample()
    await touch('touchStart',stick,dive)
    await touch('touchMove',{x:stick.x-44,y:stick.y},dive)
    await delay(455)
    const down=await sample()
    await touch('touchCancel')
    await delay(310)
    const cancelled=await sample()
    assert.ok(down.heading<turned.heading-.18 && down.y<turned.y-.85,'Touch descend and steer left')
    assert.ok(Math.abs(cancelled.y-down.y)<.75 && Math.abs(cancelled.heading-down.heading)<.16,'Touch cancellation')
    await page.touchscreen.tap(reset.x,reset.y)
    await delay(240)
    let f=await sample()
    assert.ok(Math.abs(f.z-start.z)<2 && f.y===start.y && Math.abs(f.heading)<.01,'Touch reset')
    report[name]={start,up,down,cancelled}
    console.log(name,up.y,up.heading,down.y,down.heading)
    // The last action was a touch on Reset. Space must still reach flight
    // immediately, without first refocusing the canvas with a mouse.
    await key.down('Space')
    await delay(450)
    await key.up('Space')
    const risen=await sample()
    console.log('Keyboard rise',risen)
    assert.ok(risen.y>f.y+.8)
    // Manual flight, assistance disabled. Operate normal keys based on
    // measured position, without setting velocities or granting any gates.
    const observed=[]
    let resetChecked=false
    const began=Date.now()
    while(f.next<f.gates.length){
      assert.ok(Date.now()-began<44000,'Timed out at '+JSON.stringify(f))
      if(observed.length<f.next){
        observed.push(f)
        console.log('Crossed',f.next,'at',f.x,f.y,f.z)
      }
      if(f.next===1&&!resetChecked&&Math.abs(f.z-f.gates[0][2])>11){
        await keys()
        await key.press('e')
        await delay(220)
        f=await sample()
        const [x,y,z]=f.gates[0]
        assert.ok(f.next===1&&Math.hypot(f.x-x,f.y-y,f.z-z)<1&&f.speed<2,'Last hoop reset')
        report[name].reset=f
        resetChecked=true
        await shot('manual-reset-'+name)
      }
      const [x,y,z]=f.gates[f.next]
      const yaw=Math.atan2((x-f.x)*-f.dir,Math.max(1,Math.abs(z-f.z)))-f.heading
      await keys('w',Math.abs(yaw)<.06?'':yaw>0?'d':'a',Math.abs(y-f.y)<.55?'':y>f.y?'Space':'Shift')
      await delay(46)
      f=await sample()
    }
    await keys()
    assert.ok(resetChecked)
    observed.push(f)
    assert.equal(observed.length,name==='Bellspire'?2:3)
    report[name].gates=observed
    console.log(name,'complete',observed.length)
    await shot('manual-last-'+name)
    await page.close()
  }
}finally{
  await browser.close()
  writeFileSync(dist+'touch-flight.json',JSON.stringify(report,null,2)+'\n')
}
