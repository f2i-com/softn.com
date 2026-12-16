// Standalone offline review. The two input sets are unmodified player
// screenshots from consecutive playthroughs, never synthetic renders.
import {readFileSync,writeFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
const folder=fileURLToPath(new URL('../dist/',import.meta.url))
const png=path=>'data:image/png;base64,'+readFileSync(folder+path).toString('base64')
const scenes=[
 ['quay','Driftwood Quay','The offset camera keeps the courier, Sinder, Mara and distant beacon in view.'],
 ['title','Title screen','The compass on the ship and the new deck inlay also appear on the title screen.'],
 ['mara','Mara','The portrait focuses on the mechanic’s goggles, eyes and tools.'],
 ['village','Village','Individual paving stones, wildflowers, wind-shaped trees and more detailed roofs line the path.'],
 ['flight','First flight','Compare the shape of the distant islands, the sky, the rotor guards and the stern.'],
 ['dungeon','Bell chamber','Stone bands, hanging banners, new symbols and an inlaid floor guide the eye to the bells.'],
 ['restored','Beacon','Look below the gilded lantern roof for new stonework, pennants, overhangs and vines.'],
 ['ending','Sinder','The final close-up puts the focus on the companion and his new blanket.']
].map(([id,title,text])=>({title,text,old:png('first/screenshots/Skybound-'+id+'.png'),now:png('Skybound-'+id+'.png')}))
const page=`<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Skybound · Visual comparison</title>
<style>
*{box-sizing:border-box}
body{color:#fff0d2;background:radial-gradient(ellipse at top right,#174856,#061e2a 64%);margin:0;min-height:100vh;font:16px/1.45 system-ui,sans-serif}
main{max-width:1420px;margin:auto;padding:clamp(14px,3vw,42px)}
header,nav,footer{display:flex;align-items:center;gap:10px;flex-wrap:wrap}
header{justify-content:space-between;margin-bottom:20px}
h1{font:normal clamp(30px,4vw,58px) Georgia,serif;letter-spacing:-1px;margin:0}
small{color:#f0c982;font-weight:600;letter-spacing:.22em;text-transform:uppercase}
p{margin:12px 0 18px;color:#daeeea}
nav{gap:5px;margin-bottom:14px}
button{background:#0d303c;border:1px solid #ecc77b65;color:#ffedc9;padding:10px 15px;min-height:43px;font:600 .88rem system-ui;cursor:pointer;border-radius:3px 12px}
button:hover,button:focus-visible{border-color:#ffe8ad}
button[aria-pressed=true]{background:#f0cd84;color:#102d38}
figure{margin:0;position:relative;aspect-ratio:1280/672;overflow:hidden;border-radius:5px;box-shadow:0 14px 28px #0003;isolation:isolate;background:#061726}
img{display:block;position:absolute;bottom:0;left:0;width:100%;pointer-events:none}
#after{clip-path:inset(0 0 0 var(--split))}
#bar{position:absolute;top:0;bottom:0;left:var(--split);width:2px;background:#ffdda4;box-shadow:0 0 12px #081c29}
#bar::after{content:'‹  ›';position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);background:#103646;color:#ffe2a7;width:42px;height:42px;line-height:38px;font-size:21px;text-align:center;border-radius:50%;border:2px solid #f3d28a}
#range{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:.01;cursor:ew-resize;touch-action:pan-y}
figure:focus-within{outline:3px solid #edc77a;outline-offset:4px}
footer{justify-content:center;margin-top:16px}
footer span{font-size:14px;opacity:.84}
@media(max-width:680px){button{padding:8px 10px}nav{flex-wrap:nowrap;overflow-x:auto}nav button{flex-shrink:0}}
</style>
<main>
<header><h1>Skybound</h1><small>✦ The Shattered Isles</small></header>
<nav aria-label="Scene"></nav>
<figure><img id="before" alt=""><img id="after" alt=""><span id="bar"></span><input type="range" aria-label="Original on the left, updated on the right" min="0" max="100" value="0" id="range"></figure>
<footer><button data-value="100">Original</button><button data-value="50">Compare</button><button data-value="0">Updated</button><span>Drag across the image or use the arrow keys.</span></footer>
<p id="caption" aria-live="polite"></p>
</main>
<script>
const scenes=${JSON.stringify(scenes)},get=id=>document.getElementById(id)
const range=get('range')
function reveal(n){
  range.value=n
  document.querySelector('figure').style.setProperty('--split',n+'%')
  get('bar').hidden=n==0||n==100
  for(const b of document.querySelectorAll('footer button'))b.setAttribute('aria-pressed',b.dataset.value==n)
}
function scene(i){
  const v=scenes[i]
  get('before').src=v.old
  get('after').src=v.now
  get('before').alt=v.title+' · original'
  get('after').alt=v.title+' · updated'
  get('caption').textContent=v.text
  document.querySelectorAll('nav button').forEach((b,k)=>b.setAttribute('aria-pressed',k===i))
}
scenes.forEach((v,i)=>{
  const b=document.createElement('button')
  b.textContent=v.title
  b.onclick=()=>scene(i)
  document.querySelector('nav').appendChild(b)
})
range.oninput=()=>reveal(range.value)
for(const b of document.querySelectorAll('footer button'))b.onclick=()=>reveal(b.dataset.value)
scene(0)
reveal(0)
</script></html>`
writeFileSync(folder+'Skybound-Compare.html',page)
