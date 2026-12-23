import type { DataTexture, Scene, ShaderMaterial } from 'three';
import { validSky, validSkyLook, type GameSky, type SkyLook } from './sky-dome';
type Three = typeof import('three');
declare const __SOFTN_GAME_GUEST__: boolean;

/** `sky` lights the scene with the sky that is drawn, clouds and all. */
export const panoramas = ['alpine','sunset','studio','night','custom','sky'] as const;
export interface GameEnvironment {
  preset: typeof panoramas[number];
  intensity: number;
  rotation: number;
  background: boolean;
  /** A 512 by 256 equirectangular Radiance RGBE image, top row first. */
  rgbe?: string;
  /** Draw this sky in place of the picture. The picture goes on lighting the scene. */
  sky?: GameSky;
}

export function validEnvironment(value: unknown): value is GameEnvironment {
  const e = value as GameEnvironment;
  return !!e && panoramas.includes(e.preset) && Number.isFinite(e.intensity) && e.intensity>=0 && e.intensity<=5 &&
    Number.isFinite(e.rotation) && Math.abs(e.rotation)<=360 && typeof e.background === 'boolean' &&
    (e.sky === undefined ? e.preset !== 'sky' : validSky(e.sky)) &&
    (e.preset === 'custom' ? (
      (typeof __SOFTN_GAME_GUEST__ !== 'undefined' && __SOFTN_GAME_GUEST__ && e.rgbe==='') ||
      (typeof e.rgbe === 'string' && e.rgbe.length === 699052 && /^[A-Za-z0-9+/]+=$/.test(e.rgbe))
    ) : e.rgbe === undefined);
}

/** The drawn sky as a picture to light with. Its sun stands where the other
 * pictures have theirs, and skyAngle turns it. The disc is left out, because the
 * sun is a light of its own. */
function paintSky(look:SkyLook, w:number, h:number, put:(i:number,r:number,g:number,b:number)=>void) {
  const level=Math.hypot(look[0],look[2]), sun=[level*.6,look[1],-level*.8];
  const cover=look[7], cloudy=look[3]>0;
  const low=1-smooth(.06,.5,sun[1]), c=[0,0,0];
  const ground=[0,1,2].map(k=>.17*(look[4+k]*Math.max(0,sun[1])*1.6+(look[8+k]+look[12+k])*.5));
  for(let y=0;y<h;y++) {
    const elevation=Math.PI*((y+.5)/h-.5), v=Math.sin(elevation), ring=Math.cos(elevation), up=Math.max(v,0);
    const fall=Math.exp(-4.2*up);
    for(let x=0;x<w;x++) {
      const a=Math.PI*2*((x+.5)/w-.5), dx=Math.cos(a)*ring, dz=Math.sin(a)*ring;
      if(v<-.012) {
        put((y*w+x)*4,ground[0],ground[1],ground[2]);
        continue;
      }
      const toward=Math.max(0,dx*sun[0]+v*sun[1]+dz*sun[2]);
      const side=.5+.5*(level>.001 ? (dx*sun[0]+dz*sun[2])/(ring*level+1e-6) : 0);
      const away=low*(1-side*side*(3-2*side))*.62;
      const glare=toward**6*(.05+.16*low)+toward**70*.16+toward**900*.5;
      let cloud=0;
      if(cloudy && v>.02) {
        const px=dx/(v+.2)*2.1+7, pz=dz/(v+.2)*2.1+7;
        let n=0, size=.5;
        for(let o=0,f=1;o<4;o++,f*=2.1,size*=.5)n+=size*lattice(px*f,pz*f,o);
        cloud=smooth(.86-cover*.62,1.02-cover*.5,n*1.07)*smooth(.02,.16,v)*.92;
      }
      for(let k=0;k<3;k++) {
        const edge=look[12+k]+(look[8+k]-look[12+k])*away;
        const sky=look[8+k]+(edge-look[8+k])*fall+look[4+k]*glare;
        const lit=(edge*.6+look[8+k]*.4)*.36+(look[4+k]*.78+edge*.26)*(.45+.4*toward);
        c[k]=sky+(lit-sky)*cloud;
      }
      put((y*w+x)*4,c[0],c[1],c[2]);
    }
  }
}
const smooth=(a:number,b:number,v:number)=>{const t=Math.min(1,Math.max(0,(v-a)/(b-a)));return t*t*(3-2*t);};
function lattice(x:number,y:number,seed:number) {
  const i=Math.floor(x), j=Math.floor(y), u=x-i, v=y-j, s=u*u*(3-2*u), t=v*v*(3-2*v);
  const at=(p:number,q:number)=>{
    let n=Math.imul(p,374761393)+Math.imul(q,668265263)+Math.imul(seed+1,1274126177);
    n=Math.imul(n^n>>>13,1274126177);
    return ((n^n>>>16)>>>0)/4294967296;
  };
  const a=at(i,j), b=at(i+1,j), c=at(i,j+1), d=at(i+1,j+1);
  return a+(b-a)*s+(c+(d-c)*s-a-(b-a)*s)*t;
}
/** A small change of the light keeps the picture. A day that passes repaints it now and then. */
const skyKey=(look:SkyLook)=>{
  let key='';
  for(let i=0;i<16;i++)if(i!==0 && i!==2 && i!==11 && i!==15)key+=Math.round(look[i]*(i===1 ? 16 : 24))+',';
  return key+Math.round(Math.hypot(look[0],look[2])*16);
};

