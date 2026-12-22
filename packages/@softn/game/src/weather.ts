import * as THREE from 'three';
import type { GameProject, Vec3 } from './project';
import { WeatherClouds } from './weatherClouds';
import { defaultSun, defaultSunColor, sunDirection } from './shadows';

export const weatherPresets = ['Clear','Dawn','Mist','Rain','Snow','Storm','Dusk'] as const;
export type WeatherPreset = typeof weatherPresets[number];

export interface WeatherSettings {
  /** Unspecified fields are read from the preset, defaulting to Clear. */
  preset?: WeatherPreset;
  rain?: number;
  snow?: number;
  /** World-space wind in metres per second. */
  wind?: Vec3;
  gusts?: number;
  fogDensity?: number;
  fogColor?: string;
  skyColor?: string;
  sunColor?: string;
  /** Multipliers on project.sun and project.fill. */
  sunlight?: number;
  fill?: number;
  /** Degrees above the horizon, and clockwise from +Z towards +X. */
  elevation?: number;
  azimuth?: number;
  seed?: number;
  /** Repeatedly hold, fade to the target, hold there, then fade back. */
  cycle?: { target:WeatherPreset; hold:number; fade:number };
}
type Conditions = Required<Omit<WeatherSettings,'cycle'>>;
export interface WeatherState extends Conditions {
  enabled:boolean;
  transitioning:boolean;
  /** Current target contribution, including automatic cycles. */
  progress:number;
  target?:WeatherPreset;
}

const presets:Record<WeatherPreset,Omit<Conditions,'preset'|'seed'>>={
  Clear:{rain:0,snow:0,wind:[.72,0,.22],gusts:.2,fogDensity:.008,fogColor:'#d6eefc',skyColor:'#91c9f7',
    sunColor:'#fff2d1',sunlight:1,fill:1,elevation:53,azimuth:-50},
  Dawn:{rain:0,snow:0,wind:[-.58,0,.36],gusts:.32,fogDensity:.024,fogColor:'#ffcca1',skyColor:'#ffb181',
    sunColor:'#ffbe76',sunlight:1.24,fill:.87,elevation:21,azimuth:-62},
  Mist:{rain:0,snow:0,wind:[.4,0,.3],gusts:.5,fogDensity:.073,fogColor:'#c3deeb',skyColor:'#c3deeb',
    sunColor:'#e3f4fb',sunlight:.47,fill:.91,elevation:34,azimuth:-54},
  Rain:{rain:.58,snow:0,wind:[2.8,0,1.3],gusts:.5,fogDensity:.038,fogColor:'#779db2',skyColor:'#6e8ca9',
    sunColor:'#bad7fa',sunlight:.55,fill:.73,elevation:43,azimuth:-46},
  Snow:{rain:0,snow:.71,wind:[-.98,0,.51],gusts:.5,fogDensity:.033,fogColor:'#bacedf',skyColor:'#a6bbe5',
    sunColor:'#c9e1fc',sunlight:.76,fill:.83,elevation:36,azimuth:-57},
  Storm:{rain:1,snow:0,wind:[6.8,0,2.1],gusts:1,fogDensity:.057,fogColor:'#3d5275',skyColor:'#354765',
    sunColor:'#94bffa',sunlight:.38,fill:.58,elevation:29,azimuth:24},
  Dusk:{rain:0,snow:0,wind:[-.65,0,-.6],gusts:.35,fogDensity:.032,fogColor:'#8e709c',skyColor:'#664c90',
    sunColor:'#ff9166',sunlight:1.09,fill:.54,elevation:12,azimuth:109},
};

export function createWeather(preset:WeatherPreset='Clear'):Conditions {
  if(!weatherPresets.includes(preset))throw new Error('Unknown weather preset.');
  const base=presets[preset];
  return {...base,preset,wind:[...base.wind],seed:37};
}

