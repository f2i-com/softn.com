import { createProject, makeNode, type GameNode, type GameProject } from './project';
import type { FlatSettings } from './flat';
import type { SpriteSheet, TileKind, TileMap } from './sprites';

/** Ready pixel art, and levels written as rows of characters. */
const colors:Record<string,string>={
  k:'#1b1a2e',w:'#ffffff',g:'#8fdc6a',G:'#4cae50',d:'#2c7a48',b:'#a96f48',B:'#74462f',n:'#4d2f26',s:'#f6cba0',
  r:'#ef5350',R:'#a92f45',y:'#ffd84d',o:'#f59331',c:'#7fdcf5',u:'#4180e0',U:'#2a4b9f',p:'#c08ae6',P:'#7450ae',
  e:'#d5ddea',E:'#97a4bb',D:'#5c6780',N:'#343b52',
};
const noise=(x:number,y:number,seed:number)=>{
  let h=Math.imul(x+31,374761393)+Math.imul(y+17,668265263)+Math.imul(seed,1274126177);
  h=Math.imul(h^h>>>13,1274126177);
  return ((h^h>>>16)>>>0)/4294967296;
};
const paint=(w:number,h:number,pick:(x:number,y:number)=>string)=>
  Array.from({length:h},(_,y)=>Array.from({length:w},(_,x)=>pick(x,y)).join(''));
function sheet(frames:string[][],clips?:SpriteSheet['clips']):SpriteSheet {
  const used=new Set(frames.flat().join(''));
  return {width:frames[0][0].length,height:frames[0].length,
    palette:Object.fromEntries(Object.entries(colors).filter(([c])=>used.has(c))),frames,...(clips && {clips})};
}
const rows=(text:string)=>text.trim().split('\n').map(row=>row.trim());
/** The outline first, then the middle, from a shape that is one inside. */
const disc=(x:number,y:number,cx:number,cy:number,r:number)=>Math.hypot(x-cx,y-cy)<=r;

