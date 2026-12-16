import {session} from './browser.mjs'
import {soundBank} from '../tools/sound.mjs'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
const simulated=process.argv.includes('--block')
console.log('SHA-256',createHash('sha256').update(readFileSync(new URL('../dist/Skybound.softn',import.meta.url))).digest('hex'),'simulated autoplay blocked on first play',simulated)
const {browser,open,ctx}=await session()
try{
await ctx.addInitScript(({bank,simulated})=>{
 const original=HTMLMediaElement.prototype.play
 const aud=[],outcomes=[],ids=new Map()
 let first=true
 window.audit=()=>({ever:aud.length,attempts:outcomes.slice(),live:aud.filter(a=>a.getAttribute('src')&&!a.ended&&!a.paused).map(a=>({id:ids.get(a),loop:a.loop,vol:+a.volume.toFixed(3),t:+a.currentTime.toFixed(3),ready:a.readyState,muted:a.muted}))})
 HTMLMediaElement.prototype.play=function(...args){
   if(!ids.has(this)){
     aud.push(this)
     ids.set(this,Object.keys(bank).find(id=>bank[id]===this.src)||this.src.slice(0,28))
   }
   const id=ids.get(this)
   if(simulated&&first&&this.loop){first=false;outcomes.push('simulated '+id);return Promise.reject(new DOMException('autoplay blocked','NotAllowedError'))}
   const p=original.apply(this,args)
   p.then(()=>outcomes.push('ok '+id),e=>outcomes.push(e.name+' '+id))
   return p
 }
},{bank:soundBank(),simulated})
const {page,key,say,wait}=await open('Skybound')
const delay=t=>page.waitForTimeout(t)
const tap=async k=>{await key.press(k);await delay(210)}
let from=0
async function sample(name,time=400,n){
 await delay(time)
 const data=await page.evaluate(()=>window.audit())
 console.log(name,JSON.stringify({...data,attempts:data.attempts.slice(from)}))
 from=data.attempts.length
 const loops=data.live.filter(a=>a.loop)
 if(n!=null)assert.equal(loops.length,n)
 assert.equal(new Set(loops.map(a=>a.id)).size,loops.length)
 return data
}
await wait('New Game','#actions')
await sample('title',800)
await tap('n')
await wait('Skip','#prompt')
await sample('intro',750)
await tap('e')
await wait('Mend','#quest')
const play=await sample('playing',700,2)
await tap('q')
await sample('cat',15)
await key.down('w');await delay(870);await key.up('w')
await sample('walking',70)
for(let i=0;i<4;i++){
 await tap('p')
 await sample('paused '+i,270,0)
 await tap('p')
 const r=await sample('resumed '+i,640,2)
 assert.deepEqual(r.live.filter(a=>a.loop).map(a=>a.id).sort(),['breeze','quay'])
 assert.ok(r.live.every(a=>a.t>0&&a.ready>=2&&!a.muted&&a.vol>0))
}
await tap('p');await tap('o');console.log('settings',await say('#actions'))
await tap('2');console.log('music toggle',await say('#actions'))
await tap('o');await tap('p')
await sample('changed volume',950)
async function change(k,n,expected){
 await tap('p');await tap('o')
 for(let i=0;i<n;i++)await tap(k)
 console.log('settings',await say('#actions'))
 await tap('o');await tap('p')
 const r=await sample('adjust '+k,850,expected.length)
 assert.deepEqual(r.live.filter(a=>a.loop).map(a=>a.id).sort(),expected)
}
await change('2',2,['breeze'])
await change('2',3,['breeze','quay'])
await change('3',2,['quay'])
const prior=from
await tap('q')
const silent=await sample('Sinder while effects muted',50,1)
assert.equal(silent.attempts.length,prior)
await change('1',1,[])
await change('3',3,[])
await change('1',3,['breeze','quay'])
await tap('p');await sample('final pause',400,0)
console.log('OK')
}finally{await browser.close()}
