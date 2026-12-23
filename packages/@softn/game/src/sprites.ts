import * as THREE from 'three';
import type { GameNode, GameProject } from './project';
import { imageUniform, validateTexture, type ShaderTexture } from './shader';

export interface SpriteClip { frames:number[]; fps:number; /** Stay on the last frame. */ once?:boolean }
/** Pictures for 2D games. Draw small ones as rows of characters, or cut up an image. */
export interface SpriteSheet {
  /** Pixels in one frame. */
  width:number;
  height:number;
  /** One character for each colour, #rrggbb or #rrggbbaa. A dot or a space is clear. */
  palette?:Record<string,string>;
  /** Rows from the top, for each frame. */
  frames?:string[][];
  /** Frames from left to right and from top to bottom. */
  image?:ShaderTexture;
  clips?:Record<string,SpriteClip>;
  /** Blend between pixels, for painted pictures. */
  smooth?:boolean;
}
export interface NodeSprite {
  sheet:string;
  /** The clip to begin with. */
  clip?:string;
  frame?:number;
  flip?:boolean;
  /** Lay the picture this many times across and up. */
  repeat?:[number,number];
}

export const tileTouches=['solid','platform','hurt','bounce','ladder','water','goal'] as const;
export type TileTouch=typeof tileTouches[number];
export interface TileKind {
  sheet?:string;
  frame?:number;
  /** Shown where the tile above is of another kind, like grass on soil. */
  top?:number;
  /** Shown where the tile below is of another kind, like the foot of a hedge. */
  bottom?:number;
  /** Without a sheet, a plain square. */
  color?:string;
  /** What it does to the player. Omit for a picture alone. */
  touch?:TileTouch;
}
/** One character for each square. The last row stands on the object's position. */
export interface TileMap { size:number; rows:string[]; key:Record<string,TileKind> }

export const maxSheets=64, maxSheetPixels=262144, maxTiles=8192;
const name=/^[a-zA-Z][\w-]{0,39}$/, whole=(n:unknown,lo:number,hi:number)=>Number.isInteger(n) && (n as number)>=lo && (n as number)<=hi;
const paint=/^#[0-9a-f]{6}([0-9a-f]{2})?$/i, hex=/^#[0-9a-f]{6}$/i;
const record=(v:unknown):v is Record<string,unknown>=>!!v && typeof v==='object' && !Array.isArray(v);
const clearPixel=(c:string)=>c==='.' || c===' ';

export function sheetFrames(sheet:SpriteSheet) {
  const {image}=sheet;
  return image ? Math.floor(image.width/sheet.width)*Math.floor(image.height/sheet.height) : sheet.frames!.length;
}

