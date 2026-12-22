import * as THREE from 'three';
import type { GameSky } from '../../container/src/sky-dome';
import type { GameEnvironment } from '../../container/src/studio-sky';
import type { WeatherSystem } from './weather';

const zenith=new THREE.Color(),horizon=new THREE.Color();

/** Whether the clouds are on the move, so a still scene needs new frames. */
export const skyMoves=(sky?:GameSky)=>!!sky && sky.style==='clouds' && sky.drift>0;

const plain=new WeakMap<GameEnvironment,GameEnvironment>();
/** A host from before drawn skies would fill the background with the small picture that
 * lights the scene. It is asked for its light alone. The look below shows the sky. */
export function plainPicture(environment:GameEnvironment) {
  if(!environment.sky || !environment.background)return environment;
  // One object for as long as the project keeps its own. A panorama is long to check.
  let copy=plain.get(environment);
  if(!copy)plain.set(environment,copy={...environment,background:false});
  return copy;
}

/** What the drawn sky shows now, in the four rows the renderer reads. It only
 * depends on the scene, its weather and the effect clock. */
export function skyLook(out:Float64Array,sky:GameSky,sun:THREE.DirectionalLight,weather:WeatherSystem,time:number,shown=true) {
  const w=weather.above,share=w.share;
  zenith.set(sky.zenith).lerp(w.sky,share);
  horizon.set(sky.horizon).lerp(w.fog,share);
  // Rain and snow need clouds, and so does a sun that weather has dimmed.
  const over=Math.min(1,Math.max(w.rain*1.15,w.snow*1.1,1.25*(1-w.sunlight)));
  const own=sky.style==='clouds' ? sky.cover : 0, cover=own+(Math.max(own,over)-own)*share;
  const {position:p,target:{position:t}}=sun, x=p.x-t.x, y=p.y-t.y, z=p.z-t.z, length=Math.hypot(x,y,z) || 1;
  const strength=sun.visible ? Math.min(1.25,sun.intensity/2) : 0;
  const breeze=time*sky.drift*.012, [wx,,wz]=weather.travel;
  // A hidden sky still turns the light of its picture towards the sun.
  out.set([x/length,y/length,z/length,shown ? cover>0 ? 1 : 0 : -1,
    sun.color.r*strength,sun.color.g*strength,sun.color.b*strength,cover,
    zenith.r,zenith.g,zenith.b,breeze+wx*.004,
    horizon.r,horizon.g,horizon.b,breeze*.35+wz*.004]);
  return out;
}
