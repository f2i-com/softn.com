import * as T from 'three';
import { createProject, makeNode, upgradeRendering, type GameLens, type GameProject, type Vec3 } from '../../packages/@softn/game/src';
import { surfaceMap, type SurfaceRequest } from '../../packages/@softn/container/src/surface-maps';
import { light, mean, node, pixel, start } from './look-probe';
import { strictChip } from './strict-chip';

declare const LOOK_WEBGPU:boolean;

/** What each effect of the cinematic lens does to a scene made for it, measured in the finished picture. */
export async function cinemaPixels() {
  if(LOOK_WEBGPU && !await navigator.gpu?.requestAdapter())return null;
  // Pictures at an even pace, however long one takes here.
  let clock=1000;
  performance.now=()=>clock;
  const {draw:plain,finish}=start(),half={half:true} as const,W=320,H=180;
  // A sandboxed game names its surfaces, and the worker draws their pictures.
  const paint=(world:T.Object3D)=>world.traverse(object=>{
    const m=(object as T.Mesh).material as T.MeshStandardMaterial|undefined;
    for(const map of [m?.map,m?.normalMap,m?.roughnessMap] as (T.DataTexture|null|undefined)[]) {
      const asked=map?.userData.softnSurface as SurfaceRequest|undefined;
      if(!map || !asked || map.image.data)continue;
      map.image.data=surfaceMap(asked.kind,asked.map,asked.color,asked.second);
      map.needsUpdate=true;
    }
  });
  const draw:typeof plain=(project,options={})=>plain(project,{...half,...options,ready:world=>paint(world.scene),each:(world,i)=>{clock+=16;options.each?.(world,i);}});
  const base={...createProject(),background:'#90b8e0'};
  const red=(p:{data:Uint8ClampedArray;w:number},x:number,y:number)=>{
    let sum=0;
    for(let j=-3;j<=3;j++)for(let i=-3;i<=3;i++){const at=((Math.round(y)+j)*p.w+Math.round(x)+i)*4;sum+=p.data[at]-p.data[at+2];}
    return sum/49;
  };

  // 1. A red wall in a floor that is smooth, and in one that is rough.
  const wall=(lens:GameLens,roughness=.05):GameProject=>({...base,background:'#20242a',nodes:[
    node('floor',[0,-.5,0],[40,1,40],'#50555c',{roughness,metalness:0}),node('wall',[0,2,-4],[6,4,.5],'#e01818',{glow:1})],
    camera:{position:[0,2,7],target:[0,1,-4],fov:45},lens:{edges:'temporal',...lens}});
  const inFloor=async(project:GameProject)=>{
    const p=await draw(project,{frames:10}),at=pixel(p.camera,new T.Vector3(0,0,-1.6),W,H);
    return red(p,at.x,at.y);
  };
  const mirror={off:await inFloor(wall({})),on:await inFloor(wall({reflections:1})),rough:await inFloor(wall({reflections:1},.95))};

  // 2. Beside the front of a post, too far out for the shadow map that stands still.
  const post=async(lens:GameLens)=>{
    const p=await draw({...base,nodes:[node('ground',[60,-.5,0],[60,1,60],'#b8b8b0'),node('post',[60,.5,0],[.6,1,.6],'#c0c0c0')],
      sunDirection:{elevation:30,azimuth:90},camera:{position:[60,4,5],target:[60,0,0],fov:30},lens:{edges:'temporal',...lens}},{frames:16});
    const at=(x:number)=>{const q=pixel(p.camera,new T.Vector3(60+x,0,.18),W,H);return mean(p,q.x,q.y,1);};
    return at(-.42)/at(-2);
  };
  const contact={off:await post({contactShadows:.001,contactDistance:.6}),on:await post({contactShadows:1,contactDistance:.6})};

  // 3. The slanted edge of a slab after a run of pictures.
  const slab=async(lens:GameLens,frames:number)=>{
    const p=await draw({...base,background:'#101418',sun:0,fill:4,nodes:[node('slab',[0,0,0],[9,3,1],'#ffffff',{rotation:[0,0,17]})],
      camera:{position:[0,0,12],target:[0,0,0],fov:40},lens},{frames});
    const dark=light(p,0),bright=light(p,(H/2*W+W/2)*4);
    let between=0;
    for(let i=0;i<p.data.length;i+=4){const part=(light(p,i)-dark)/(bright-dark);if(part>.08 && part<.92)between++;}
    return {between,flat:[mean(p,12,12),mean(p,W/2,H/2)]};
  };
  const still=await slab({vignette:0,sharpen:.001},4),smooth=await slab({edges:'temporal'},24);
  const edges={off:still.between,on:smooth.between,flat:smooth.flat.map((v,i)=>Math.abs(v-still.flat[i]))};

  // A view that moves along a fence has no past for what comes in at its side.
  const pan=await draw({...base,background:'#101418',sun:0,fill:4,nodes:Array.from({length:130},(_,i)=>node('bar'+i,[(i-40)*.2,0,0],[.09,12,.05],'#ffffff',{rotation:[0,0,4]})),
    camera:{position:[0,0,12],target:[0,0,0],fov:40},lens:{edges:'temporal',sharpen:.001,vignette:0}},{frames:16,each:world=>{world.camera.position.x+=.5;}});
  const smoothed=(from:number,to:number)=>{
    let n=0,between=0,top=0;
    for(let i=0;i<pan.data.length;i+=4)top=Math.max(top,light(pan,i));
    for(let y=10;y<H-10;y++)for(let x=from;x<to;x++,n++){const part=light(pan,(y*W+x)*4)/top;if(part>.2 && part<.8)between++;}
    return between/n;
  };
  const revealed={side:smoothed(W-8,W-1),middle:smoothed(W/2-30,W/2+30)};

  // 4. One flat box flies past another that stands still.
  const flight=async(motionBlur:number,moves=true)=>{
    const p=await draw({...base,background:'#101010',sun:0,fill:1,nodes:[node('fast',[-3,1.5,0],[1.5,1.5,.02],'#909090'),node('still',[0,-1.5,0],[1.5,1.5,.02],'#909090')],
      camera:{position:[0,0,12],target:[0,0,0],fov:40},lens:{motionBlur,sharpen:.001}},{frames:4,each:world=>{if(moves)world.objects.get('fast')!.position.x+=.5;}});
    const soft=(y:number)=>{
      const row=Math.round(pixel(p.camera,new T.Vector3(0,y,0),W,H).y);
      let n=0,top=0;
      for(let x=0;x<W;x++)top=Math.max(top,light(p,(row*W+x)*4));
      for(let x=0;x<W;x++){const part=(light(p,(row*W+x)*4)-16)/(top-16);if(part>.15 && part<.85)n++;}
      return n;
    };
    return {fast:soft(1.5),still:soft(-1.5)};
  };
  const motion={off:await flight(0),on:await flight(1),rest:await flight(1,false)};

  // 5. A row of lamps through each curve, and a dark room before and after the eye has settled.
  const curves:Record<string,number[]>={};
  for(const toneMapping of ['filmic','aces','agx','neutral'] as const) {
    const p=await draw({...base,background:'#000000',sun:0,fill:0,nodes:[.05,.3,1,4].map((glow,i)=>node('lamp'+i,[(i-1.5)*2,0,0],[1.6,1.6,.1],'#ffffff',{glow})),
      camera:{position:[0,0,10],target:[0,0,0],fov:40},lens:{toneMapping}});
    curves[toneMapping]=[-3,-1,1,3].map(x=>{const at=pixel(p.camera,new T.Vector3(x,0,.05),W,H);return Math.round(mean(p,at.x,at.y));});
  }
  const room=async(autoExposure:number,frames:number)=>mean(await draw({...base,background:'#0a0a0c',sun:0,fill:1,nodes:[node('box',[0,0,0],[20,12,1],'#909090')],
    camera:{position:[0,0,10],target:[0,0,0],fov:40},lens:{autoExposure,sharpen:.001}},{frames,each:world=>world.scene.traverse(o=>{
      if((o as T.Light).isLight)(o as T.Light).intensity=(o as T.Light).intensity ? .25 : 0;
    })}),W/2,H/2,8);
  const eye={off:await room(0,3),start:await room(1,3),settled:await room(1,120)};

  // 6. A small scene with everything the upgrade turns on. Grain is left out, because it changes with the time.
  const at=(kind:'box'|'sphere'|'cylinder',id:string,name:string,position:Vec3,scale:Vec3,color:string)=>makeNode(kind,id,{name,position,scale,color});
  const yard={...createProject('Yard'),nodes:[at('box','ground','Ground',[0,-.25,0],[24,.5,24],'#8a8a84'),at('box','wall','Brick wall',[0,1.5,-4],[9,3,.6],'#a4543a'),
    at('box','crate','Wooden crate',[-2,.5,0],[1,1,1],'#b0834e'),at('sphere','ball','Steel ball',[1.5,.8,0],[1.6,1.6,1.6],'#c8ccd2'),at('cylinder','post','Marble column',[3.4,1.2,-1.5],[.7,2.4,.7],'#e8e4da')],
    camera:{position:[0,3,9] as Vec3,target:[0,1,-1] as Vec3,fov:45}};
  const {project}=upgradeRendering(yard,{time:'day'});
  const full=await draw({...project,lens:{...project.lens,grain:0}},{frames:40});
  const cells:number[]=[];
  for(let y=10;y<H;y+=20)for(let x=10;x<W;x+=20)cells.push(Math.round(mean(full,x,y,8)));
  return {mirror,contact,edges,revealed,motion,curves,eye,cells,error:await finish()};
}

