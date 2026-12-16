import type {Game} from '@softn/game'
import {prefs} from './ui.ts'
import {height} from './ground.ts'

let current:Game|undefined, restored=false, switchTime=0,run=-1
let low=false, cloudBases:number[]=[]
let lastExposure=-1
const actors=['player','sinder','airship','mara','oren','tavi']

export function updateWorld(game:Game,time:number,lit:boolean,step:number) {
  const node=(id:string)=>game.objects.get(id)
  for(let i=0;i<3;i++){
    const span=node('stair'+i)
    if(span)span.visible=step>i
    const note=node('note_'+i)
    if(note)note.visible=step>i
  }
  const ship=node('airship'),supply=node('supply'),beam=node('beam')
  if(!ship||!supply||!beam)return
  const bell=!!node('beacon_lens')
  for(const id of actors) {
    const disc=node('shade_'+id),actor=node(id)
    if(!disc||!actor)continue
    const {x,y,z}=actor.position
    const ground=height(bell,x,z,step===3)
    const dock=!bell&&Math.abs(x)<12.5&&z>=-6&&z<=15
    disc.visible=actor.visible&&ground>0&&y-ground<1.8
    disc.position.set(x,ground+(dock?.068:.032),z)
  }
  const start=current!==game||game.runId!==run
  if(start||restored!==lit){
    current=game;run=game.runId;restored=lit;switchTime=start?time-7:time
    if(start){
      cloudBases=Array.from({length:15},(_,i)=>node('wisp_'+i)?.position.x??0)
      lastExposure=-1
      // The normal small Studio sun covers the origin. The west light has
      // a larger shadow map which follows the courier around both islands.
      const light=game.lights.get('sunbeam')
      if(light&&'target' in light){
        game.sun.castShadow=false
        const shadow=light.shadow
        const r=bell?18:26
        Object.assign(shadow.camera,{left:-r,right:r,bottom:-r,top:r,near:1,far:125})
        shadow.camera.updateProjectionMatrix()
        shadow.bias=-.00038;shadow.normalBias=.045;shadow.radius=2.5
      }
    }
    if(lit) game.setWeather({
      preset:'Dawn',skyColor:bell?'#89cce4':'#e49879',sunColor:'#ffd79c',sunlight:1.18,
      fogColor:bell?'#c3deec':'#f1c4ab',fogDensity:bell?.0036:.003,fill:1.08,wind:[2.1,0,.8]
    },start||!prefs.motion?0:6)
    else game.setWeather(game.project.weather!)
    supply.visible=beam.visible=lit
    const flare=node('lens_flare')
    if(flare)flare.visible=lit
    for(let i=0;i<8;i++){
      const lamp=node('lamplight_'+i)
      if(lamp)lamp.visible=bell||lit
    }
  }
  if(start||low!==prefs.low||prefs.low&&!game.scene.userData.softnFast){
    low=prefs.low
    if(low||!start)game.setPlayQuality(low?'performance':game.project.playQuality??'full')
    const flowers=node('wildflowers')
    if(flowers)flowers.visible=!low
  }
  // Follow the engine's adaptive quality as well as the player's override.
  // Avoid a four-level bloom pyramid when drawing at performance quality.
  const fast=!!game.scene.userData.softnFast
  const west=game.lights.get('sunbeam')
  if(west)west.castShadow=!fast
  // Keep the light on the central bell and the lens at all qualities.
  // Side lamps retain their painted emissive casings in Performance mode.
  if(bell)for(const id of ['amber_-5','amber_5']){
    const side=game.lights.get(id)
    if(side&&side.visible===fast)side.visible=!fast
  }
  game.scene.userData.softnBloom=fast?0:game.project.bloom??0
  const t=time-switchTime
  const change=!lit?0:prefs.motion?Math.min(1,t/6):1
  const sun=game.lights.get('sunbeam')
  if(sun&&'target' in sun){
    // Quantise the centre to prevent subpixel swimming while walking.
    const p=game.player!.position
    const s=bell?18:26
    const x=Math.round(p.x*8/s)*s/8,z=Math.round(p.z*8/s)*s/8
    sun.position.set(x-27,40,z-22)
    sun.target.position.set(x,3,z)
    // Each sky update crosses the ZIPP scene bridge. Send the dimmer in
    // small steps so a six-second lighting cue never resends it every frame.
    const level=Math.round(change*32)/32
    if(level!==lastExposure){
      sun.intensity=bell?.95+1.55*level:2.35
      sun.color.setRGB(bell?.4+.6*level:1,bell?.57+.18*level:.745,bell?.9-.39*level:.44)
      const env=game.project.environment
      if(env)game.scene.userData.softnEnvironment={...env,intensity:env.intensity+(bell?.41:.04)*level}
      lastExposure=level
    }
  }
  if(!low&&prefs.motion)for(let i=0;i<15;i++){
    const cloud=node('wisp_'+i)
    if(cloud)cloud.position.x=cloudBases[i]+Math.sin(time*.039+i*1.82)*7
  }
  if(lit){
    if(bell){
      const lens=node('beacon_lens')!.position
      beam.position.set(lens.x,lens.y+1.8,lens.z)
      beam.rotation.y=prefs.motion&&t<6 ? (t-6)*Math.PI/3 : Math.atan2(ship.position.x-lens.x,ship.position.z-lens.z)
      supply.position.set(14+Math.sin(time*.4)*4,9+Math.sin(time),5+Math.cos(time*.4)*10)
    } else {
      beam.rotation.y=Math.atan2(ship.position.x-beam.position.x,ship.position.z-beam.position.z)
      supply.position.y=2.65+.12*Math.sin(time)
    }
    const span=Math.hypot(ship.position.x-beam.position.x,ship.position.z-beam.position.z)
    const drop=beam.position.y-ship.position.y-(bell?1.5:9)
    beam.rotation.x=Math.atan2(drop,span)
    if(!bell)beam.scale.z=Math.hypot(drop,span)/390
  }
  const blades=node('vanes')
  if(blades)blades.rotation.z=lit?time*.57:.25
  for(const s of [-1,1]) {
    const flag=node('flag_'+s)
    if(flag)flag.rotation.set(0,.13*Math.cos(time*4),lit?.08*Math.cos(time*2):-1.13)
  }
  const ropes=node('bridge_ropes')
  if(ropes)ropes.rotation.z=.017*Math.sin(time*1.55)
  for(let i=0;i<5;i++){
    const gull=node('gull_'+i)
    if(!gull)continue
    const a=time*.33+i*2.18
    gull.position.set(Math.sin(a)*(15+i),11+i*.7+Math.cos(a*4),Math.cos(a)*16)
    gull.rotation.set(0,a-Math.PI/2,.17)
  }
  for(let i=0;i<7;i++){
    const fish=node('fish_'+i)
    if(!fish)continue
    const a=time*.72+i*.4, z=bell?30:-7
    const scatter=Math.max(0,1-Math.abs(ship.position.z-z)/9)
    fish.position.set(Math.sin(a)*(3+i*.5+scatter*7),4+Math.cos(a*1.5)+scatter*i*.4,z+Math.cos(a)*3)
    fish.rotation.y=a-Math.PI/2
  }
  const ray=node('sky_ray')
  if(ray){
    const a=time*.2
    ray.position.set(28+Math.sin(a)*8,7+Math.sin(a*2)*4,-9+Math.cos(a)*19)
    ray.rotation.y=a-Math.PI/2
  }
}