function hero():SpriteSheet {
  const body=rows(`
................
.....kkkkkk.....
....krrrrrrk....
...krrrrrrrrk...
...kRRRRRRRRkk..
...ksssskssksk..
...kssswkswkkk..
...ksssssssssk..
....kkssssskk...
....kuuuuuuk....
...kuuuyuyuuk...
...ksuuuuuusk...`),legs={
    stand:['....kUUUUUUk....','....kUUkkUUk....','....kBBkkBBk....','....kkkk.kkkk...'],
    wide:['....kUUUUUUk....','...kUUUkkUUUk...','..kBBkk..kkBBk..','...kkk.....kkk..'],
    pass:['....kUUUUUUk....','.....kUUUUk.....','.....kBBBBk.....','.....kkkkkk.....'],
    leap:['....kUUUUUUk....','...kUUkkkUUUk...','...kBBk..kkBBk..','....kk.....kk...'],
  };
  // One pixel lower, for a breath or a step.
  const low=[body[0],...body.slice(0,11)],up=['...ksk..........','...kskkkkkk.....',...body.slice(2)];
  return sheet([[...body,...legs.stand],[...low,...legs.stand],[...body,...legs.wide],[...low,...legs.pass],[...up,...legs.leap],[...body,...legs.leap],
    [...body,...legs.pass]],
  {idle:{frames:[0,0,0,1],fps:3},run:{frames:[2,3,2,6],fps:12},jump:{frames:[4],fps:1},fall:{frames:[5],fps:1},climb:{frames:[4,3],fps:6},swim:{frames:[5,3],fps:5}});
}
function walker():SpriteSheet {
  const face=(eye:string)=>eye;
  const front=rows(`
................
.....kkkkkk.....
....kbbbbbbk....
...kbbbbbbbbk...
...kbsssssssk...
...kskssssksk...
...ksssssssks...
....kssssssk....
....kGGGGGGk....
...kGGGyyGGGk...
...ksGGGGGGsk...
....kddddddk....`),back=[...front.slice(0,4),'...kbbbbbbbbk...','...kbbbbbbbbk...','...kbbbbbbbbk...','....kbbbbbbk....','....kGGGGGGk....','...kGGGGGGGGk...','...ksGGGGGGsk...','....kddddddk....'];
  const side=rows(`
................
.....kkkkkk.....
....kbbbbbbk....
...kbbbbbbbbk...
...kbbbssssk....
...kbbssksskk...
...kbbssssssk...
....kssssssk....
....kGGGGGk.....
...kGGGGGGGk....
....kGsGGGk.....
....kdddddk.....`);
  const a=['....kddkkddk....','....kBBk.kBk....','....kkk...kk....','................'],b=['....kddkkddk....','....kBk.kBBk....','....kk...kkk....','................'],
    s=['....kddkkddk....','....kBBkkBBk....','....kkkkkkkk....','................'];
  const at=(top:string[],legs:string[])=>[...top,...legs].map(face);
  return sheet([at(front,s),at(front,a),at(front,b),at(back,s),at(back,a),at(back,b),at(side,s),at(side,a),at(side,b)],
    {idle:{frames:[0],fps:1},'idle-down':{frames:[0],fps:1},'idle-up':{frames:[3],fps:1},'walk-down':{frames:[1,0,2,0],fps:8},
      'walk-up':{frames:[4,3,5,3],fps:8},'walk-side':{frames:[7,6,8,6],fps:8},walk:{frames:[7,6,8,6],fps:8}});
}
const slime=()=>{
  const blob=(squash:number)=>paint(16,16,(x,y)=>{
    const w=5.6+squash,h=4.6-squash,cy=15-h,dx=(x-7.5)/w,dy=(y-cy)/h,inside=(d:number)=>dx*dx+dy*dy<=d && y<15,edge=1;
    if(!inside(edge))return y===15 && Math.abs(dx)<.92 ? 'k' : '.';
    if(!inside(.66) && !(y>=13 && Math.abs(dx)<.8))return 'k';
    if(y===Math.round(cy) && (x===5 || x===10))return 'k';
    if(y===Math.round(cy)-1 && (x===5 || x===10))return 'w';
    return dy<-.35 && dx<.1 ? 'w' : dy>.45 ? 'd' : dy<.05 ? 'g' : 'G';
  });
  return sheet([blob(0),blob(1.2)],{idle:{frames:[0,1],fps:4},walk:{frames:[0,1],fps:5}});
};
const bat=()=>sheet([rows(`
................
................
..kk........kk..
.kPPk.k..k.kPPk.
.kPPPkPkkPkPPPk.
kPPPPPPPPPPPPPPk
kPPkPPwPPwPPkPPk
kPk.kPkPPkPk.kPk
.k..kPPPPPPk..k.
.....kPwwPk.....
......kkkk......
................
................
................
................
................`),rows(`
................
................
................
......k..k......
.....kPkkPk.....
.....kPPPPk.....
..kkkPwPPwPkkk..
.kPPPPkPPkPPPPk.
kPPPPPPPPPPPPPPk
kPPkkPPwwPPkkPPk
kPk..kkkkkk..kPk
.k............k.
................
................
................
................`)],{idle:{frames:[0,1],fps:8},walk:{frames:[0,1],fps:8}});
const coin=()=>sheet([5.4,3.6,1.3,3.6].map(r=>paint(16,16,(x,y)=>{
  const d=Math.hypot((x-7.5)/r,(y-7.5)/5.4);
  return d>1 ? '.' : d>.78 && r>2 ? 'k' : d>.56 || r<2 ? 'o' : (x-7.5)/r+(y-7.5)/5.4<-.2 ? 'w' : 'y';
})),{idle:{frames:[0,1,2,3],fps:8}});
const heart=()=>sheet([rows(`
................
................
...kkk...kkk....
..krrrk.krrrk...
.krwwrrkrrrrrk..
.krwrrrrrrrrrk..
.krrrrrrrrrrRk..
.krrrrrrrrrrRk..
..krrrrrrrrRk...
...krrrrrrRk....
....krrrrRk.....
.....krrRk......
......krk.......
.......k........
................
................`)]);
const flag=(cloth:string,shade:string)=>sheet([0,1].map(wave=>paint(16,16,(x,y)=>{
  if(x===3 || x===4)return x===3 ? 'E' : 'D';
  if(y===15 && x>1 && x<7)return 'D';
  const sway=Math.round(Math.sin(x*.9+wave*2.2)*.8),top=2+sway,bottom=8+sway-Math.floor((x-5)/4);
  return x>4 && x<14 && y>=top && y<=bottom ? y===bottom ? shade : cloth : '.';
})),{idle:{frames:[0,1],fps:4}});
/** Soil and grass, stone, brick, planks, spikes, ladder, water, crate, spring and a floor for games seen from above. */
const tiles=()=>{
  const soil=(x:number,y:number)=>{const n=noise(x>>1,y>>1,3);return n<.14 ? 'n' : n>.9 ? 's' : noise(x,y,5)<.22 ? 'B' : 'b';};
  const blade=(x:number)=>3+Math.floor(noise(x,1,8)*4);
  const block=(x:number,y:number,light:string,mid:string,dark:string)=>x===0 || y===0 ? light : x===15 || y===15 ? dark : noise(x>>1,y>>1,9)<.12 ? dark : mid;
  const brick=(x:number,y:number)=>{const row=y>>2,u=(x+(row%2)*4)%8;return y%4===3 || u===7 ? 'N' : y%4===0 ? 'r' : noise(x>>2,row,4)<.3 ? 'R' : 'R';};
  return sheet([
    paint(16,16,soil),
    paint(16,16,(x,y)=>y===0 ? 'g' : y<blade(x)-1 ? noise(x,y,2)<.3 ? 'g' : 'G' : y<blade(x) ? 'd' : soil(x,y)),
    paint(16,16,(x,y)=>block(x,y,'e','E','D')),
    paint(16,16,brick),
    paint(16,16,(x,y)=>y>6 ? '.' : y===0 ? 's' : y===6 ? 'n' : x%8===7 ? 'B' : noise(x>>2,y,6)<.25 ? 'B' : 'b'),
    paint(16,16,(x,y)=>{const u=Math.abs(x%8-3.5),h=15-u*3.3;return y<16-h ? '.' : u<.6 && y<16-h+3 ? 'w' : x%8<4 ? 'e' : 'D';}),
    paint(16,16,(x,y)=>x===3 || x===12 ? 'b' : x===4 || x===13 ? 'n' : x>4 && x<12 && y%5===2 ? 'b' : x>4 && x<12 && y%5===3 ? 'n' : '.'),
    paint(16,16,(x,y)=>noise(x>>2,y,7)<.12 ? 'c' : 'u'),
    paint(16,16,(x,y)=>{const e=Math.round(Math.sin(x*.8)*1+1);return y<e ? '.' : y===e ? 'w' : y===e+1 ? 'c' : noise(x>>2,y,7)<.12 ? 'c' : 'u';}),
    paint(16,16,(x,y)=>x===0 || y===0 || x===15 || y===15 ? 'k' : x===1 || y===1 || x===14 || y===14 ? 's' : Math.abs(x-y)<2 || Math.abs(15-x-y)<2 ? 'B' : 'b'),
    paint(16,16,(x,y)=>y<6 ? '.' : y<9 ? x>0 && x<15 ? y===6 ? 'w' : 'r' : '.' : y<14 ? (x+y)%4<2 && x>3 && x<12 ? 'E' : '.' : 'N'),
    paint(16,16,(x,y)=>{const n=noise(x,y,12);return n<.07 ? 'g' : n>.93 ? 'd' : 'G';}),
    paint(16,16,(x,y)=>{const n=noise(x>>1,y>>1,14);return y>11 ? n<.3 ? 'n' : 'B' : y===11 ? 'd' : n<.3 ? 'g' : n>.75 ? 'd' : 'G';}),
    paint(16,16,(x,y)=>x===0 || y===0 ? 'D' : noise(x>>1,y>>1,15)<.1 ? 'D' : (x>>3)+(y>>3)&1 ? 'E' : 'e'),
    paint(16,16,(x,y)=>{const n=noise(x>>1,y>>1,14);return n<.3 ? 'g' : n>.75 ? 'd' : 'G';}),
  ]);
};
const tree=()=>sheet([paint(24,32,(x,y)=>{
  const puffs=[[12,9,8],[6,13,5.6],[18,13,5.6],[12,15,7]] as const,inside=(k:number)=>puffs.some(([cx,cy,r])=>disc(x,y,cx-.5,cy,r-k));
  if(inside(1))return x+y<18 && noise(x>>1,y>>1,21)<.7 ? 'g' : noise(x>>1,y>>1,22)<.28 || y>17 ? 'd' : 'G';
  if(inside(0))return 'k';
  return y>18 && x>9 && x<14 ? x===10 || x===13 ? 'k' : x===11 ? 'b' : 'B' : '.';
})]);
const cloud=()=>sheet([paint(32,16,(x,y)=>[[9,10,5],[16,7,6.4],[23,10,5]].some(([a,b,r])=>disc(x,y,a,b,r)) && y<14 ? y>10 ? 'e' : 'w' : '.')]);
/** Two rows of far hills that repeat from side to side. */
const hills=()=>{
  const line=(x:number,a:number,b:number,s:number)=>a+b*Math.sin((x/64)*6.2832*s+s)+b*.5*Math.sin((x/64)*12.566+s*2);
  return {width:64,height:32,palette:{f:'#8fb8c9',F:'#6d9fb0'},frames:[paint(64,32,(x,y)=>y>line(x,20,3.4,1) ? 'F' : y>line(x,10,5,2) ? 'f' : '.')]} satisfies SpriteSheet;
};
const stars=()=>sheet([paint(64,64,(x,y)=>{const n=noise(x,y,33);return n>.994 ? 'w' : n>.988 ? 'E' : n>.981 ? 'D' : '.';})]);
const ship=()=>sheet([rows(`
.......kk.......
......kwek......
......kweEk.....
.....kwccEk.....
.....kwccEk.....
.....kweeEk.....
....kwweeEEk....
..kkkweeeEEkkk..
.kruwweeeEEUrRk.
.kruweeeeEEUrRk.
.kruweeeeEEUrRk.
.krrkkeeEEkkrRk.
..kk..koyk..kk..
......koyk......
.......oo.......
................`)]);
const raider=()=>sheet([rows(`
................
...kk......kk...
..kRRk....kRRk..
..krRRk..kRRrk..
.krrrRRkkRRrrrk.
.krrrrRRRRrrrrk.
krrkrrrrrrrrkrrk
krrykrrrrrrkyrrk
krrrrrrrrrrrrrrk
.kRRrrrrrrrrRRk.
..kRRkkrrkkRRk..
...kk..kk..kk...
................
................
................
................`)]);
const rock=()=>sheet([paint(16,16,(x,y)=>{
  const a=Math.atan2(y-7.5,x-7.5),r=6.4+Math.sin(a*3+1)*.8+Math.sin(a*5)*.6,d=Math.hypot(x-7.5,y-7.5);
  return d>r ? '.' : d>r-1 ? 'k' : noise(x>>1,y>>1,41)<.16 ? 'N' : x+y<13 ? 'E' : 'D';
})]);
const bolt=()=>sheet([rows(`
........
..oooo..
.oyyyyo.
oywwwwyo
oywwwwyo
.oyyyyo.
..oooo..
........`)]);