function validateSheet(id:string,s:SpriteSheet) {
  const bad=(why:string)=>{throw new Error('Sprite sheet '+id+': '+why);};
  if(!name.test(id))throw new Error('Name each sprite sheet with letters, digits, - or _.');
  if(!record(s) || !whole(s.width,1,512) || !whole(s.height,1,512))bad('use a frame of 1 to 512 pixels each way.');
  if(!!s.image===!!s.frames)bad('give it either pixel frames or an image.');
  let pixels=0;
  if(s.image) {
    validateTexture(s.image);
    if(!sheetFrames(s))bad('a frame is larger than its image.');
  } else {
    if(!Array.isArray(s.frames) || !s.frames.length || s.frames.length>256 || s.width>128 || s.height>128)
      bad('use 1 to 256 pixel frames of up to 128 by 128.');
    if(!record(s.palette) || Object.keys(s.palette).length>64)bad('it needs a palette of up to 64 colours.');
    for(const [char,value] of Object.entries(s.palette!))
      if([...char].length!==1 || clearPixel(char) || typeof value!=='string' || !paint.test(value))
        bad('palette entry "'+char+'" must be one character with a colour like #ff8800.');
    s.frames!.forEach((rows,i)=>{
      if(!Array.isArray(rows) || rows.length!==s.height)bad('frame '+i+' needs '+s.height+' rows.');
      rows.forEach((row,y)=>{
        if(typeof row!=='string' || row.length!==s.width)bad('row '+y+' of frame '+i+' needs '+s.width+' characters.');
        for(const c of row)if(!clearPixel(c) && !Object.prototype.hasOwnProperty.call(s.palette,c))bad('frame '+i+' uses "'+c+'", which the palette does not have.');
      });
    });
    pixels=s.width*s.height*s.frames!.length;
  }
  const count=sheetFrames(s);
  if(s.clips!==undefined) {
    if(!record(s.clips) || Object.keys(s.clips).length>32)bad('use up to 32 clips.');
    for(const [clip,c] of Object.entries(s.clips!))
      if(!name.test(clip) || !record(c) || !Array.isArray(c.frames) || !c.frames.length || c.frames.length>256 ||
         c.frames.some(f=>!whole(f,0,count-1)) || !(typeof c.fps==='number' && c.fps>0 && c.fps<=60) ||
         (c.once!==undefined && typeof c.once!=='boolean'))
        bad('clip '+clip+' needs frames from 0 to '+(count-1)+' and up to 60 a second.');
  }
  return pixels;
}

/** Sheets, sprites and tile maps of one project. */
export function validateSprites(project:Pick<GameProject,'sprites'|'nodes'>) {
  const {sprites={},nodes}=project;
  if(!record(sprites) || Object.keys(sprites).length>maxSheets)throw new Error('Use up to '+maxSheets+' sprite sheets.');
  let pixels=0;
  for(const [id,sheet] of Object.entries(sprites))pixels+=validateSheet(id,sheet as SpriteSheet);
  if(pixels>maxSheetPixels)throw new Error('Pixel frames can hold '+maxSheetPixels+' pixels in all. Use an image for large pictures.');
  const sheets=sprites as Record<string,SpriteSheet>,known=(id:unknown)=>typeof id==='string' && Object.prototype.hasOwnProperty.call(sheets,id);
  const listed=()=>Object.keys(sheets).join(', ') || 'none';
  for(const node of nodes) {
    if((node.kind==='sprite')!==(node.sprite!==undefined) || (node.kind==='tiles')!==(node.tiles!==undefined))
      throw new Error('A sprite needs sprite settings and a tile map needs tiles, on '+node.name+'.');
    if(node.sprite) {
      const s=node.sprite;
      if(!record(s) || !known(s.sheet))throw new Error((record(s) ? 'No sprite sheet '+s.sheet : 'No sprite sheet')+' for '+node.name+'. This project has '+listed()+'.');
      const sheet=sheets[s.sheet];
      if(s.clip!==undefined && !(sheet.clips && Object.prototype.hasOwnProperty.call(sheet.clips,s.clip)))
        throw new Error('Sheet '+s.sheet+' has no clip '+s.clip+'.');
      if((s.frame!==undefined && !whole(s.frame,0,sheetFrames(sheet)-1)) || (s.flip!==undefined && typeof s.flip!=='boolean') ||
         (s.repeat!==undefined && !(Array.isArray(s.repeat) && s.repeat.length===2 && s.repeat.every(n=>whole(n,1,64)))))
        throw new Error('Check the frame and repeat of '+node.name+'.');
    }
    if(node.tiles) {
      const t=node.tiles;
      if(!record(t) || !(t.size>=.05 && t.size<=100) || !record(t.key) || !Array.isArray(t.rows) || !t.rows.length ||
         t.rows.length>512 || t.rows.some(row=>typeof row!=='string' || row.length>1024))
        throw new Error('Tile map '+node.name+' needs a size, a key and 1 to 512 rows of up to 1024 characters.');
      for(const [char,k] of Object.entries(t.key as Record<string,TileKind>)) {
        if([...char].length!==1 || clearPixel(char) || !record(k) || (k.touch!==undefined && !tileTouches.includes(k.touch as TileTouch)) ||
           (k.color!==undefined && !(typeof k.color==='string' && hex.test(k.color))) || (k.sheet===undefined && k.color===undefined))
          throw new Error('Tile "'+char+'" of '+node.name+' needs a sheet or a colour, and may touch as '+tileTouches.join(', ')+'.');
        if(typeof k.sheet==='string') {
          if(!known(k.sheet))throw new Error('Tile "'+char+'" uses sheet '+k.sheet+'. This project has '+listed()+'.');
          const last=sheetFrames(sheets[k.sheet])-1;
          if([k.frame,k.top,k.bottom].some(f=>f!==undefined && !whole(f,0,last)))throw new Error('Tile "'+char+'" can use frames 0 to '+last+'.');
        }
      }
      let count=0;
      for(const row of t.rows)for(const c of row)if(!clearPixel(c)) {
        if(!Object.prototype.hasOwnProperty.call(t.key,c))throw new Error('The key of '+node.name+' does not explain "'+c+'".');
        count++;
      }
      if(count>maxTiles)throw new Error('A tile map can hold '+maxTiles+' tiles. Split '+node.name+'.');
    }
  }
}

