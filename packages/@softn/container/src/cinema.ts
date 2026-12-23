import type { Camera, DirectionalLight, Matrix4, Scene } from 'three';
import { atmosphereUniforms } from './atmosphere';
import { toneCurves } from './cinema-settings';
import { frameRows } from './cinema-dialect';
import { rows } from './cinema-shaders';
import type { GameLens } from './lens';

type Three=typeof import('three');

const halton=(index:number,base:number)=>{
  let f=1,r=0;
  for(let i=index;i>0;i=Math.floor(i/base)){f/=base;r+=f*(i%base);}
  return r;
};
/** Where in its pixel each of a run of pictures samples, in pixels from the middle. */
export const jitterSteps=Array.from({length:16},(_,i)=>[halton(i+1,2)-.5,halton(i+1,3)-.5] as const);

/** Everything the passes know about one picture, and what they need from the
 * one before it. Both renderers fill the same block. */
export class CinemaFrame {
  readonly values=new Float32Array(frameRows*4);
  /** World to clip space without the jitter, now and in the last picture. */
  readonly steady:Matrix4;
  readonly earlier:Matrix4;
  /** The camera jumped, so nothing on the last picture says where things were. */
  cut=true;
  private readonly atmosphere;
  private readonly projection:Matrix4;
  private readonly inverse:Matrix4;
  private readonly shadow:Matrix4;
  private readonly place;
  private readonly aim;
  private readonly target;
  private readonly lastPlace;
  private readonly lastAim;
  private count=0;
  private last?:number;
  private camera?:Camera;
  private width=0;
  private height=0;

  constructor(private readonly three:Three,private readonly webgpu:boolean) {
    const T=three;
    this.atmosphere=atmosphereUniforms(T);
    this.steady=new T.Matrix4();
    this.earlier=new T.Matrix4();
    this.projection=new T.Matrix4();
    this.inverse=new T.Matrix4();
    this.shadow=new T.Matrix4();
    this.place=new T.Vector3();
    this.aim=new T.Vector3();
    this.target=new T.Vector3();
    this.lastPlace=new T.Vector3();
    this.lastAim=new T.Vector3();
  }

  /** Forget the pictures so far. */
  restart() {
    this.camera=undefined;
  }

  /** Shift the projection by part of a pixel. Call `end` after the scene is drawn. */
  begin(camera:Camera,lens:GameLens,w:number,h:number,now:number) {
    const T=this.three, v=this.values;
    if(this.webgpu && camera.coordinateSystem!==T.WebGPUCoordinateSystem) {
      // Three would do this at the first draw and lose the shift with it.
      camera.coordinateSystem=T.WebGPUCoordinateSystem;
      (camera as import('three').PerspectiveCamera).updateProjectionMatrix?.();
    }
    camera.updateMatrixWorld();
    this.projection.copy(camera.projectionMatrix);
    this.inverse.copy(camera.projectionMatrixInverse);
    this.place.setFromMatrixPosition(camera.matrixWorld);
    this.aim.set(0,0,-1).transformDirection(camera.matrixWorld);
    const elapsed=this.last===undefined ? 0 : (now-this.last)/1000;
    this.last=now;
    const step=this.place.distanceTo(this.lastPlace);
    this.cut=this.camera!==camera || this.width!==w || this.height!==h || step>8 || this.aim.dot(this.lastAim)<.7;
    if(this.cut)this.count=0;
    this.camera=camera;
    this.width=w;
    this.height=h;
    this.lastPlace.copy(this.place);
    this.lastAim.copy(this.aim);
    this.steady.multiplyMatrices(this.projection,camera.matrixWorldInverse);
    if(this.cut)this.earlier.copy(this.steady);

    const temporal=lens.edges==='temporal' || lens.edges==='fine';
    const [x,y]=temporal ? jitterSteps[this.count%jitterSteps.length] : [0,0];
    const up=this.webgpu ? -1 : 1;
    v.set([w,h,1/w,1/h],rows.size*4);
    v.set([temporal ? 1 : 0,this.count%64,0,0],rows.state*4);
    v.set([x/w,y/h,(now/1000)%1000,0],rows.jitter*4);
    v.set([0,.045,Math.min(.1,elapsed),this.cut ? 1 : 0],rows.motion*4);
    // After a pause the last picture is too old to say how fast things go.
    if(!this.cut && elapsed>0 && elapsed<.25)v[rows.motion*4]=lens.motionBlur ?? 0;
    this.count++;
    if(!temporal)return;
    // Clip space is shifted in proportion to w, which holds for both projections.
    const m=camera.projectionMatrix.elements;
    for(let c=0;c<4;c++) {
      m[c*4]+=2*x/w*m[c*4+3];
      m[c*4+1]+=2*y/h*up*m[c*4+3];
    }
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
  }

