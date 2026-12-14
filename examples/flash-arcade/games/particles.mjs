// Rebuild with Flash Studio's AS3 compiler from a sibling zipp-flash
// checkout or ZIPP_FLASH_WEB. Run node particles.mjs --check for parity.
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const web = process.env.ZIPP_FLASH_WEB || path.resolve(here,'../../../../zipp-flash/web');
const compiler = path.join(web,'pkg-decompiler','zipp_flash_decompiler_wasm');
const {initSync, compileAuthoringProjectWithReport} = await import(pathToFileURL(compiler+'.js'));
initSync({module:await readFile(compiler+'_bg.wasm')});
const script = (await readFile(path.join(here,'particles.as'),'utf8')).replace(/^\uFEFF/,'').replaceAll('\r\n','\n');
const layers = [],library=[];
let n=0;
function layer(name,items,dest=layers){
  for(let i=0;i<items.length;i+=60){
    const elements=items.slice(i,i+60).map(e=>({...e,id:'e'+n++}));
    dest.unshift({name,id:'l'+n++,keyframes:[{startFrame:0,duration:1,elements}]});
  }
}
const shape=(shapeType,x,y,width,height,c)=>({kind:'shape',shapeType,x,y,width,height,fill:typeof c==='string'?{type:'solid',color:c}:c});
const oval=(x,y,r,c)=>shape('oval',x-r,y-r,r*2,r*2,c);
const glow=(x,y,r,color,alpha)=>oval(x,y,r,{type:'radial',stops:[{color,ratio:0,alpha},{color,ratio:1,alpha:0}]});
// A hand-layered night valley. Seeded randomness makes builds reproducible.
let seed=8131;
const rand=()=> (seed=Math.imul(seed,16807)>>>0)/4294967296;
const gradient=(...colors)=>({type:'linear',angle:90,stops:colors.map((color,i)=>({color,ratio:i/(colors.length-1)}))});
const sky=[shape('rect',0,0,640,480,gradient('#070926','#181144','#382771','#c2689a','#ffb370')),
  glow(130,245,245,'#395bef',.34),glow(465,167,225,'#a836ac',.32),glow(364,410,205,'#ff7432',.48)];
for(let i=0;i<132;i++){
  const x=rand()*640,y=rand()*350;
  const c=['#8cdff1','#c281bf','#ffe9a6','#967ddd'][i%4];
  sky.push(i%8?oval(x,y,.35+rand()*.8,c):glint(x,y,2+rand()*4,c));
}
sky.push(glow(523,89,84,'#ffb66a',.4),glow(523,89,43,'#ffcc96',.54),
  oval(523,89,24,'#ffecb3'),oval(533,81,23,'#382559'));
layer('Nightfall',sky);
const polygon=(pairs,c)=>({...shape('path',0,0,0,0,c),points:pairs.map(([x,y])=>({x,y})),closed:true});
for(let j=0;j<4;j++){
  const line=[];
  for(let x=0;x<=640;x+=16)line.push([x,363+30*j-61*Math.pow(Math.abs(x-320)/320,1.55)+17*Math.sin(x*.032+j*3)-18*rand()]);
  const color=['#693c79','#382762','#191a46','#080e2b'][j];
  const ridge=[polygon([...line,[640,480],[0,480]],color)];
  if(j>0)for(let i=0;i<line.length;i++){
    const [x,y]=line[i],h=(3+rand()*12+j*1.5)*(1+Math.pow(Math.abs(x-320)/320,5)*j*1.6);
    const tree=[[x,y-h]];
    for(const k of [0.5,0.8,1.2])tree.push([x+h*.19*k,y+h*(k-1)],[x+h*.073*k,y+h*(k-1.04)]);
    tree.push([x,y+12]);
    for(const k of [1.2,0.8,0.5])tree.push([x-h*.073*k,y+h*(k-1.04)],[x-h*.19*k,y+h*(k-1)]);
    ridge.push(polygon(tree,color));
  }
  layer('Ridge '+j,ridge);
}
function glint(x,y,r,c) {
  const points=Array.from({length:8},(_,i)=>{
    const a = i*Math.PI/4, d=i%2?r*.22:r;
    return {x:x+Math.cos(a)*d*.75,y:y+Math.sin(a)*d};
  });
  return {...shape('path',0,0,0,0,c),points,closed:true};
}
const instances=[];
function clip(name,art){
  const sub=[];layer(name,art,sub);
  library.push({id:name,name,kind:'movieclip',frameCount:1,layers:sub});
}
const palette=['#2cf9eb','#ff65b2','#ffbd43','#8e8fff'];
palette.forEach((c,i)=>clip('Spark'+i,[glow(0,0,22,c,.63),glow(0,0,11,c,.8),glint(0,0,11,c),glint(0,0,7,'#ffffff')]));
for(let i=0;i<76;i++)instances.push({kind:'instance',instanceName:'orb'+i,symbolId:'Spark'+i%4,x:310,y:190});
clip('Heart',[glow(0,0,70,'#ff7a85',.64),glow(0,0,38,'#ffbd47',.8),glint(0,0,35,'#ffca85'),glint(0,0,25,'#ffffff')]);
instances.push({kind:'instance',instanceName:'core',symbolId:'Heart',x:320,y:198});
layer('Orbit',instances);
layers[0].keyframes[0].script=script;
const project={ name:'Starweave',width:640,height:480,fps:36,bgColor:'#060a21',asVersion:3,swfVersion:10,compression:'cws',library,scenes:[{name:'Light',frameCount:1,layers}]};
const {swfBase64,warnings,scriptCount}=JSON.parse(compileAuthoringProjectWithReport(JSON.stringify(project)));
if(!scriptCount||warnings.length)throw Error(warnings.join(' / '));
const bytes=Buffer.from(swfBase64,'base64');
const out=path.join(process.env.FLASH_GAMES_OUT||here,'as3_particles.swf');
if(process.argv.includes('--check')){if(!(await readFile(out)).equals(bytes))throw Error('Rebuild AS3 particles');}else await writeFile(out,bytes);
console.log('Starweave',bytes.length,'bytes');