/** Clip and frame that a sprite shows. */
export class SpriteState {
  clip?:string;
  flip:boolean;
  private since=0;
  private frame:number;
  shown='';
  constructor(readonly node:GameNode,private sheet:SpriteSheet) {
    const s=node.sprite!;
    this.clip=s.clip;
    this.flip=!!s.flip;
    this.frame=s.frame ?? 0;
  }
  /** Begin a clip unless it already plays. Unknown names change nothing. */
  play(clip:string,time:number,again=false) {
    if(!this.sheet.clips?.[clip])return false;
    if(clip!==this.clip || again) {
      this.clip=clip;
      this.since=time;
    }
    return true;
  }
  /** Hold one frame. */
  show(frame:number) {
    this.clip=undefined;
    this.frame=Math.min(sheetFrames(this.sheet)-1,Math.max(0,Math.trunc(frame) || 0));
  }
  at(time:number) {
    const clip=this.clip!==undefined && this.sheet.clips?.[this.clip];
    if(!clip)return this.frame;
    const n=Math.max(0,Math.floor((time-this.since)*clip.fps+1e-6));
    return clip.frames[clip.once ? Math.min(n,clip.frames.length-1) : n%clip.frames.length];
  }
  get moves(){return !!this.clip && (this.sheet.clips?.[this.clip]?.frames.length ?? 0)>1;}
}