  /** Fill the block while the matrices still hold what the scene was drawn with. */
  fill(scene:Scene,camera:Camera,lens:GameLens,h:number) {
    const T=this.three, v=this.values, data=scene.userData, fast=data.softnFast===true;
    const level=(n:unknown)=>typeof n==='number' && Number.isFinite(n) ? Math.max(0,Math.min(2,n)) : 0;
    const {uniforms:u}=this.atmosphere;
    this.atmosphere.update(lens,scene,camera);
    const p=camera.projectionMatrix.elements;
    v[rows.state*4+2]=fast ? 1 : 0;
    v[rows.state*4+3]=p[15]>.5 ? 1 : 0;
    v.set([lens.focusDistance ?? 10,lens.focusRange ?? .5,(lens.aperture ?? 0)*h/1080,0],rows.focus*4);
    u.sheen.value.toArray(v,rows.sheen*4);
    u.haze.value.toArray(v,rows.haze*4);
    u.mistTint.value.toArray(v,rows.tint*4);
    v[rows.tint*4+3]=u.sourceCount.value;
    v.set([level(data.softnOcclusion),lens.occlusionRadius ?? .8,lens.contactShadows ?? 0,lens.contactDistance ?? .5],rows.contact*4);
    v.set([2**(lens.exposure ?? 0),lens.saturation ?? 1,lens.contrast ?? 1,lens.warmth ?? 0],rows.grade*4);
    const curve=lens.toneMapping ? toneCurves.indexOf(lens.toneMapping)+1 : lens.filmic ? 1 : 0;
    v.set([curve,lens.vignette ?? 0,lens.grain ?? 0,lens.fringe ?? 0],rows.finish*4);
    v.set([lens.sharpen ?? 0,level(data.softnBloom),lens.autoExposure ?? 0,
      lens.edges==='fast' || !lens.edges && lens.antialias ? 1 : 0],rows.detail*4);
    const inv=camera.projectionMatrixInverse.elements;
    v.set([inv[10],inv[14],inv[11],inv[15]],rows.depth*4);
    v.set(inv,rows.toView*4);
    v.set(p,rows.toClip*4);
    v.set(camera.matrixWorld.elements,rows.toWorld*4);
    for(let i=0;i<3;i++) {
      u.emitter.value[i].toArray(v,(rows.emitter+i)*4);
      u.radiance.value[i].toArray(v,(rows.radiance+i)*4);
      u.cone.value[i].toArray(v,(rows.cone+i)*4);
    }
    // View space now, to clip space in the last picture.
    this.shadow.multiplyMatrices(this.earlier,camera.matrixWorld).toArray(v,rows.before*4);
    return this.findSun(scene,camera,lens,T);
  }

  /** The brightest sun, preferring one with a shadow map. */
  private findSun(scene:Scene,camera:Camera,lens:GameLens,T:Three):DirectionalLight|undefined {
    const v=this.values;
    let sun:DirectionalLight|undefined, best=0;
    if(lens.contactShadows || lens.sunScattering)scene.traverseVisible(o=>{
      const light=o as DirectionalLight;
      if(!light.isDirectionalLight || !(light.intensity>0))return;
      const score=light.intensity*(light.castShadow ? 100 : 1);
      if(score>best){best=score;sun=light;}
    });
    v.fill(0,rows.sun*4,rows.sun*4+8);
    if(!sun) {
      v[rows.contact*4+2]=0;
      return;
    }
    const {color,intensity,shadow}=sun;
    this.aim.setFromMatrixPosition(sun.matrixWorld);
    this.target.setFromMatrixPosition(sun.target.matrixWorld);
    this.aim.sub(this.target).transformDirection(camera.matrixWorldInverse);
    this.aim.toArray(v,rows.sun*4);
    v[rows.sun*4+3]=lens.sunScattering ?? 0;
    v.set([color.r*intensity,color.g*intensity,color.b*intensity,0],rows.sunlight*4);
    if(!sun.castShadow || !shadow?.map)return;
    v[rows.sunlight*4+3]=1;
    // Three's matrix maps depth from -1..1 to 0..1. WebGPU's is there already,
    // and its pictures count rows from the top.
    this.shadow.copy(shadow.matrix);
    if(this.webgpu)this.shadow.premultiply(this.flip??=new T.Matrix4().set(1,0,0,0, 0,-1,0,1, 0,0,2,-1, 0,0,0,1));
    this.shadow.toArray(v,rows.toShadow*4);
    v[rows.jitter*4+3]=Math.max(.0004,2*Math.abs(shadow.bias));
    return sun;
  }
  private flip?:Matrix4;

  /** Give the camera its own projection back and remember where it stood. */
  end(camera:Camera) {
    camera.projectionMatrix.copy(this.projection);
    camera.projectionMatrixInverse.copy(this.inverse);
  }
  finish() {
    this.earlier.copy(this.steady);
  }
}
