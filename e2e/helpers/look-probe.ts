import * as T from 'three';
import * as kit from 'three/webgpu';
import { createProject, createRenderer, createShader, disposeGameRenderer, frameCamera, GameScene, makeNode, renderGameFrame, type GameNode,
  type GameProject, type GameSky, type Vec3 } from '../../packages/@softn/game/src';
import { StudioGPU } from '../../packages/@softn/container/src/studio-webgpu';
import { WebGPUShaderCache } from '../../packages/@softn/container/src/webgpu-shader-cache';

declare const LOOK_WEBGPU:boolean;
const W=640,H=360;
interface Picture { data:Uint8ClampedArray; w:number; h:number; bytes:number }
/** `frames` more pictures are drawn after the first two, each after `each` has moved things. */
type Draw=(project:GameProject,options?:{fast?:boolean;limit?:number;half?:boolean;frames?:number;ready?:(world:GameScene)=>void;each?:(world:GameScene,i:number)=>void})=>Promise<Picture&{camera:T.PerspectiveCamera;sun:T.Vector3}>;

/** Draw with the game's own scene and frame, as Play does in the worker. */
export function start():{draw:Draw;finish:()=>Promise<string|undefined>} {
  const copy=document.createElement('canvas');
  const read=(image:CanvasImageSource,w:number,h:number)=>{
    copy.width=w;copy.height=h;
    const context=copy.getContext('2d',{willReadFrequently:true})!;
    context.drawImage(image,0,0);
    return context.getImageData(0,0,w,h).data;
  };
  const stage=(project:GameProject,fast:boolean|undefined,w:number,h:number)=>{
    const world=new GameScene(project,undefined,true);
    frameCamera(world.camera,w/h,project.camera);
    world.setPlayQuality(fast?'performance':'full');
    world.updateEffects(20);
    return world;
  };
  const report=(world:GameScene)=>({camera:world.camera.clone() as T.PerspectiveCamera,sun:world.sun.position.clone().normalize()});

  if(!LOOK_WEBGPU) {
    let renderer:T.WebGLRenderer|undefined,error=0;
    const draw:Draw=async(project,{fast,half,frames=0,ready,each}={})=>{
      const w=half?W/2:W,h=half?H/2:H;
      const effects=!!(project.lens || project.bloom || project.occlusion);
      renderer=createRenderer(document.createElement('canvas'),effects);
      renderer.setPixelRatio(1);
      renderer.setSize(W,H,false);
      const world=stage(project,fast,w,h);
      ready?.(world);
      renderGameFrame(renderer,world.scene,world.camera);
      renderer.setSize(w,h,false);
      renderGameFrame(renderer,world.scene,world.camera);
      for(let i=0;i<frames;i++) {
        each?.(world,i);
        renderGameFrame(renderer,world.scene,world.camera);
      }
      const data=read(renderer.domElement,w,h),out={data,w,h,bytes:0,...report(world)};
      error ||= renderer.getContext().getError();
      world.dispose();
      disposeGameRenderer(renderer);
      renderer.forceContextLoss();
      return out;
    };
    return {draw,finish:async()=>error ? 'WebGL error '+error : undefined};
  }

  let failure:string|undefined;
  const draw:Draw=async(project,{fast,half,frames=0,ready,each,limit=Infinity}={})=>{
    const w=half?W/2:W,h=half?H/2:H;
    const adapter=await navigator.gpu.requestAdapter(),device=await adapter!.requestDevice();
    const canvas=new OffscreenCanvas(W,H),context=canvas.getContext('webgpu')!;
    const effects=!!(project.lens || project.bloom || project.occlusion);
    const renderer=new kit.WebGPURenderer({canvas:canvas as unknown as HTMLCanvasElement,context,device,alpha:true,
      antialias:!effects,trackTimestamp:false});
    await renderer.init();
    renderer.setSize(W,H,false);
    renderer.shadowMap.enabled=true;
    renderer.shadowMap.type=T.PCFSoftShadowMap;
    const gpu=new StudioGPU(kit,renderer,canvas,device,context,false,new WebGPUShaderCache(device,navigator.gpu.getPreferredCanvasFormat()));
    gpu.onFailure=reason=>{failure ??= reason;};
    const world=stage(project,fast,w,h),used=new Map<string,number>();
    ready?.(world);
    const reserve=(slot:string,bytes:number)=>slot!=='gpu-post' || bytes<=limit ? (used.set(slot,bytes),true) : false;
    // The native renderer takes the place of the one the SDK draws with.
    const bridge=Object.assign(Object.create(renderer),{render:(scene:T.Scene,camera:T.Camera)=>{
      failure ??= gpu.render(scene,camera,reserve);
    }}) as T.WebGLRenderer;
    for(const [x,y] of [[W,H],[w,h]]) {
      renderer.setSize(x,y,false);
      renderGameFrame(bridge,world.scene,world.camera);
      await device.queue.onSubmittedWorkDone();
    }
    for(let i=0;i<frames;i++) {
      each?.(world,i);
      renderGameFrame(bridge,world.scene,world.camera);
      if(i<frames-1)await device.queue.onSubmittedWorkDone();
    }
    // The canvas hands its picture on when this task ends, so take it now.
    if(!frames)renderGameFrame(bridge,world.scene,world.camera);
    const out={data:read(canvas.transferToImageBitmap(),w,h),w,h,bytes:used.get('gpu-post') ?? 0,...report(world)};
    gpu.onFailure=undefined;
    world.dispose();
    gpu.dispose();
    return out;
  };
  return {draw,finish:async()=>failure};
}