class Book {
  readonly texture:THREE.DataTexture;
  readonly soft:boolean;
  private readonly columns:number;
  /** Frames across and down that the whole picture could hold, with a part of one. */
  private readonly across:number;
  private readonly rows:number;
  /** Pixels around each frame that repeat its edge. */
  private border=0;
  private readonly shapes=new Map<string,THREE.BufferGeometry>();
  constructor(readonly sheet:SpriteSheet) {
    const {width,height,image}=sheet;
    this.soft=!!sheet.smooth;
    if(image) {
      this.texture=imageUniform(image);
      // Images are stored from the top.
      this.columns=Math.floor(image.width/width);
      this.across=image.width/width;
      this.rows=image.height/height;
    } else {
      const frames=sheet.frames!,columns=this.columns=Math.min(frames.length,Math.max(1,Math.floor(Math.min(1024,Math.ceil(Math.sqrt(frames.length))*width)/width)));
      this.rows=Math.ceil(frames.length/columns);
      this.across=columns;
      // Each frame gets its own edge once more around it. Smoothed edges read a
      // little beyond a square, and would show the next frame there.
      const wide=width+2,high=height+2,w=columns*wide,data=new Uint8Array(w*this.rows*high*4),colors=new Map<string,number[]>();
      for(const [char,value] of Object.entries(sheet.palette!)) {
        const rgba=[1,3,5,7].map(i=>i<value.length ? parseInt(value.slice(i,i+2),16) : 255);
        colors.set(char,rgba);
        if(rgba[3]<255 && rgba[3]>0)this.soft=true;
      }
      frames.forEach((rows,f)=>{
        const left=f%columns*wide,top=Math.floor(f/columns)*high;
        rows.forEach((row,y)=>{
          const start=((top+1+y)*w+left)*4,end=start+wide*4;
          let at=start+4;
          for(let x=0;x<width;x++,at+=4) {
            const c=colors.get(row[x]);
            if(c){data[at]=c[0];data[at+1]=c[1];data[at+2]=c[2];data[at+3]=c[3];}
          }
          data.copyWithin(start,start+4,start+8);
          data.copyWithin(end-4,end-8,end-4);
          if(!y)data.copyWithin(start-w*4,start,end);
          if(y===height-1)data.copyWithin(start+w*4,start,end);
        });
      });
      this.border=1;
      this.texture=new THREE.DataTexture(data,w,this.rows*high);
      this.texture.colorSpace=THREE.SRGBColorSpace;
    }
    const t=this.texture;
    t.wrapS=t.wrapT=THREE.ClampToEdgeWrapping;
    t.magFilter=sheet.smooth ? THREE.LinearFilter : THREE.NearestFilter;
    t.minFilter=sheet.smooth ? THREE.LinearFilter : THREE.NearestFilter;
    t.needsUpdate=true;
  }
  /** Left, bottom, right and top in the texture, whose first row is at zero. */
  cut(frame:number,out:number[]) {
    const {border}=this,{width,height,smooth}=this.sheet,x=frame%this.columns,y=Math.floor(frame/this.columns);
    // Stay inside the frame, or a neighbour's edge would show.
    const inset=border+(smooth && !border ? .5 : .02),dx=inset/((width+2*border)*this.across),dy=inset/((height+2*border)*this.rows);
    out[0]=x/this.across+dx;out[1]=(y+1)/this.rows-dy;out[2]=(x+1)/this.across-dx;out[3]=y/this.rows+dy;
    return out;
  }
  /** One square, or many for a repeated picture. Shared by every sprite that shows the same. */
  shape(frame:number,flip:boolean,[across,up]:[number,number]=[1,1]) {
    const key=frame+(flip ? 'f' : '')+'/'+across+'/'+up;
    let shape=this.shapes.get(key);
    if(!shape) {
      const [l,b,r,t]=this.cut(frame,[]),quads=new Quads(across*up);
      for(let y=0;y<up;y++)for(let x=0;x<across;x++)
        quads.add(x/across-.5,y/up-.5,1/across,1/up,flip ? r : l,b,flip ? l : r,t);
      this.shapes.set(key,shape=quads.geometry());
      shape.userData.softnShared=true;
    }
    return shape;
  }
  dispose() {
    this.texture.dispose();
    for(const shape of this.shapes.values())shape.dispose();
  }
}

class Quads {
  private readonly position:Float32Array<ArrayBuffer>;
  private readonly normal:Float32Array<ArrayBuffer>;
  private readonly uv:Float32Array<ArrayBuffer>;
  private readonly index:Uint16Array<ArrayBuffer>;
  private n=0;
  constructor(count:number) {
    this.position=new Float32Array(count*12);
    this.normal=new Float32Array(count*12);
    this.uv=new Float32Array(count*8);
    this.index=new Uint16Array(count*6);
  }
  add(x:number,y:number,w:number,h:number,l:number,b:number,r:number,t:number) {
    const p=this.n*12,u=this.n*8,v=this.n*4,i=this.n++*6,{position,uv,index,normal}=this;
    position[p]=position[p+9]=x;position[p+3]=position[p+6]=x+w;
    position[p+1]=position[p+4]=y;position[p+7]=position[p+10]=y+h;
    normal[p+2]=normal[p+5]=normal[p+8]=normal[p+11]=1;
    uv[u]=uv[u+6]=l;uv[u+2]=uv[u+4]=r;uv[u+1]=uv[u+3]=b;uv[u+5]=uv[u+7]=t;
    index[i]=index[i+3]=v;index[i+1]=v+1;index[i+2]=index[i+4]=v+2;index[i+5]=v+3;
  }
  geometry() {
    const g=new THREE.BufferGeometry();
    g.setIndex(new THREE.BufferAttribute(this.index,1));
    g.setAttribute('position',new THREE.BufferAttribute(this.position,3));
    g.setAttribute('normal',new THREE.BufferAttribute(this.normal,3));
    g.setAttribute('uv',new THREE.BufferAttribute(this.uv,2));
    return g;
  }
}