const range=(n:unknown,min:number,max:number)=>typeof n==='number' && n>=min && n<=max;
export function validateWeather(settings:WeatherSettings) {
  if(!settings || typeof settings!=='object' || Array.isArray(settings)) throw new Error('Invalid weather settings.');
  const w=settings;
  const optional=(n:unknown,min:number,max:number)=>n===undefined || range(n,min,max);
  if((w.preset!==undefined && !weatherPresets.includes(w.preset)) ||
      ![w.rain,w.snow,w.gusts,w.fogDensity].every(n=>optional(n,0,1)) ||
      ![w.fogColor,w.sunColor,w.skyColor].every(c=>c===undefined || typeof c==='string' && /^#[0-9a-f]{6}$/i.test(c)) ||
      !optional(w.sunlight,0,4) || !optional(w.fill,0,4) || !optional(w.elevation,0,90) || !optional(w.azimuth,-360,360) ||
      (w.seed!==undefined && (!Number.isInteger(w.seed) || !range(w.seed,0,2147483647))) ||
      (w.wind!==undefined && (!Array.isArray(w.wind) || w.wind.length!==3 || ![0,1,2].every(i=>range(w.wind![i],-20,20))))) {
    throw new Error('Invalid precipitation, wind or weather lighting.');
  }
  const c=w.cycle;
  if(c!==undefined && (!c || typeof c!=='object' || Array.isArray(c) || !weatherPresets.includes(c.target) ||
      !range(c.hold,0,86400) || !range(c.fade,.1,86400))) throw new Error('Invalid weather cycle.');
}

const rad=Math.PI/180;
const mix=(a:number,b:number,t:number)=>a+(b-a)*t;
const ease=(t:number)=>t*t*(3-2*t);
const area=(t:number)=>t*t*t*(1-.5*t);
const colour=(color:THREE.Color)=>'#'+color.getHexString();

interface Frame extends Conditions {
  /** How much of this comes from weather and not from the scene's own light. */
  share:number;
  sky:THREE.Color;
  light:THREE.Color;
  fog:THREE.Color;
}

function frame(settings:WeatherSettings):Frame {
  const values=createWeather(settings.preset);
  // Assign only defined properties. An editor patch may clear an override.
  const result={...values};
  for(const key of Object.keys(values) as (keyof Conditions)[]) {
    if(settings[key]!==undefined) Object.assign(result,{[key]:settings[key]});
  }
  return {...result,share:1,wind:[...result.wind],sky:new THREE.Color(result.skyColor),
    light:new THREE.Color(result.sunColor),fog:new THREE.Color(result.fogColor)};
}

function snapshot(p:Frame):Conditions {
  return {preset:p.preset,seed:p.seed,wind:[...p.wind],rain:p.rain,snow:p.snow,gusts:p.gusts,
    fogColor:colour(p.fog),sunColor:colour(p.light),skyColor:colour(p.sky),fogDensity:p.fogDensity,
    sunlight:p.sunlight,fill:p.fill,elevation:p.elevation,azimuth:p.azimuth};
}

function interpolate(p:Frame,a:Frame,b:Frame,t:number) {
  p.preset=t<.5?a.preset:b.preset;
  p.share=mix(a.share,b.share,t);
  p.seed=b.seed;
  p.rain=mix(a.rain,b.rain,t);
  p.snow=mix(a.snow,b.snow,t);
  p.gusts=mix(a.gusts,b.gusts,t);
  for(let i=0;i<3;i++) p.wind[i]=mix(a.wind[i],b.wind[i],t);
  p.fogDensity=mix(a.fogDensity,b.fogDensity,t);
  p.sunlight=mix(a.sunlight,b.sunlight,t);
  p.fill=mix(a.fill,b.fill,t);
  p.elevation=mix(a.elevation,b.elevation,t);
  const delta=((b.azimuth-a.azimuth)%360+540)%360-180;
  p.azimuth=t===1 ? b.azimuth : ((a.azimuth+t*delta+900)%360)-180;
  p.sky.copy(a.sky).lerp(b.sky,t);
  p.light.copy(a.light).lerp(b.light,t);
  p.fog.copy(a.fog).lerp(b.fog,t);
}

/** The clock is sampled directly. Seeking or replaying a weather cycle never
 * depends on frame rate, wall time, timer callbacks or random state. */
export class WeatherSystem {
  private readonly clouds?:WeatherClouds;
  private readonly current=frame({});
  private readonly drift:Vec3=[0,0,0];
  private readonly origin:Vec3=[0,0,0];
  private readonly mist=new THREE.FogExp2('#ffffff',0);
  private project?:GameProject;
  private from=frame({});
  private to=frame({});
  private alternate?:Frame;
  private cycle?:WeatherSettings['cycle'];
  private time=0;
  private start=0;
  private duration=0;
  private enabled=false;
  private clearing=false;
  private progress=1;
  private transitioning=false;
  readonly wind:Vec3=[0,0,0];

  constructor(private scene:THREE.Scene, private sun:THREE.DirectionalLight,
              private rim:THREE.DirectionalLight,private sky:THREE.HemisphereLight,draw=true) {
    if(draw)this.clouds=new WeatherClouds(scene);
  }

  sync(project:GameProject) {
    this.project=project;
    this.reset();
  }

  private baseline():Frame {
    const project=this.project!, aim=sunDirection(project);
    return {...frame({rain:0,snow:0,wind:[0,0,0],gusts:0,skyColor:project.background,
      fogDensity:project.fog?.density ?? 0,fogColor:project.fog?.color ?? project.background,
      sunColor:project.sunColor ?? defaultSunColor,elevation:aim.elevation,azimuth:aim.azimuth}),share:0};
  }

  reset() {
    if(!this.project)return;
    this.time=this.start=this.duration=0;
    this.drift.fill(0);
    this.origin.fill(0);
    this.from=this.to=this.baseline();
    interpolate(this.current,this.to,this.to,1);
    this.set(this.project.weather ?? null);
  }

  /** Omitting fields inherits the chosen preset. Null restores scene lighting. */
  set(settings:WeatherSettings | WeatherPreset | null,seconds=0) {
    if(!this.project || !range(seconds,0,86400)) return false;
    const target=typeof settings==='string' ? {preset:settings} : settings;
    try {
      if(target!==null) validateWeather(target);
    } catch {return false;}
    this.start=this.time;
    this.duration=seconds;
    // Preserve linear colour precision if a transition is interrupted.
    const p=this.current;
    this.from={...p,wind:[...p.wind],sky:p.sky.clone(),light:p.light.clone(),fog:p.fog.clone()};
    this.to=target ? frame(target) : this.baseline();
    this.cycle=target?.cycle && {...target.cycle};
    this.alternate=this.cycle ? frame({...createWeather(this.cycle.target),seed:this.to.seed}) : undefined;
    this.clearing=target===null;
    this.enabled=true;
    for(let i=0;i<3;i++) this.origin[i]=this.drift[i];
    this.update(this.time);
    return true;
  }

  get active(){return this.enabled && (!!this.cycle || this.transitioning || this.liveCount>0 ||
    this.current.gusts>0 && this.wind.some(n=>n!==0));}
  get liveCount(){return this.clouds?.count ?? 0;}
  /** What the drawn sky takes from weather. */
  get above():Readonly<Pick<Frame,'share'|'sky'|'fog'|'rain'|'snow'|'sunlight'>>{return this.current;}
  /** How far the wind has carried things since the scene began. */
  get travel():Readonly<Vec3>{return this.drift;}

  state():WeatherState {
    return {...snapshot(this.current),wind:[...this.wind],enabled:this.enabled,
      transitioning:this.transitioning,progress:this.progress,
      target:this.clearing ? undefined : (this.alternate ?? this.to).preset};
  }

  update(seconds:number,_camera?:THREE.Camera) {
    if(!Number.isFinite(seconds))return;
    this.time=seconds;
    if(!this.enabled || !this.project)return;
    const elapsed=Math.max(0,seconds-this.start), d=this.duration;
    const p=this.current;
    const t=d ? Math.min(1,elapsed/d) : 1;
    let share=0;
    if(t<1 || !this.cycle || !this.alternate) {
      this.progress=ease(t);
      this.transitioning=t<1;
      interpolate(p,this.from,this.to,this.progress);
    } else {
      const {hold,fade}=this.cycle;
      const span=hold+fade;
      const time=elapsed-d, within=time%(2*span);
      const returnLeg=within>=span;
      const half=returnLeg ? within-span : within;
      const phase=Math.max(0,(half-hold)/fade);
      this.progress=returnLeg ? 1-ease(phase) : ease(phase);
      this.transitioning=half>hold;
      interpolate(p,this.to,this.alternate,this.progress);
      // Integral of the other preset's contribution, including full cycles.
      share=Math.floor(time/(2*span))*span + (returnLeg ? .5*fade+half-fade*area(phase) : fade*area(phase));
    }
    const gust=.55*p.gusts*(.72*Math.sin(1.57*seconds)+.28*Math.sin(3.44*seconds+.34));
    const gustTravel=-.55*p.gusts*(.72*Math.cos(1.57*seconds)/1.57+.28*Math.cos(3.44*seconds+.34)/3.44);
    for(let i=0;i<3;i++) {
      // Integrating the smoothstep weights keeps droplets in their previous
      // positions as wind changes direction. The flow is periodic on the GPU.
      const a=this.from.wind[i], b=this.to.wind[i];
      this.drift[i]=this.origin[i]+a*d*t+(b-a)*d*area(t)+b*Math.max(0,elapsed-d)
        +share*((this.alternate?.wind[i] ?? b)-b);
      this.wind[i]=p.wind[i]*(1+gust);
    }
    const sun=this.sun;
    const height=p.elevation*rad, bearing=p.azimuth*rad;
    const distance=Math.sqrt(161);
    sun.position.set(Math.sin(bearing)*Math.cos(height),Math.sin(height),Math.cos(bearing)*Math.cos(height)).multiplyScalar(distance);
    sun.intensity=this.project.sun*p.sunlight;
    sun.visible=sun.intensity>0;
    sun.color.copy(p.light);
    this.rim.intensity=1.1*(this.project.fill ?? 1)*p.fill;
    this.sky.intensity=1.65*(this.project.fill ?? 1)*p.fill;
    if(this.scene.background instanceof THREE.Color)this.scene.background.copy(p.sky);
    this.mist.color.copy(p.fog);
    this.mist.density=p.fogDensity;
    this.scene.fog=this.mist;
    this.clouds?.update(seconds,p.rain,p.snow,this.wind,this.drift,p.wind,gustTravel,p.seed);
    if(this.clearing && t===1){
      this.enabled=false;
      if(!this.project.sunDirection)sun.position.set(...defaultSun);
      if(!p.fogDensity)this.scene.fog=null;
    }
  }
  dispose(){ this.clouds?.dispose(); }
}
