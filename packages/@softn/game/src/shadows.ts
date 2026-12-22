import * as THREE from 'three';
import type { GameProject } from './project';
import { fixedLampBox, type StageLight } from './lighting';

export interface ShadowSettings {
  /** How far from the camera things cast directional shadows, in world units. */
  distance:number;
}
/** Where the sun stands, in degrees. The same two numbers weather uses. */
export interface SunDirection {
  /** Above the horizon. */
  elevation:number;
  /** Clockwise from +Z towards +X. */
  azimuth:number;
}
export const minShadowDistance=5;
export const maxShadowDistance=150;
/** The settings a new scene starts with. createProject leaves them out. */
export const startingLight={shadows:{distance:40}} as const satisfies Partial<GameProject>;

const only=(value:object,...names:string[])=>Object.keys(value).every(key=>names.includes(key));
const between=(n:unknown,min:number,max:number)=>typeof n==='number' && n>=min && n<=max;
const record=(value:unknown):value is Record<string,unknown>=>!!value && typeof value==='object' && !Array.isArray(value);

export function validateSun(p:Pick<GameProject,'shadows'|'sunDirection'|'sunColor'>) {
  const {shadows,sunDirection:aim,sunColor}=p as Record<string,unknown>;
  if(shadows!==undefined && (!record(shadows) || !only(shadows,'distance') ||
      !between(shadows.distance,minShadowDistance,maxShadowDistance)))
    throw new Error('Choose a shadow distance from '+minShadowDistance+' to '+maxShadowDistance+'.');
  if(aim!==undefined && (!record(aim) || !only(aim,'elevation','azimuth') ||
      !between(aim.elevation,0,90) || !between(aim.azimuth,-360,360)))
    throw new Error('Choose a sun height from 0 to 90 degrees and a direction from -360 to 360.');
  if(sunColor!==undefined && (typeof sunColor!=='string' || !/^#[0-9a-f]{6}$/i.test(sunColor)))
    throw new Error('Choose a sun colour such as #ffefd6.');
}

/** The sun of a project that does not aim it. */
export const defaultSun=[-6,10,5] as const;
export const defaultSunColor='#ffefd6';
/** The direction as it reads on the two sliders. */
export function sunDirection(project:Pick<GameProject,'sunDirection'>):SunDirection {
  if(project.sunDirection)return project.sunDirection;
  const [x,y,z]=defaultSun, rad=Math.PI/180;
  return {elevation:Math.atan2(y,Math.hypot(x,z))/rad,azimuth:Math.atan2(x,z)/rad};
}

export function fixedSunBox({shadow}:THREE.DirectionalLight) {
  shadow.bias=-.00025;
  shadow.normalBias=.018*2048/shadow.mapSize.width;
  Object.assign(shadow.camera,{left:-7,right:7,bottom:-7,top:7,near:.1,far:40});
  shadow.camera.updateProjectionMatrix();
}

// The fixed box is 14 units over 2,048 texels and 39.9 deep. Its bias, counted
// in texels, holds for a box of any size.
const normalTexels=.018*2048/14;
const depthTexels=.00025*39.9*2048/14;
/** Room towards the sun for casters outside the view. */
const minimumDepth=60;

const middle=new THREE.Vector3(),forward=new THREE.Vector3();
const right=new THREE.Vector3(),up=new THREE.Vector3(),toSun=new THREE.Vector3();
const turn=new THREE.Quaternion(),scale=new THREE.Vector3();

/** The sphere around everything the camera sees up to `distance`. A sphere
 * keeps the box the same size whichever way the camera turns. The size moves
 * in steps, so a slow zoom seldom changes the texel grid. */
export function shadowBounds(camera:THREE.Camera,distance:number) {
  camera.updateWorldMatrix(true,false);
  camera.matrixWorld.decompose(middle,turn,scale);
  forward.set(0,0,-1).applyQuaternion(turn);
  let radius:number,ahead:number;
  if(camera instanceof THREE.OrthographicCamera) {
    const zoom=camera.zoom || 1;
    ahead=distance/2;
    radius=Math.hypot((camera.right-camera.left)/2/zoom,(camera.top-camera.bottom)/2/zoom,ahead);
    middle.addScaledVector(right.set(1,0,0).applyQuaternion(turn),(camera.right+camera.left)/2)
      .addScaledVector(up.set(0,1,0).applyQuaternion(turn),(camera.top+camera.bottom)/2);
  } else {
    const p=camera as THREE.PerspectiveCamera;
    const high=Math.tan(p.fov*Math.PI/360)/(p.zoom || 1);
    const spread=high*high*(1+p.aspect*p.aspect);
    ahead=Math.min(distance,distance*(1+spread)/2);
    radius=Math.max(ahead,Math.hypot(distance-ahead,distance*Math.sqrt(spread)));
  }
  // An enormous view would leave a texel larger than the things in it.
  radius=Math.min(distance*2,2**(Math.ceil(Math.log2(radius)*4-1e-6)/4));
  return {centre:middle.addScaledVector(forward,ahead),radius};
}

interface Held { light:THREE.DirectionalLight; position:THREE.Vector3; target:THREE.Vector3 }

/** Keep the shadow box of the sun and the directional lamps on the part of the
 * world the camera sees. The lights only move for the length of a draw, so
 * scripts, weather and the editor go on reading the direction they set. */
export class ShadowFollower {
  distance=0;
  /** A lamp with a gizmo on it stays put. */
  still?:THREE.Object3D;
  /** Move the box in steps of this many texels. */
  stride=1;
  private readonly held:Held[]=[];
  private count=0;
  constructor(private readonly scene:THREE.Scene,private readonly sun:THREE.DirectionalLight,
    private readonly lamps:Map<string,StageLight>) {}

  /** Without a distance the lights keep the fixed boxes they were made with. */
  sync(distance=0) {
    if(!!distance!==!!this.distance) {
      if(distance)this.scene.add(this.sun.target);
      else {
        this.sun.target.removeFromParent();
        fixedSunBox(this.sun);
        for(const lamp of this.lamps.values())if(lamp instanceof THREE.DirectionalLight)fixedLampBox(lamp);
      }
    }
    this.distance=distance;
  }

  begin(camera:THREE.Camera) {
    this.count=0;
    if(!this.distance || !(camera instanceof THREE.PerspectiveCamera || camera instanceof THREE.OrthographicCamera))return;
    // Performance quality has a quarter of the map. Spend it on what is near.
    const {centre,radius}=shadowBounds(camera,this.scene.userData.softnFast ? this.distance/2 : this.distance);
    if(!Number.isFinite(centre.x+centre.y+centre.z+radius))return;
    this.place(this.sun,centre,radius);
    for(const lamp of this.lamps.values())if(lamp instanceof THREE.DirectionalLight)this.place(lamp,centre,radius);
  }

  private place(light:THREE.DirectionalLight,centre:THREE.Vector3,radius:number) {
    if(!light.castShadow || !light.visible || light===this.still)return;
    const aim=light.target.position;
    toSun.copy(light.position).sub(aim);
    if(!(toSun.lengthSq()>1e-8))return;
    toSun.normalize();
    // A light straight overhead has no sideways axis of its own. Lean it by
    // half a degree so rounding cannot turn the shadow map about.
    if(Math.hypot(toSun.x,toSun.z)<.01)toSun.set(0,1,.01).normalize();
    // The axes of the shadow camera, which looks at the target with +Y up.
    right.set(0,1,0).cross(toSun).normalize();
    up.crossVectors(toSun,right);
    const shadow=light.shadow,box=shadow.camera;
    const texel=2*radius/shadow.mapSize.width;
    const back=Math.max(minimumDepth,2*radius), step=radius/8, far=back+radius+step;
    if(box.right!==radius || box.far!==far || box.top!==radius || box.left!==-radius || box.bottom!==-radius || box.near!==.1) {
      Object.assign(box,{left:-radius,right:radius,bottom:-radius,top:radius,near:.1,far});
      box.updateProjectionMatrix();
    }
    shadow.normalBias=normalTexels*texel;
    shadow.bias=-depthTexels*texel/(far-.1);

    const held=this.held[this.count++]??={light,position:new THREE.Vector3(),target:new THREE.Vector3()};
    held.light=light;
    held.position.copy(light.position);
    held.target.copy(aim);
    // Whole texels across the map, or every edge would crawl as the camera
    // moves. Depth has no grid, so a coarse step saves updates.
    const across=texel*this.stride;
    const x=Math.round(centre.dot(right)/across)*across, y=Math.round(centre.dot(up)/across)*across;
    const z=Math.round(centre.dot(toSun)/step)*step;
    aim.set(0,0,0).addScaledVector(right,x).addScaledVector(up,y).addScaledVector(toSun,z);
    light.position.copy(aim).addScaledVector(toSun,back);
  }

  end() {
    for(let i=0;i<this.count;i++) {
      const {light,position,target}=this.held[i];
      light.position.copy(position);
      light.target.position.copy(target);
    }
    this.count=0;
  }
}
