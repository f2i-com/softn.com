import type { Vector3 } from 'three';

export type LandscapeBiome='meadow'|'alpine'|'autumn';

/** A world-space, seeded height field. Render tiles form a sliding square
 * around the focus. Physics can sample the same field anywhere. */
export interface LandscapeSettings {
  biome:LandscapeBiome;
  seed:number;
  /** Tile side in world units. */
  size:number;
  /** Even number of grid squares per side. */
  resolution:number;
  /** Number of neighboring rings. One gives nine tiles, two gives 25. */
  radius:1|2;
  focus:'camera'|'player';
  /** Center elevation and maximum distance above or below it. */
  level:number;
  amplitude:number;
  /** Width of the largest hills, in world units. */
  wavelength:number;
  /** Flat, tree-free area around world XZ = 0. */
  clearing:number;
  /** Optional open trail following the Z axis, centered at X = 0. */
  trailWidth?:number;
  /** Maximum grass clumps and decorative trees per tile. */
  grass:number;
  trees:number;
  /** Wind response of the vegetation. */
  wind:number;
  /** A realistic material for the ground. The colours stay those of the biome. */
  ground?:typeof groundKinds[number];
}
export const groundKinds=['grass','soil','sand','gravel','snow','rock','stone'] as const;

export function createLandscape(biome:LandscapeBiome='meadow',seed=37):LandscapeSettings {
  const mountain=biome==='alpine';
  return {biome,seed,size:24,resolution:16,radius:1,focus:'player',level:0,
    amplitude:mountain ? 8 : 4,wavelength:mountain ? 34 : 42,clearing:7,
    grass:mountain ? 130 : 256,trees:mountain ? 17 : biome==='autumn' ? 13 : 10,wind:1};
}

export function validateLandscape(value:unknown):asserts value is LandscapeSettings {
  const l=value as LandscapeSettings;
  if(!l || typeof l!=='object' || Array.isArray(l) || !['meadow','alpine','autumn'].includes(l.biome) ||
     (l.focus!=='camera' && l.focus!=='player')) throw new Error('Choose a landscape biome and a camera or player focus.');
  const range=(n:number,min:number,max:number)=>Number.isFinite(n) && n>=min && n<=max;
  if(!Number.isInteger(l.seed) || !range(l.seed,0,2147483647)) throw new Error('Landscape seed must be an integer from 0 to 2147483647.');
  if(!Number.isInteger(l.size) || !range(l.size,8,128) || !Number.isInteger(l.resolution) ||
     l.resolution%2 || !range(l.resolution,4,32) || (l.radius!==1 && l.radius!==2))
    throw new Error('Landscape tiles need size 8–128, an even resolution of 4–32 and one or two rings.');
  if(!range(l.level,-500,500) || !range(l.amplitude,0,64) || !range(l.wavelength,4,256) || !range(l.clearing,0,256) ||
     (l.trailWidth!==undefined && !range(l.trailWidth,0,128)))
    throw new Error('Invalid landscape elevation, amplitude, wavelength or clearing radius.');
  if(!Number.isInteger(l.grass) || !range(l.grass,0,1024) || !Number.isInteger(l.trees) ||
      !range(l.trees,0,48) || !range(l.wind,0,3)) throw new Error('Each tile supports up to 1024 grass clumps, 48 trees and wind 0–3.');
  if(l.ground!==undefined && !groundKinds.includes(l.ground))throw new Error('The ground of a landscape can be '+groundKinds.join(', ')+'.');
}

export function hash(seed:number,x:number,z:number) {
  let h=seed ^ Math.imul(x,0x9e3779b1) ^ Math.imul(z,0x85ebca77);
  h=Math.imul(h ^ (h>>>16),0x7feb352d);
  h=Math.imul(h ^ (h>>>15),0x846ca68b);
  return ((h ^ (h>>>16))>>>0)/4294967296;
}

const smooth=(v:number)=>v*v*(3-2*v);