const kit={hero,walker,slime,bat,coin,heart,tiles,tree,cloud,hills,stars,ship,raider,rock,bolt,
  goal:()=>flag('G','d'),post:()=>flag('u','U')} satisfies Record<string,()=>SpriteSheet>;
export type KitSprite=keyof typeof kit;
export const kitSprites=Object.keys(kit) as KitSprite[];
/** A fresh copy of a ready sheet, to use as it is or to repaint. */
export const kitSheet=(name:KitSprite)=>kit[name]();
/** Frames of the \`tiles\` sheet. */
export const kitTiles={soil:0,grass:1,stone:2,brick:3,planks:4,spikes:5,ladder:6,water:7,waves:8,crate:9,spring:10,lawn:11,hedge:12,floor:13,leaves:14} as const;

const tile=(frame:keyof typeof kitTiles,touch?:TileKind['touch'],top?:keyof typeof kitTiles):TileKind=>
  ({sheet:'tiles',frame:kitTiles[frame],...(top && {top:kitTiles[top]}),...(touch && {touch})});
/** What the characters of a level mean when a key does not say otherwise. */
export const levelTiles:Record<FlatSettings['view'],Record<string,TileKind>>={
  side:{'#':tile('soil','solid','grass'),'=':tile('stone','solid'),'%':tile('brick','solid'),'-':tile('planks','platform'),'^':tile('spikes','hurt'),
    'H':tile('ladder','ladder'),'~':tile('water','water','waves'),'X':tile('crate','solid'),'S':tile('spring','bounce')},
  top:{'#':{...tile('leaves','solid'),bottom:kitTiles.hedge},'=':tile('stone','solid'),'%':tile('brick','solid'),',':tile('lawn'),'_':tile('floor'),
    '~':tile('water','solid'),'^':tile('spikes','hurt'),'X':tile('crate','solid')},
};
type Piece=Omit<Partial<GameNode>,'kind'> & {name:string};
/** Characters that stand for an object in place of a tile. */
export const levelPieces:Record<string,(view:FlatSettings['view'])=>Piece>={
  P:view=>({name:'Player',role:'player',sprite:{sheet:view==='side' ? 'hero' : 'walker',clip:'idle'}}),
  o:()=>({name:'Coin',role:'pickup',scale:[.75,.75,1],sprite:{sheet:'coin',clip:'idle'}}),
  s:view=>({name:'Slime',sprite:{sheet:'slime',clip:'walk'},flat:{touch:'hurt',stomp:view==='side',move:{kind:view==='side' ? 'walk' : 'chase',speed:1.6}}}),
  b:()=>({name:'Bat',sprite:{sheet:'bat',clip:'idle'},flat:{touch:'hurt',stomp:true,move:{kind:'fly',speed:2.2,by:[3,.8]}}}),
  M:()=>({name:'Moving platform',sprite:{sheet:'tiles',frame:kitTiles.crate,repeat:[2,1]},scale:[2,.6,1],flat:{touch:'solid',move:{kind:'fly',speed:2,by:[4,0]}}}),
  C:()=>({name:'Checkpoint',scale:[1.2,1.2,1],sprite:{sheet:'post',clip:'idle'},flat:{touch:'checkpoint'}}),
  F:()=>({name:'Goal',scale:[1.6,1.6,1],sprite:{sheet:'goal',clip:'idle'},flat:{touch:'goal'}}),
  T:()=>({name:'Tree',scale:[3,4,1],sprite:{sheet:'tree'}}),
};

