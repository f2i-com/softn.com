// Release trailer edit list in seconds, for the reviewed 1280 x 720 WebM.
// For a fresh recording use the "Shot" times printed by tests/walk.mjs.
import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
const cuts=[[3.7,14.5],[17.2,20.4],[36.1,39.2],[44.4,47],[51.2,56.2],
  [60,64],[68.4,71.7],[73.2,78.3],[81,87],[99.2,102.4],[109.6,118.3]]
const duration=cuts.reduce((s,[a,b])=>s+b-a,0)
const files=['quay','sail','drums','flute','tower','finale']
const args=['-hide_banner','-loglevel','error','-y','-i','dist/Skybound-playthrough.webm']
for(const f of files)args.push('-i','assets/music/'+f+'.mp3')
const frames=cuts.map(([a,b])=>'gte(t,'+a+')*lt(t,'+b+')').join('+')
const mix=[
  "[0:v]select='"+frames+"',setpts=N/25/TB,crop=1280:672:0:48,fade=t=out:st="+(duration-.55)+":d=0.55[v]",
  '[1:a]atrim=duration=20.3,volume=.82[dock]',
  '[2:a][3:a][4:a]amix=inputs=3:weights=1|.55|.72:normalize=0,atrim=duration=11,volume=.76[air]',
  '[5:a]atrim=duration=9.5,volume=.77[tower]',
  '[6:a]atrim=duration=17.2,volume=.84[final]',
  '[dock][air]acrossfade=d=1:c1=tri:c2=tri[sky]',
  '[sky][tower]acrossfade=d=1:c1=tri:c2=tri[isle]',
  '[isle][final]acrossfade=d=1:c1=tri:c2=tri,afade=t=out:st='+(duration-2.1)+':d=2.1[a]'
].join(';')
execFileSync('ffmpeg',[...args,'-filter_complex',mix,'-map','[v]','-map','[a]',
  '-c:v','libx264','-threads','6','-preset','fast','-crf','20','-pix_fmt','yuv420p',
  '-c:a','aac','-movflags','+faststart','-shortest','dist/Skybound-gameplay.mp4'],
  {cwd:fileURLToPath(new URL('../',import.meta.url)),stdio:'inherit'})