export const light=(p:Picture,i:number)=>.2126*p.data[i]+.7152*p.data[i+1]+.0722*p.data[i+2];
export function mean(p:Picture,x:number,y:number,r=2) {
  let sum=0,n=0;
  for(let j=Math.round(y)-r;j<=y+r;j++)for(let i=Math.round(x)-r;i<=x+r;i++){sum+=light(p,(j*p.w+i)*4);n++;}
  return sum/n;
}
export const pixel=(camera:T.Camera,point:T.Vector3,w=W,h=H)=>{
  const p=point.clone().project(camera);
  return {x:(p.x+1)/2*w,y:(1-p.y)/2*h};
};
export const node=(id:string,position:Vec3,scale:Vec3,color:string,more:Partial<GameNode>={}):GameNode=>
  ({...makeNode('box',id),id,position,scale,color,role:'scenery',roughness:1,metalness:0,...more});
const blue:GameSky={style:'clear',zenith:'#2468c2',horizon:'#c9dff0',cover:.5,drift:1};
const environment={preset:'alpine',intensity:1,rotation:0,background:true} as const;

export async function lookPixels() {
  if(LOOK_WEBGPU && !await navigator.gpu?.requestAdapter())return null;
  const {draw,finish}=start(),base={...createProject(),background:'#90b8e0'};

  // 1. Shadows 25 and 400 units from the origin, and flat ground at a quarter of
  // the map. The nearer one fits in a large box that stays, the further does not.
  const shade=async(x:number,fields:Partial<GameProject>={})=>{
    const picture=await draw({...base,nodes:[node('ground',[x,-.5,0],[120,1,120],'#8fb65f'),node('tower',[x,2,0],[2,4,2],'#c0c0c0')],
      camera:{position:[x,14,16],target:[x,0,-1],fov:45},...fields});
    const at=(dx:number,z:number)=>{const p=pixel(picture.camera,new T.Vector3(x+dx,0,z));return mean(picture,p.x,p.y);};
    return at(1.8,-1.5)/at(-4,3);
  };
  const shadows={distance:60},near=await shade(25,{shadows}),far=await shade(400,{shadows}),fixed=await shade(25);
  const plain:GameProject={...base,nodes:[node('ground',[0,-.5,0],[40,1,40],'#8fb65f')],camera:{position:[0,5,6],target:[0,0,0],fov:50}};
  const speckle=(p:Picture)=>{
    let sum=0,n=0;
    for(let y=120;y<300;y++)for(let x=160;x<480;x++){sum+=Math.abs(light(p,(y*W+x)*4)-light(p,(y*W+x+1)*4));n++;}
    return sum/n;
  };
  const rough=speckle(await draw(plain,{fast:true})),roughFar=speckle(await draw({...plain,shadows,sunDirection:{elevation:14,azimuth:-50}},{fast:true}));

  // 2. Colours in between along the slanted edge of a white slab.
  const slab:GameProject={...base,background:'#101418',sun:0,fill:4,nodes:[node('slab',[0,0,0],[9,3,1],'#ffffff',{rotation:[0,0,17]})],
    camera:{position:[0,0,12],target:[0,0,0],fov:40}};
  const between=(p:Picture)=>{
    let count=0;
    const dark=light(p,0),bright=light(p,(p.h/2*p.w+p.w/2)*4);
    for(let i=0;i<p.data.length;i+=4){const part=(light(p,i)-dark)/(bright-dark);if(part>.08 && part<.92)count++;}
    return count;
  };
  const flat=(p:Picture)=>[mean(p,30,30),mean(p,p.w/2,p.h/2)];
  const off=await draw({...slab,lens:{vignette:0}}),fast=await draw({...slab,lens:{edges:'fast'}}),fine=await draw({...slab,lens:{edges:'fine'}});
  const short=await draw({...slab,lens:{edges:'fine'}},{limit:W*H*12}),quick=await draw({...slab,lens:{edges:'fine'}},{fast:true});
  const small=await draw({...slab,lens:{edges:'fine'}},{half:true});
  const focus={aperture:20,focusDistance:4,focusRange:.1,mist:.05,mistFalloff:0,mistDistance:30,scattering:0};
  const lens=await draw({...slab,occlusion:1,lens:focus}),lensFine=await draw({...slab,occlusion:1,lens:{...focus,edges:'fine'}});
  const edges={off:between(off),fast:between(fast),fine:between(fine),short:between(short),quick:between(quick),small:between(small),
    bytes:fine.bytes/(W*H),flat:flat(fine).map((v,i)=>Math.abs(v-flat(off)[i])),effects:flat(lensFine).map((v,i)=>Math.abs(v-flat(lens)[i]))};

  // 3. The sun of the sky, the horizon, and the same sky in a mirror.
  const aim={elevation:24,azimuth:150},direction=new T.Vector3(Math.sin(aim.azimuth*Math.PI/180)*Math.cos(aim.elevation*Math.PI/180),
    Math.sin(aim.elevation*Math.PI/180),Math.cos(aim.azimuth*Math.PI/180)*Math.cos(aim.elevation*Math.PI/180));
  const open=(sky:GameSky=blue,more:Partial<GameProject>={}):GameProject=>({...base,sunDirection:aim,environment:{...environment,sky},
    camera:{position:[0,2,0],target:[direction.x*10,2+direction.y*8,direction.z*10],fov:60},...more});
  const brightest=(p:Picture)=>{
    let x=0,y=0,n=0,top=0;
    for(let i=0;i<p.data.length;i+=4)top=Math.max(top,light(p,i));
    for(let i=0;i<p.data.length;i+=4)if(light(p,i)>top-1.5){x+=i/4%p.w;y+=Math.floor(i/4/p.w);n++;}
    return {x:x/n,y:y/n,n,top};
  };
  const clear=await draw(open()),disc=brightest(clear),expected=pixel(clear.camera,clear.camera.position.clone().addScaledVector(direction,50));
  const sun={off:Math.hypot(disc.x-expected.x,disc.y-expected.y),pixels:disc.n,top:disc.top};
  const level=await draw({...open(),sunDirection:{elevation:50,azimuth:-30},camera:{position:[0,2,0],target:[0,2,-10],fov:70}});
  let step=0;
  for(const x of [40,320,600])for(let y=0;y<H-1;y++)for(let k=0;k<3;k++)
    step=Math.max(step,Math.abs(level.data[(y*W+x)*4+k]-level.data[((y+1)*W+x)*4+k]));
  const mirrored=await draw(open(blue,{camera:{position:[0,2,0],target:[direction.x*10,2-direction.y*10,direction.z*10],fov:50},
    nodes:[node('mirror',[0,-1,0],[400,.2,400],'#ffffff',{shader:{...createShader('Mirror'),strength:1,mirror:{face:'+Y',roughness:0}}})]}));
  const image=brightest(mirrored),below=pixel(mirrored.camera,mirrored.camera.position.clone().add(new T.Vector3(direction.x,-direction.y,direction.z).multiplyScalar(50)));
  const mirror={off:Math.hypot(image.x-below.x,image.y-below.y),pixels:image.n};

  const clouds=await draw(open({...blue,style:'clouds'})),later=await draw(open({...blue,style:'clouds',drift:3})),
    calm=await draw(open({...blue,style:'clouds'}),{fast:true});
  const apart=(a:Picture,b:Picture)=>{let sum=0;for(let i=0;i<a.data.length;i++)sum+=Math.abs(a.data[i]-b.data[i]);return sum/a.data.length;};
  const thumb=(p:Picture)=>{
    const cells:number[]=[];
    for(let y=10;y<H;y+=20)for(let x=10;x<W;x+=20)cells.push(Math.round(mean(p,x,y,6)));
    return cells;
  };
  return {shadow:{near,far,fixed,rough,roughFar},edges,sun,step,mirror,
    clouds:{seen:apart(clouds,clear),moved:apart(clouds,later),fast:apart(calm,clear)},
    pictures:{clear:thumb(clear),clouds:thumb(clouds)},error:await finish()};
}