const kitPieces={
  level:()=>({name:'Level'}),
  player:levelPieces.P,coin:levelPieces.o,slime:levelPieces.s,bat:levelPieces.b,platform:levelPieces.M,
  checkpoint:levelPieces.C,goal:levelPieces.F,tree:levelPieces.T,
  heart:()=>({name:'Heart',role:'pickup',scale:[.8,.8,1],sprite:{sheet:'heart'}}),
  ship:()=>({name:'Ship',role:'player',scale:[1.4,1.4,1],sprite:{sheet:'ship'}}),
  raider:()=>({name:'Raider',scale:[1.2,1.2,1],sprite:{sheet:'raider'},flat:{touch:'hurt',move:{kind:'fly',speed:2,by:[3,0]}}}),
  rock:()=>({name:'Rock',scale:[1.4,1.4,1],sprite:{sheet:'rock'},flat:{touch:'hurt',health:2,move:{kind:'fly',speed:2,by:[0,-4]}}}),
  cloud:()=>({name:'Cloud',scale:[4,2,1],sprite:{sheet:'cloud'},flat:{parallax:.85}}),
  hills:()=>({name:'Hills',scale:[48,8,1],sprite:{sheet:'hills',repeat:[3,1]},flat:{parallax:.7}}),
  stars:()=>({name:'Stars',scale:[48,24,1],sprite:{sheet:'stars',repeat:[6,3]}}),
} satisfies Record<string,(view:FlatSettings['view'])=>Piece>;
export type FlatPiece=keyof typeof kitPieces;
/** Ready objects to add to a 2D scene one by one. */
export const flatPieces=Object.keys(kitPieces) as FlatPiece[];
const layers:Partial<Record<FlatPiece,number>>={level:0,player:.3,ship:.3,tree:-.3,cloud:-12,hills:-10,stars:-8};
/** A new object of the kit and the sheets it needs. The ones a project has already are kept. */
export function createFlatPiece(piece:FlatPiece,view:FlatSettings['view']='side',sheets:Record<string,SpriteSheet>={}) {
  const sprites={...sheets};
  if(piece==='level') {
    if(!sprites.tiles)sprites.tiles=kitSheet('tiles');
    const rows=view==='side' ? ['############','############'] : ['############',...Array<string>(6).fill('#,,,,,,,,,,#'),'############'];
    return {node:makeNode('tiles','new',{name:'Level',tiles:{size:1,rows,key:{...levelTiles[view]}}}),sprites};
  }
  const node=makeNode('sprite','new',{...kitPieces[piece](view),position:[0,0,layers[piece] ?? .1]}),{sheet}=node.sprite!;
  if(!sprites[sheet])sprites[sheet]=kitSheet(sheet as KitSprite);
  return {node,sprites};
}

