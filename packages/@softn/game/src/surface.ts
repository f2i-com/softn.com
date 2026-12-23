import * as THREE from 'three';
import {
  surfaceLooks, surfaceMap, surfacePaints, surfaceSide,
  type SurfaceKind, type SurfaceLook, type SurfaceRequest,
} from '../../container/src/surface-maps';
import type { GameNode } from './project';

declare const __SOFTN_GAME_GUEST__: boolean;

/** A realistic material chosen by name. The object's colour, roughness and metalness still apply. */
export interface NodeSurface {
  kind:SurfaceKind;
  /** World units that one repeat covers. Each surface has a natural size. */
  size?:number;
  /** Mortar, grout or rust, for surfaces made of two materials. */
  second?:string;
  /** Depth of the relief, 1 by default. */
  relief?:number;
  /** Quarter turn, for boards that run the other way. */
  turn?:boolean;
}

const has=(kind:unknown):kind is SurfaceKind=>typeof kind==='string' && Object.prototype.hasOwnProperty.call(surfaceLooks,kind);
const within=(v:unknown,min:number,max:number)=>typeof v==='number' && v>=min && v<=max;

export function validateSurface({surface:s,glow,coat,name}:GameNode) {
  if((glow!==undefined && !within(glow,0,20)) || (coat!==undefined && !within(coat,0,1)))
    throw new Error('Use a glow from 0 to 20 and a clear coat from 0 to 1 on '+name+'.');
  if(s===undefined)return;
  if(!s || typeof s!=='object' || !has(s.kind))
    throw new Error('Unknown surface on '+name+'. Use one of '+Object.keys(surfaceLooks).join(', ')+'.');
  if((s.size!==undefined && !within(s.size,.05,100)) || (s.relief!==undefined && !within(s.relief,0,3)) ||
     (s.turn!==undefined && typeof s.turn!=='boolean') ||
     (s.second!==undefined && !(typeof s.second==='string' && /^#[0-9a-f]{6}$/i.test(s.second))))
    throw new Error('Check the size, relief and second colour of the surface on '+name+'.');
}

/** Fields that make an object look like the material itself, before any edits. */
export function surfaceFields(kind:SurfaceKind):Pick<GameNode,'surface'|'color'|'roughness'|'metalness'> {
  const {color,roughness,metalness}=surfaceLooks[kind];
  return {surface:{kind},color,roughness,metalness};
}

/** A shader draws the whole material by itself. */
export const surfaced=(node:GameNode)=>!!node.surface && !node.shader;

/** Objects with the same key can share one draw. Texture coordinates follow the size. */
export const surfaceKey=(node:GameNode)=>{
  const s=node.surface!;
  return [s.kind,s.size,s.relief,s.turn,s.second,surfacePaints(s.kind) && node.color,...node.scale].join('/');
};

interface Held { texture:THREE.DataTexture; users:number }
const pictures=new Map<string,Held>();
// An edit replaces the material. Keep its pictures so that a slider does not draw them again.
const maxIdle=12;

function trim(limit:number) {
  let idle=0;
  for(const held of pictures.values())if(!held.users)idle++;
  for(const [key,held] of pictures) {
    if(idle<=limit)break;
    if(held.users)continue;
    pictures.delete(key);
    held.texture.dispose();
    idle--;
  }
}
/** Let go of pictures that no object uses. */
export const releaseSurfaces=()=>trim(0);

function picture(request:SurfaceRequest,keys:string[]) {
  const key=[request.kind,request.map,request.color,request.second].join('/');
  keys.push(key);
  let held=pictures.get(key);
  if(held) {
    // The most recent goes last.
    pictures.delete(key);
    held.users++;
  } else {
    const guest=typeof __SOFTN_GAME_GUEST__!=='undefined' && __SOFTN_GAME_GUEST__;
    // Sandboxed games send the name. The renderer draws the picture.
    const texture=new THREE.DataTexture(guest ? null :
      surfaceMap(request.kind,request.map,request.color,request.second),surfaceSide,surfaceSide);
    if(guest)texture.userData.softnSurface=request;
    if(request.map==='color')texture.colorSpace=THREE.SRGBColorSpace;
    texture.wrapS=texture.wrapT=THREE.RepeatWrapping;
    texture.minFilter=THREE.LinearMipmapLinearFilter;
    texture.magFilter=THREE.LinearFilter;
    texture.generateMipmaps=true;
    texture.anisotropy=8;
    texture.needsUpdate=true;
    held={texture,users:1};
  }
  pictures.set(key,held);
  return held.texture;
}

/** A ready-made model has the colours of its parts painted on, and keeps them. */
export function dressMaterial(material:THREE.MeshStandardMaterial,node:Pick<GameNode,'surface'|'color'>,painted=false) {
  const {kind,second,relief=1}=node.surface!,keys:string[]=[];
  const mixed=surfacePaints(kind);
  if(!painted || !mixed)material.map=picture(mixed ? {kind,map:'color',color:node.color.toLowerCase(),
    second:(second ?? (surfaceLooks[kind] as SurfaceLook).second!).toLowerCase()} : {kind,map:'color'},keys);
  if(mixed && !painted) {
    material.color.set('#ffffff');
    // Ground is tinted by height. These pictures hold the colours already.
    material.vertexColors=false;
  }
  material.normalMap=picture({kind,map:'normal'},keys);
  material.normalScale.setScalar(relief);
  material.aoMap=material.roughnessMap=material.metalnessMap=picture({kind,map:'detail'},keys);
  const release=()=>{
    material.removeEventListener('dispose',release);
    for(const key of keys) {
      const held=pictures.get(key);
      if(held)held.users--;
    }
    trim(maxIdle);
  };
  material.addEventListener('dispose',release);
}

/** How often the surface of an object repeats in one unit of its unscaled shape. */
export const surfaceRepeats=({surface,scale}:GameNode)=>Math.cbrt(scale[0]*scale[1]*scale[2])/(surface!.size ?? surfaceLooks[surface!.kind].size);

/** Texture coordinates in world units, so a brick is as large on a wall as on a tower. */
export function surfaceGeometry(source:THREE.BufferGeometry,node:GameNode) {
  const {kind,scale:[sx,sy,sz]}=node,{kind:name,turn}=node.surface!;
  const size=node.surface!.size ?? surfaceLooks[name].size;
  const position=source.attributes.position,normal=source.attributes.normal,old=source.attributes.uv;
  const uv=new Float32Array(position.count*2);
  const put=(i:number,u:number,v:number)=>{uv[i*2]=turn ? v : u;uv[i*2+1]=turn ? -u : v;};
  // Whole repeats around, or the two ends would not meet.
  const around=Math.max(1,Math.round(Math.PI*(sx+sz)/2/size));
  if(kind==='sphere') {
    for(let i=0;i<position.count;i++)put(i,old.getX(i)*around,old.getY(i)*Math.max(1,Math.round(Math.PI*sy/2/size)));
  } else if(kind==='cylinder' || kind==='cone') {
    for(let i=0;i<position.count;i++) {
      if(Math.abs(normal.getY(i))>.999)put(i,position.getX(i)*sx/size,-position.getZ(i)*sz/size);
      else put(i,old.getX(i)*around,old.getY(i)*sy/size);
    }
  } else if(kind==='terrain') {
    for(let i=0;i<position.count;i++)put(i,position.getX(i)*sx/size,-position.getZ(i)*sz/size);
  } else {
    // Project each side from its own axis, starting at the lower corner.
    const s=[sx/size,sy/size,sz/size],p=position.array as Float32Array,index=source.index;
    source.computeBoundingBox();
    const min=source.boundingBox!.min.toArray();
    const write=(i:number,side:number)=>{
      const a=side===0 ? 2 : 0,b=side===1 ? 2 : 1;
      put(i,(p[i*3+a]-min[a])*s[a],(p[i*3+b]-min[b])*s[b]);
    };
    const n=[0,0,0];
    const widest=()=>n[0]>=n[1] && n[0]>=n[2] ? 0 : n[1]>=n[2] ? 1 : 2;
    if(index) {
      for(let i=0;i<position.count;i++) {
        n[0]=Math.abs(normal.getX(i));n[1]=Math.abs(normal.getY(i));n[2]=Math.abs(normal.getZ(i));
        write(i,widest());
      }
    } else for(let i=0;i+2<position.count;i+=3) {
      const k=i*3,ax=p[k+3]-p[k],ay=p[k+4]-p[k+1],az=p[k+5]-p[k+2],bx=p[k+6]-p[k],by=p[k+7]-p[k+1],bz=p[k+8]-p[k+2];
      n[0]=Math.abs(ay*bz-az*by);n[1]=Math.abs(az*bx-ax*bz);n[2]=Math.abs(ax*by-ay*bx);
      const side=widest();
      write(i,side);write(i+1,side);write(i+2,side);
    }
  }
  let target=source;
  if(kind!=='mesh' && kind!=='terrain') {
    // The unit shape may be shared. Its positions still are.
    target=new THREE.BufferGeometry();
    target.setIndex(source.index);
    target.setAttribute('position',position);
    target.setAttribute('normal',normal);
  }
  target.setAttribute('uv',new THREE.BufferAttribute(uv,2));
  return target;
}
