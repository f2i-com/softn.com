import * as THREE from 'three'
import { waveCode } from './ocean.js'
import { footColumn } from './profile.js'

const slots = 40
const each = 1 / 30
const perSlot = 150

const place = `
${waveCode}
uniform float sweep;
/** The surface that was at column s when it was new, after the wave has run on under it. */
vec4 carried(float x,float s,float age) {
  float phase=wavePhase(x), before=phase-sweep*age/run, tall=waveTall(x);
  float arc=waveNature(s,before).x*tall-pace*age*.97;
  float lo=.3, hi=.99;
  for(int i=0;i<8;i++) {
    float mid=(lo+hi)*.5;
    if(waveNature(mid,phase).x*tall<arc)lo=mid; else hi=mid;
  }
  float found=(lo+hi)*.5;
  vec2 q=waveSlice(found,phase)*tall;
  return vec4(x,q.y,front+q.x+waveBend(x),found);
}`

const wakeVertex = `
${place}
uniform vec4 trail[${slots}];
uniform float newest;
varying vec3 vFoam;
varying float vDeep;
void main() {
  // position.x counts back from the board, position.y goes across.
  int back=int(position.x+.5);
  int i=int(mod(newest-float(back)+${slots * 2}.,${slots}.)), j=int(mod(newest-float(back)-1.+${slots * 2}.,${slots}.));
  vec4 a=trail[i], b=trail[j];
  float age=max(0.,time-a.w), older=max(0.,time-b.w);
  vec4 here=carried(a.x,a.y,age), next=carried(b.x,b.y,older);
  vec3 dir=here.xyz-next.xyz;
  float dl=length(dir);
  dir=dl>.02 ? dir/dl : vec3(1.,0.,0.);
  float s=here.w, phase=wavePhase(a.x);
  vec2 q1=waveSlice(s-.01,phase), q2=waveSlice(s+.01,phase);
  vec3 climb=normalize(vec3(0.,q1.y-q2.y,q1.x-q2.x));
  vec3 up=normalize(cross(climb,vec3(1.,0.,0.)));
  if(up.y<-.3)up=-up;
  vec3 side=normalize(cross(up,dir));
  float wide=(.05+.85*(1.-exp(-age*1.6)))*(.75+.6*abs(a.z));
  vec3 at=here.xyz+side*position.y*wide+up*(.02+.03*min(1.,age*3.));
  // Inside a tube the lip throws the trail away.
  float kept=mix(1.,smoothstep(.505,.55,s),smoothstep(-.35,.05,phase));
  float broken=dl>1.4 || age>2.4 || b.w<-50. || a.z==0. ? 0. : 1.;
  vFoam=vec3(position.y,age,(.62+.38*abs(a.z))*broken*kept);
  vec4 seen=viewMatrix*vec4(at,1.);
  vDeep=-seen.z;
  gl_Position=projectionMatrix*seen;
}`
const wakeFragment = `
uniform sampler2D imageMap1, imageMap2;
uniform vec3 sunlight, skylight, haze;
uniform float mist, time, daylight;
varying vec3 vFoam;
varying float vDeep;
void main() {
  float side=abs(vFoam.x), age=vFoam.y;
  vec2 at=vec2(vFoam.x*(.06+.3*(1.-exp(-age*1.6))),(time-age)*3.4);
  float lace=.6*texture2D(imageMap1,at*vec2(1.3,.8)).a+.4*texture2D(imageMap1,at.yx*2.3+.4).a, bubbles=texture2D(imageMap2,at*2.6).a;
  // Foam rolls off the two rails and closes behind the tail.
  float rails=.72*exp(-pow((side-.6)*3.2,2.))+.95*exp(-side*side*4.);
  float cover=rails*.74*exp(-age*.8)*vFoam.z*smoothstep(1.,.8,side)*smoothstep(0.,.03,age);
  float a=smoothstep(1.-cover,1.55-cover,lace*.72+bubbles*.42);
  if(a<.01)discard;
  float far=1.-exp(-mist*mist*vDeep*vDeep);
  gl_FragColor=vec4(mix(skylight*(.6+.35*bubbles)+sunlight*(.03+.09*bubbles)*daylight,haze,far),a*.8);
  #include <colorspace_fragment>
}`