// Radiance above one matters here. A bright sun or softbox should remain
// visible in the rough metal lobes after Three's PMREM convolution.
export function skyTexture(three: Three, config: GameEnvironment, look?: SkyLook) {
  const w=512,h=256;
  const data = new Uint16Array(w*h*4);
  const half = three.DataUtils.toHalfFloat;
  const put = (i:number,r:number,g:number,b:number) => {
    data[i]=half(Math.min(1024,r)); data[i+1]=half(Math.min(1024,g));
    data[i+2]=half(Math.min(1024,b)); data[i+3]=half(1);
  };
  if (config.rgbe) {
    const raw = atob(config.rgbe);
    for (let y=0; y<h; y++) for (let x=0; x<w; x++) {
      const i=((h-y-1)*w+x)*4, exp=raw.charCodeAt(i+3);
      const f=exp ? Math.pow(2,exp-136) : 0;
      put((y*w+x)*4,raw.charCodeAt(i)*f,raw.charCodeAt(i+1)*f,raw.charCodeAt(i+2)*f);
    }
  } else if (config.preset==='sky' && look) {
    paintSky(look,w,h,put);
  } else {
    const studio=config.preset==='studio', sunset=config.preset==='sunset', night=config.preset==='night';
    const top = sunset ? [.068,.042,.22] : night ? [.006,.012,.057] : [.045,.19,.55];
    const horizon = sunset ? [1.5,.35,.14] : night ? [.06,.13,.29] : [.9,1.1,1.22];
    const sunY = sunset ? .115 : night ? .39 : .55;
    const sunX = Math.sqrt(1-sunY*sunY);
    for(let y=0;y<h;y++) {
      const elevation = Math.PI*((y+.5)/h-.5), v = Math.sin(elevation), ring=Math.cos(elevation);
      for(let x=0;x<w;x++) {
        const a = Math.PI*2*((x+.5)/w-.5), dx=Math.cos(a)*ring, dz=Math.sin(a)*ring;
        const i=(y*w+x)*4;
        if (studio) {
          const panel = (dx<-.58 && Math.abs(dz)<.32 && v>.04 && v<.81) || (dz<-.55 && dx>.2 && dx<.43 && v>-.05);
          const value=panel ? 6 : v>.94 ? 3 : .035+.2*Math.max(v,0);
          put(i,value*.95,value,value*1.09);
        } else {
          const dot = Math.max(0,sunX*(dx*.6-dz*.8)+sunY*v);
          const glare = Math.pow(dot,38)*(night ? .12 : 1.2)+Math.pow(dot,1350)*(night ? 6 : 36);
          const ridge = .05+.024*Math.sin(15*a)+.019*Math.sin(23*a)+.008*Math.cos(63*a);
          const q=Math.pow(Math.max(v,0),.55);
          const value = (k:number) => v<ridge ? horizon[k]*(.08+.037*Math.cos(4*a)) :
            (top[k]*q+horizon[k]*(1-q)) + glare*(sunset ? [1,.43,.13][k] : night ? [.52,.73,1][k] : 1);
          put(i,value(0),value(1),value(2));
        }
      }
    }
  }
  const tex = new three.DataTexture(data,w,h,three.RGBAFormat,three.HalfFloatType);
  tex.mapping=three.EquirectangularReflectionMapping;
  tex.wrapS=three.RepeatWrapping;
  tex.minFilter=three.LinearMipmapLinearFilter;
  tex.magFilter=three.LinearFilter;
  tex.generateMipmaps=true;
  tex.needsUpdate=true;
  return tex;
}

export class StudioSky {
  private texture?: DataTexture;
  private config?: GameEnvironment;
  private look='';
  constructor(private three:Three, private reserve?: (bytes:number)=>boolean) {}

  prepare(scene:Scene) {
    const e=scene.userData.softnEnvironment;
    if (e !== this.config && !validEnvironment(e)) {
      this.dispose();
      return;
    }
    if (!e) return;
    const live=scene.userData.softnSky, look=e.preset==='sky' && validSkyLook(live) ? live : undefined;
    const key=look ? skyKey(look) : '';
    if (!this.texture || this.config?.preset !== e.preset || this.config?.rgbe !== e.rgbe || this.look !== key) {
      // RGBE decode + half-float mip chain, cubemap and PMREM scratch.
      if (this.reserve && !this.reserve(12*1024*1024)) return;
      this.texture?.dispose();
      this.texture=skyTexture(this.three,e,look);
      this.look=key;
    }
    this.config=e;
    return this.texture;
  }

  bind(material:ShaderMaterial, tex:DataTexture | undefined, angle:number) {
    const u=material.uniforms;
    (u.softnSky ??= {value:null}).value=tex ?? null;
    (u.softnSkyStrength ??= {value:0}).value=tex ? this.config!.intensity : 0;
    (u.softnSkyAngle ??= {value:0}).value=tex ? angle : 0;
  }

  dispose() {
    if (this.texture) {
      this.texture.dispose();
      this.texture=undefined;
      this.config=undefined;
      this.reserve?.(0);
    }
  }
}