export interface LevelText {
  rows:string[];
  view?:FlatSettings['view'];
  /** World units for one character. */
  size?:number;
  /** More tiles, or others in place of the ready ones. */
  key?:Record<string,TileKind>;
  /** For the names of the new objects. */
  id?:string;
}
/** Turn rows of characters into a tile map and the objects that stand in it. The
 * last row stands on y = 0, and the first column begins at x = 0. */
export function levelFromText({rows:text,view='side',size=1,key={},id='map'}:LevelText,sheets:Record<string,SpriteSheet>={}) {
  if(!Array.isArray(text) || !text.length || text.some(row=>typeof row!=='string'))throw new Error('Write the level as an array of rows.');
  const known:Record<string,TileKind>={...levelTiles[view],...key},nodes:GameNode[]=[],used:Record<string,TileKind>={},sprites={...sheets};
  const high=text.length,unknown=new Set<string>();
  let count=0;
  const map=text.map((row,r)=>[...row].map((char,c)=>{
    if(char==='.' || char===' ')return '.';
    if(Object.prototype.hasOwnProperty.call(known,char)){used[char]=known[char];return char;}
    const piece=levelPieces[char]?.(view);
    if(!piece){unknown.add(char);return '.';}
    const {scale=[1,1,1],...rest}=piece,tall=scale[1]*size;
    nodes.push(makeNode('sprite',id+'-'+piece.name.toLowerCase().replace(/ /g,'-')+'-'+ ++count,{...rest,scale:[scale[0]*size,tall,1],
      // Stand on the square below, and float when round things fill less than a square.
      position:[(c+.5)*size,(high-1-r)*size+(char==='o' ? size/2 : tall/2),piece.role==='player' ? .3 : char==='T' ? -.3 : .1]}));
    // From above, what stands on a floor needs the floor under it.
    const floor=view==='top' ? row[c-1] && !levelPieces[row[c-1]] ? row[c-1] : row[c+1] : '.';
    return floor && known[floor] && !known[floor].touch ? floor : '.';
  }).join(''));
  if(unknown.size)throw new Error('The level uses '+[...unknown].join(' ')+' without a meaning. Tiles: '+Object.keys(known).join(' ')+
    '. Objects: '+Object.keys(levelPieces).join(' ')+'. Add others to key.');
  for(const row of map)for(const char of row)if(char!=='.')used[char]=known[char];
  const wanted=new Set([...Object.values(used).map(t=>t.sheet),...nodes.map(n=>n.sprite!.sheet)]);
  for(const name of wanted)if(name && !sprites[name] && Object.prototype.hasOwnProperty.call(kit,name))sprites[name]=kitSheet(name as KitSprite);
  const tiles:TileMap={size,rows:map,key:used};
  if(Object.keys(used).length)nodes.unshift(makeNode('tiles',id,{name:'Level',tiles}));
  return {nodes,sprites};
}

