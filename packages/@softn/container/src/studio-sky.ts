import type { DataTexture, Scene, ShaderMaterial } from 'three';
import { validSky, type GameSky } from './sky-dome';
type Three = typeof import('three');
declare const __SOFTN_GAME_GUEST__: boolean;

export const panoramas = ['alpine','sunset','studio','night','custom'] as const;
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
    (e.sky === undefined || validSky(e.sky)) &&
    (e.preset === 'custom' ? (
      (typeof __SOFTN_GAME_GUEST__ !== 'undefined' && __SOFTN_GAME_GUEST__ && e.rgbe==='') ||
      (typeof e.rgbe === 'string' && e.rgbe.length === 699052 && /^[A-Za-z0-9+/]+=$/.test(e.rgbe))
    ) : e.rgbe === undefined);
}

// Radiance above one matters here. A bright sun or softbox should remain
// visible in the rough metal lobes after Three's PMREM convolution.
export function skyTexture(three: Three, config: GameEnvironment) {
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
  constructor(private three:Three, private reserve?: (bytes:number)=>boolean) {}

  prepare(scene:Scene) {
    const e=scene.userData.softnEnvironment;
    if (e !== this.config && !validEnvironment(e)) {
      this.dispose();
      return;
    }
    if (!e) return;
    if (!this.texture || this.config?.preset !== e.preset || this.config?.rgbe !== e.rgbe) {
      // RGBE decode + half-float mip chain, cubemap and PMREM scratch.
      if (this.reserve && !this.reserve(12*1024*1024)) return;
      this.texture?.dispose();
      this.texture=skyTexture(this.three,e);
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