const sprayVertex = `
uniform vec4 origin[${slots}];
uniform vec4 thrown[${slots}];
uniform float time, daylight;
uniform vec3 wind;
attribute vec4 seed;
varying vec2 vCorner;
varying vec4 vTone;
varying float vLook, vDeep;
float hash(float n) {return fract(sin(n)*43758.5453);}
void main() {
  int i=int(seed.x);
  vec4 from=origin[i], push=thrown[i];
  float age=time-from.w-seed.y*${(each * 1.4).toFixed(4)};
  float n=seed.z*91.7+floor(from.w*30.)*.37;
  float a=hash(n), b=hash(n+3.1), c=hash(n+7.7), d=hash(n+11.3);
  bool cloudy=seed.w<.32;
  float strong=length(push.xyz), life=(cloudy ? .55 : .5)+.75*a*min(1.,strong/7.);
  // Some drops are thrown hard, most fall short, so the fan has a soft edge.
  vec3 v=push.xyz*(.3+.85*b)+vec3(c-.5,d*.9-.15,a-.5)*(.5+strong*.3);
  float drag=cloudy ? 2.2 : .75, k=(1.-exp(-drag*age))/drag, fall=cloudy ? 4.5 : 9.8;
  vec3 at=from.xyz+vec3(c-.5,0.,d-.5)*.16+wind*(cloudy ? .55 : .1)*(age-k)+v*k-vec3(0.,fall*(age-k)/drag,0.);
  vec3 going=v*exp(-drag*age)-vec3(0.,fall*k,0.);
  float t=clamp(age/life,0.,1.);
  bool shown=age>0. && age<life && hash(n+23.)<(cloudy ? smoothstep(.16,.6,push.w) : push.w);
  float size=cloudy ? mix(.05,.24,sqrt(t))*(.35+a) : .0022+.0065*c*c*c;
  vec4 centre=viewMatrix*vec4(at,1.);
  float least=cloudy ? size : max(size,-centre.z*.0011), faint=size/least;
  size=least;
  vec2 corner=position.xy*2.;
  vec2 spun=corner;
  {
    vec3 m=mat3(viewMatrix)*going;
    float fast=length(m.xy);
    vec2 way=fast>.01 ? m.xy/fast : vec2(0.,1.);
    spun=way*corner.y*(1.+(cloudy ? min(.7,fast*.16) : min(1.6,fast*.0022/size)))+vec2(way.y,-way.x)*corner.x;
  }
  centre.xy+=spun*size;
  vCorner=corner;
  vLook=cloudy ? 1.+d : 0.;
  vDeep=-centre.z;
  vTone=vec4(vec3(daylight),(cloudy ? .15 : .9)*faint*(1.-t)*smoothstep(0.,.05,t+.02)*smoothstep(cloudy ? .8 : 1.,cloudy ? 2.4 : 2.8,vDeep));
  gl_Position=projectionMatrix*centre;
  vec4 nearer=projectionMatrix*(centre+vec4(0.,0.,cloudy ? size*1.6+.55 : 0.,0.));
  if(nearer.w>.1)gl_Position.z=nearer.z/nearer.w*gl_Position.w;
  if(!shown)gl_Position=vec4(0.,0.,-9.,1.);
}`