/** The pictures of one scene, and which frame each sprite shows. */
export class SpriteShelf {
  private sheets:Record<string,SpriteSheet>={};
  private readonly books=new Map<string,Book>();
  readonly states=new Map<string,SpriteState>();
  private objects=new Map<string,THREE.Object3D>();
  /** Brightness of the scene without lamps, or nothing to show pictures as they are. */
  light?:number;

  /** Take the sheets of a project. True when a picture that is on show has changed. */
  sync(sheets:Record<string,SpriteSheet>={},light?:number) {
    let changed=light!==this.light;
    this.light=light;
    for(const [id,book] of this.books)if(sheets[id]!==book.sheet) {
      book.dispose();
      this.books.delete(id);
      changed=true;
    }
    this.sheets=sheets;
    return changed;
  }
  /** Follow the sprites among these objects. */
  track(nodes:readonly GameNode[],objects:Map<string,THREE.Object3D>) {
    this.objects=objects;
    this.states.clear();
    for(const node of nodes)if(node.kind==='sprite' && this.sheets[node.sprite!.sheet])
      this.states.set(node.id,new SpriteState(node,this.sheets[node.sprite!.sheet]));
  }
  private book(id:string) {
    const sheet=Object.prototype.hasOwnProperty.call(this.sheets,id) ? this.sheets[id] : undefined;
    let book=this.books.get(id);
    if(!book && sheet)this.books.set(id,book=new Book(sheet));
    return book;
  }
  private material(book:Book|undefined,color:string,glow=0) {
    const soft=!!book?.soft,common={color,map:book?.texture ?? null,side:THREE.DoubleSide,transparent:soft,depthWrite:!soft,
      ...(book ? {alphaTest:soft ? .01 : .5} : {}),fog:false};
    if(this.light===undefined) {
      const material=new THREE.MeshBasicMaterial({...common,toneMapped:false});
      material.color.multiplyScalar(1+glow);
      return material;
    }
    // Its own light is the brightness of the place. Lamps add to it.
    return new THREE.MeshStandardMaterial({...common,roughness:1,emissive:color,emissiveMap:common.map,emissiveIntensity:this.light+glow});
  }
  sprite(node:GameNode) {
    const s=node.sprite!,book=this.book(s.sheet);
    const mesh=new THREE.Mesh(book?.shape(s.frame ?? this.sheets[s.sheet].clips?.[s.clip ?? '']?.frames[0] ?? 0,!!s.flip,s.repeat) ??
      new THREE.PlaneGeometry(),this.material(book,node.color,node.glow));
    return mesh;
  }
  /** One draw for each sheet, however large the map is. */
  tiles(node:GameNode) {
    const group=new THREE.Group();
    this.fillTiles(group,node,node.tiles!);
    return group;
  }
  fillTiles(group:THREE.Object3D,node:GameNode,{size,rows,key}:TileMap) {
    for(const child of [...group.children] as THREE.Mesh[]) {
      child.removeFromParent();
      child.geometry.dispose();
      (child.material as THREE.Material).dispose();
    }
    const draws=new Map<string,number[]>();
    rows.forEach((row,r)=>{
      for(let c=0;c<row.length;c++) {
        const kind=key[row[c]];
        if(!kind || clearPixel(row[c]))continue;
        const id=kind.sheet!==undefined ? 's'+kind.sheet : 'c'+kind.color;
        let list=draws.get(id);
        if(!list)draws.set(id,list=[]);
        list.push(c,rows.length-1-r,kind.top!==undefined && rows[r-1]?.[c]!==row[c] ? kind.top :
          kind.bottom!==undefined && rows[r+1]?.[c]!==row[c] ? kind.bottom : kind.frame ?? 0);
      }
    });
    const cut=[0,0,0,0];
    for(const [id,list] of draws) {
      const book=id[0]==='s' ? this.book(id.slice(1)) : undefined,quads=new Quads(list.length/3);
      for(let i=0;i<list.length;i+=3) {
        book?.cut(list[i+2],cut);
        quads.add(list[i]*size,list[i+1]*size,size,size,cut[0],cut[1],cut[2],cut[3]);
      }
      const mesh=new THREE.Mesh(quads.geometry(),this.material(book,book ? node.color : id.slice(1),node.glow));
      mesh.name='Tiles';
      group.add(mesh);
    }
  }
  /** Show the frames of this moment. */
  show(time:number) {
    for(const [id,state] of this.states) {
      const mesh=this.objects.get(id) as THREE.Mesh|undefined;
      if(!mesh?.visible)continue;
      const frame=state.at(time),shown=frame+(state.flip ? 'f' : '');
      if(shown===state.shown)continue;
      const shape=this.book(state.node.sprite!.sheet)?.shape(frame,state.flip,state.node.sprite!.repeat);
      if(!shape)continue;
      state.shown=shown;
      if(!mesh.geometry.userData.softnShared)mesh.geometry.dispose();
      mesh.geometry=shape;
    }
  }
  get moves(){for(const state of this.states.values())if(state.moves)return true;return false;}
  /** A picture outside the project's objects, such as a shot. */
  loose(sheet:string|undefined,frame:number,color:string,glow=0) {
    const book=sheet===undefined ? undefined : this.book(sheet);
    return new THREE.Mesh(book?.shape(frame,false) ?? new THREE.PlaneGeometry(),this.material(book,color,glow));
  }
  dispose() {
    for(const book of this.books.values())book.dispose();
    this.books.clear();
    this.states.clear();
  }
}