function noise(seed:number,x:number,z:number) {
  const i=Math.floor(x), j=Math.floor(z);
  const a=smooth(x-i), b=smooth(z-j);
  const lo=hash(seed,i,j)*(1-a)+hash(seed,i+1,j)*a;
  const hi=hash(seed,i,j+1)*(1-a)+hash(seed,i+1,j+1)*a;
  return 2*(lo*(1-b)+hi*b)-1;
}

// One bounded, direct-mapped sample cache per live settings object. The
// coordinates are tags: revisiting an evicted location is deterministic.
// No physics state depends on a visual chunk still being resident.
const width=128, count=width*width;
export class LandscapeField {
  private readonly heights=new Float32Array(count).fill(NaN);
  private readonly xs=new Int32Array(count);
  private readonly zs=new Int32Array(count);
  readonly step:number;
  readonly min:number;
  readonly max:number;
  constructor(readonly settings:LandscapeSettings) {
    validateLandscape(settings);
    this.step=settings.size/settings.resolution;
    this.min=settings.level-settings.amplitude-1e-4;
    this.max=settings.level+settings.amplitude+1e-4;
  }

  vertex(i:number,j:number) {
    const index=(i & (width-1))+width*(j & (width-1));
    if(this.xs[index]===i && this.zs[index]===j && !Number.isNaN(this.heights[index])) return this.heights[index];
    const {seed,wavelength,level,amplitude,clearing,biome}=this.settings;
    const x=i*this.step, z=j*this.step;
    const distance=Math.sqrt(x*x+z*z);
    let h=level;
    if(amplitude && distance>clearing+this.step*Math.SQRT2) {
      const weight=smooth(Math.min(1,(distance-clearing-this.step*Math.SQRT2)/(wavelength*.27)));
      // Rotate the lattice between octaves to avoid aligning ridges to
      // tile edges, even when the tile and wavelength are the same size.
      const u=(.8*x-.6*z)/wavelength+3.37, v=(.6*x+.8*z)/wavelength-7.61;
      const large=noise(seed,u,v), medium=noise(seed+91,2.17*v+u,2.17*u-v);
      const detail=noise(seed+1231,5.13*u,-5.13*v);
      const relief=biome==='alpine'
        ? .66*(1-1.65*Math.abs(large))+.26*medium+.08*detail
        : .61*large+.29*medium+.1*detail;
      h+=weight*amplitude*relief;
    }
    this.xs[index]=i;
    this.zs[index]=j;
    this.heights[index]=h;
    return this.heights[index];
  }

  /** Exact interpolation and normal of the render triangle, including
   * negative cells and the shared diagonal. */
  height(x:number,z:number,normal?:Vector3) {
    const u=x/this.step, v=z/this.step;
    const i=Math.floor(u), j=Math.floor(v), a=u-i, b=v-j;
    const right=this.vertex(i+1,j), back=this.vertex(i,j+1);
    const upper=a+b>1;
    const base=upper ? this.vertex(i+1,j+1) : this.vertex(i,j);
    const dx=upper ? base-back : right-base, dz=upper ? base-right : back-base;
    normal?.set(-dx,this.step,-dz).normalize();
    return upper ? base+(a-1)*dx+(b-1)*dz : base+a*dx+b*dz;
  }
}

const fields=new WeakMap<LandscapeSettings,LandscapeField>();

export function landscapeField(settings:LandscapeSettings) {
  let field=fields.get(settings);
  if(!field || field.settings.seed!==settings.seed || field.settings.biome!==settings.biome ||
     field.settings.size!==settings.size || field.settings.resolution!==settings.resolution ||
     field.settings.amplitude!==settings.amplitude || field.settings.level!==settings.level ||
     field.settings.wavelength!==settings.wavelength || field.settings.clearing!==settings.clearing) {
    field=new LandscapeField({...settings});
    fields.set(settings,field);
  }
  return field;
}

export function landscapeHeight(settings:LandscapeSettings,x:number,z:number) {
  if(!Number.isFinite(x) || !Number.isFinite(z)) throw new Error('Use finite landscape coordinates.');
  return landscapeField(settings).height(x,z);
}