/** The white line behind the board and the water that its rails throw. */
export function makeWake(game, shared, spray, fragment) {
  const trail = new Float32Array(slots * 4),
    origin = new Float32Array(slots * 4),
    thrown = new Float32Array(slots * 4)
  for (let i = 3; i < slots * 4; i += 4) trail[i] = origin[i] = -99
  const values = { trail: { value: trail }, origin: { value: origin }, thrown: { value: thrown }, newest: { value: 0 }, daylight: { value: 1 } }
  const common = {}
  for (const name of ['time', 'peel', 'run', 'front', 'high', 'pace', 'chop', 'steep', 'focus', 'imageMap', 'imageMap1', 'imageMap2']) common[name] = shared[name]
  const uniforms = { ...common, ...spray.values, ...values }
  const strip = new THREE.BufferGeometry(),
    across = 8,
    points = [],
    index = []
  for (let i = 0; i < slots - 1; i++)
    for (let j = 0; j <= across; j++) {
      points.push(i, (2 * j) / across - 1, 0)
      if (i < slots - 2 && j < across) {
        const p = i * (across + 1) + j,
          q = p + across + 1
        index.push(p, q, p + 1, p + 1, q, q + 1)
      }
    }
  strip.setAttribute('position', new THREE.Float32BufferAttribute(points, 3))
  strip.setIndex(index)
  strip.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5)
  const foam = new THREE.Mesh(strip, new THREE.ShaderMaterial({ vertexShader: wakeVertex, fragmentShader: wakeFragment, uniforms, transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }))
  foam.renderOrder = 3
  const n = slots * perSlot,
    seeds = new Float32Array(n * 4),
    quads = new THREE.InstancedBufferGeometry()
  for (let i = 0; i < n; i++) {
    seeds[i * 4] = i % slots
    for (let k = 1; k < 4; k++) seeds[i * 4 + k] = game.random()
  }
  quads.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0]), 3))
  quads.setIndex([0, 1, 2, 0, 2, 3])
  quads.setAttribute('seed', new THREE.InstancedBufferAttribute(seeds, 4))
  quads.instanceCount = n
  quads.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5)
  const drops = new THREE.Mesh(quads, new THREE.ShaderMaterial({ vertexShader: sprayVertex, fragmentShader: fragment, uniforms, transparent: true, depthWrite: false, side: THREE.DoubleSide }))
  drops.renderOrder = 6
  for (const mesh of [foam, drops]) {
    mesh.frustumCulled = false
    mesh.castShadow = mesh.receiveShadow = false
    game.scene.add(mesh)
  }
  const at = new THREE.Vector3(),
    way = new THREE.Vector3()
  let clock = 0,
    slot = 0
  return {
    clear() {
      trail.fill(0)
      for (let i = 3; i < slots * 4; i += 4) trail[i] = origin[i] = -99
      thrown.fill(0)
    },
    /** `splash` adds water that is thrown whatever the board does. */
    step(dt, ride, splash = 0) {
      // No sun reaches the water inside the tube.
      values.daylight.value += ((ride.covered ? 0.12 : 1) - values.daylight.value) * Math.min(1, dt * 5)
      clock += dt
      if (clock < each) return
      clock = Math.min(clock - each, each)
      slot = (slot + 1) % slots
      values.newest.value = slot
      const i = slot * 4,
        now = shared.time.value,
        riding = ride.mode === 'ride',
        force = Math.abs(ride.lift)
      trail[i] = ride.tail[0]
      trail[i + 1] = ride.tail[1]
      trail[i + 2] = riding ? Math.min(1, 0.25 + force / 26) : 0
      trail[i + 3] = now
      // Water leaves the rail that bites, away from the turn.
      const out = ride.lift > 0 ? -1 : 1
      at.copy(ride.position).addScaledVector(ride.ahead, -0.55).addScaledVector(ride.left, out * 0.17)
      const hard = Math.min(1, Math.max(0, (force - 7) / 20))
      way.copy(ride.velocity).multiplyScalar(0.42 + 0.2 * hard)
      way.addScaledVector(ride.left, out * (0.7 + hard * 4.8)).addScaledVector(ride.normal, 0.6 + hard * 1.5)
      way.y += 0.3 + hard * 1.5
      origin[i] = at.x
      origin[i + 1] = at.y + 0.03
      origin[i + 2] = at.z
      origin[i + 3] = now
      thrown[i] = way.x
      thrown[i + 1] = way.y
      thrown[i + 2] = way.z
      thrown[i + 3] = riding ? Math.min(1, 0.1 + hard * 1.1 + splash) : splash
    },
  }
}