export const flatTemplates=['platformer','adventure','shooter','blank'] as const;
export type FlatTemplate=typeof flatTemplates[number];
/** A 2D game to begin with. Each one can be played at once. */
export function createFlatProject(template:FlatTemplate='platformer',name='2D game'):GameProject {
  const base:GameProject={...createProject(name),sun:0,fill:0,speed:7.5,background:'#9fd8f0',renderer:'webgl2',
    flat:{view:'side'},sprites:{},camera:{position:[0,6,30],target:[0,6,0],orthoHeight:12}};
  const lives={items:[{id:'lives',kind:'text' as const,at:'top-left' as const,text:'♥ {lives}'},{id:'coins',kind:'score' as const,at:'top-right' as const}]};
  if(template==='platformer') {
    const {nodes,sprites}=levelFromText({rows:[
      '........................................................................',
      '........................................................................',
      '........................................................................',
      '.............................................................o..........',
      '......................................oooC..................---.........',
      '...................................H=======......................b......',
      '..........ooo.............o........H...................o..o.............',
      '..........---............---.......H.........M.........%%%%.............',
      '.................X.................H............................%.......',
      '..P.....T...s...XX...T.........s.T.H.......S........s....T.....%%.T..F..',
      '#########################~~~#################^^^^^######################',
      '#########################~~~############################################',
    ],view:'side'});
    return {...base,sprites:{...sprites,hills:kitSheet('hills'),cloud:kitSheet('cloud')},nodes:[
      makeNode('sprite','hills',{name:'Hills',position:[8,1.2,-10],scale:[96,8,1],sprite:{sheet:'hills',repeat:[6,1]},flat:{parallax:.7}}),
      ...[4,19,33,51].map((x,i)=>makeNode('sprite','cloud-'+i,{name:'Cloud '+(i+1),position:[x*.45-2,4+i%2*1.5,-12],scale:[4,2,1],sprite:{sheet:'cloud'},flat:{parallax:.85}})),
      ...nodes],flat:{view:'side',lives:3},hud:{...lives,title:{title:name,text:'Reach the flag. Jump on slimes and bats.'},
      win:{title:'You made it!'},lose:{title:'Out of lives'}}};
  }
  if(template==='adventure') {
    const {nodes,sprites}=levelFromText({view:'top',rows:[
      '########################',
      '#,,,,,,,,#,,,,,,,,,,,,,#',
      '#,P,,,,,,#,,o,,,,,s,,,,#',
      '#,,,,,,,,,,,,,,####,,,,#',
      '#,,,,####,,,,,,#__%,,o,#',
      '#,,o,#~~#,,,,,,#_o%,,,,#',
      '#,,,,#~~#,,,,,,%__%,,,,#',
      '#,,,,####,,s,,,%_%%,,,,#',
      '#,,,,,,,,,,,,,,,,,,,,,,#',
      '####,,,,,,###,,,,,,~~~~#',
      '#,,,,o,,,,#,,,,,,,,~~~~#',
      '#,,,,,,,,,#,,,s,,o,,,,,#',
      '#,,,,,,,,,#,,,,,,,,,,,,#',
      '########################',
    ]});
    return {...base,speed:5,background:'#2c7a48',sprites,nodes,camera:{position:[0,0,30],target:[0,0,0],orthoHeight:10},
      flat:{view:'top',lives:3,hurt:'knock'},hud:{...lives,title:{title:name,text:'Find every coin and keep away from the slimes.'},
      win:{title:'All found!'},lose:{title:'Try again'}}};
  }
  if(template==='shooter') {
    const foes=Array.from({length:12},(_,i)=>makeNode('sprite','raider-'+(i+1),{name:'Raider '+(i+1),position:[-6+i%6*2,4.6-Math.floor(i/6)*1.7,0],
      scale:[1.2,1.2,1],sprite:{sheet:'raider'},flat:{touch:'hurt',health:1+Math.floor(i/6),move:{kind:'fly',speed:2+Math.floor(i/6)*.6,by:[2.6,i%2 ? -1.4 : -2.4]}}}));
    return {...base,speed:9,background:'#0b1022',bloom:.5,sprites:{stars:kitSheet('stars'),ship:kitSheet('ship'),raider:kitSheet('raider'),bolt:kitSheet('bolt')},
      camera:{position:[0,0,30],target:[0,0,0],orthoHeight:14},
      nodes:[makeNode('sprite','stars',{name:'Stars',position:[0,0,-8],scale:[48,24,1],sprite:{sheet:'stars',repeat:[6,3]}}),
        makeNode('sprite','ship',{name:'Ship',role:'player',position:[0,-5,0],scale:[1.4,1.4,1],sprite:{sheet:'ship'}}),...foes],
      flat:{view:'top',lives:3,hurt:'knock',follow:false,facing:'none',shot:{sheet:'bolt',size:.5,speed:16,every:.22,aim:'up'}},
      graph:{nodes:[{id:'tick',kind:'update',x:60,y:60,next:'all'},{id:'all',kind:'number',name:'defeated',compare:'>=',value:12,x:340,y:60,next:'won'},
        {id:'won',kind:'end',result:'win',x:620,y:60}]},
      hud:{items:[{id:'lives',kind:'text',at:'top-left',text:'♥ {lives}'},{id:'down',kind:'text',at:'top-right',text:'{defeated} / 12'}],
        title:{title:name,text:'Hold F to fire.'},win:{title:'Sector clear'},lose:{title:'Ship lost'}}};
  }
  return base;
}