/** Set squares of a map, counted from its lower left corner. It grows where they
 * lie outside, and `shift` says how far its corner moves to the left and down. */
export function paintTiles({size,rows,key}:TileMap,cells:readonly (readonly [column:number,row:number])[],char:string):{tiles:TileMap;shift:[number,number]} {
  if(char!=='.' && !Object.prototype.hasOwnProperty.call(key,char))throw new Error('The map has no tile '+char+'.');
  let wide=Math.max(...rows.map(r=>r.length)),left=0,down=0,high=rows.length,right=wide;
  if(char!=='.')for(const [c,r] of cells) {
    left=Math.max(left,-c);down=Math.max(down,-r);right=Math.max(right,c+1);high=Math.max(high,r+1);
  }
  if(right+left>1024 || high+down>1024 || (right+left)*(high+down)>maxTiles*4)throw new Error('A map cannot reach this far. Add another map object.');
  wide=right+left;
  const grid=[...Array.from({length:high-rows.length},()=>''),...rows,...Array.from({length:down},()=>'')]
    .map(row=>[...('.'.repeat(row ? left : 0)+row).padEnd(wide,'.')]);
  for(const [c,r] of cells) {
    const line=grid[grid.length-1-(r+down)];
    if(line && c+left>=0 && c+left<wide)line[c+left]=char;
  }
  return {tiles:{size,key,rows:grid.map(row=>row.join(''))},shift:[left,down]};
}