/** What a speck of values that are no numbers does to the picture around it, on a chip that hands them on. */
export async function brokenSpeck() {
  let clock=1000;
  performance.now=()=>clock;
  const chip=strictChip(),{draw,finish}=start(),W=320,H=180,spot=new T.Vector3(-1.2,1.4,2);
  const project:GameProject={...createProject(),background:'#90b8e0',bloom:1,nodes:[
    node('ground',[0,-.5,0],[40,1,40],'#8a8f80'),node('lamp',[1.5,1,0],[1,1,1],'#ffd080',{glow:3})],
    camera:{position:[0,2,8],target:[0,1,0],fov:45}};
  const picture=(broken:boolean,lens?:GameLens)=>draw({...project,lens},{half:true,frames:12,each:()=>{clock+=16;},ready:world=>{
    if(!broken)return;
    const speck=new T.Mesh(new T.PlaneGeometry(.05,.05),new T.ShaderMaterial({fragmentShader:'void main(){gl_FragColor=vec4(vec3(uintBitsToFloat(0x7fc00000u)),1.);}'}));
    speck.position.copy(spot);
    world.scene.add(speck);
  }});
  const spoilt=async(lens?:GameLens)=>{
    const good=await picture(false,lens),bad=await picture(true,lens),at=pixel(bad.camera,spot,W,H);
    let near=0,far=0;
    for(let i=0;i<bad.data.length;i+=4) {
      if(Math.abs(light(good,i)-light(bad,i))<10)continue;
      if(Math.hypot(i/4%W-at.x,Math.floor(i/4/W)-at.y)<8)near++;else far++;
    }
    return {near,far};
  };
  const lenses:Record<string,GameLens|undefined>={glow:undefined,film:{toneMapping:'agx',sharpen:.4},
    history:{edges:'temporal',autoExposure:.5},everything:{edges:'temporal',autoExposure:.5,reflections:.5,contactShadows:.5,motionBlur:.5,aperture:4,sharpen:.4,mist:.01}};
  const result:Record<string,{near:number;far:number}>={};
  for(const [name,lens] of Object.entries(lenses))result[name]=await spoilt(lens);
  chip.undo();
  return {result,shaders:chip.changed,error:await finish()};
}
