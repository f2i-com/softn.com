import * as THREE from 'three'
import { waveCode } from './ocean.js'
import { footColumn, rootColumn, tipColumn } from './profile.js'

// Every drop follows from its number and the time. The graphics card finds where
// it left the wave, how the air has slowed it and how it falls.
const vertex = (code) => `
${waveCode}
uniform vec3 wind;
uniform float amount;
attribute vec4 seed;
varying vec2 vCorner;
varying vec4 vTone;
varying float vLook;
varying float vDeep;

float hash(float n) {return fract(sin(n)*43758.5453);}
vec4 dice(float n) {return vec4(hash(n),hash(n+17.3),hash(n+41.7),hash(n+83.1));}
/** Where a point of the wave was \`ago\` seconds before now. The wave has moved on since. */
vec3 waveThen(float x,float s,float phase,float ago) {
  vec2 q=waveSlice(s,phase)*waveTall(x);
  return vec3(x,q.y,front-pace*ago+q.x+waveBend(x));
}
/** Way and speed of a drop that the air slows down by \`drag\` a second. */
vec3 flight(vec3 v,vec3 air,float drag,float fall,float t) {
  float k=(1.-exp(-drag*t))/drag;
  return air*t+(v-air)*k+vec3(0.,-fall*(t-k)/drag,0.);
}
void main() {
  float life=1., age=0., size=.1, solid=1., stretch=0.;
  vec3 place=vec3(0.,-50.,0.), going=vec3(0.,1.,0.);
  vLook=0.;
  float bright=1.;
  ${code}
  vec4 centre=viewMatrix*vec4(place,1.);
  // A drop is never smaller than what the screen can show; it is fainter instead.
  if(vLook==0.) {float least=max(size,-centre.z*.0011);solid*=size/least;size=least;}
  vec2 corner=position.xy*2.;
  float spin=6.283*seed.w+age*(seed.z-.5)*1.5;
  vec2 spun=mat2(cos(spin),sin(spin),-sin(spin),cos(spin))*corner;
  if(stretch>0.) {
    vec3 move=mat3(viewMatrix)*going;
    float along=length(move.xy);
    vec2 way=along>.01 ? move.xy/along : vec2(0.,1.);
    float longer=1.+min(2.2,along*stretch*.3/size);
    spun=way*corner.y*longer+vec2(way.y,-way.x)*corner.x;
  }
  centre.xy+=spun*size;
  vCorner=corner;
  vDeep=-centre.z;
  vec4 nearer=projectionMatrix*(centre+vec4(0.,0.,vLook>0. ? size*1.6+.15 : 0.,0.));
  // Fade before the camera goes through it.
  vTone=vec4(vec3(bright),solid*amount*smoothstep(.35,1.6,-centre.z));
  gl_Position=projectionMatrix*centre;
  // A puff is round: where it meets the water there is no straight cut.
  if(nearer.w>.1)gl_Position.z=nearer.z/nearer.w*gl_Position.w;
  if(vTone.a<.004)gl_Position=vec4(0.,0.,-9.,1.);
}`

export const sprayFragment = `
uniform sampler2D imageMap2;
uniform vec3 sunlight, skylight, sunward, haze;
uniform float mist;
varying vec2 vCorner;
varying vec4 vTone;
varying float vLook;
varying float vDeep;
void main() {
  float r=dot(vCorner,vCorner);
  if(r>1.)discard;
  vec2 inside=vCorner*.12+vec2(vLook*3.7,vLook*1.9);
  float cloud=texture2D(imageMap2,inside).b*.6+texture2D(imageMap2,inside*2.7+.4).b*.4;
  // From close by a puff is a crowd of drops.
  cloud+=(texture2D(imageMap2,inside*3.1).a-.72)*smoothstep(22.,5.,vDeep);
  float soft=(1.-r)*(1.-r);
  // 0 is one drop, 1 is a puff of many.
  float puff=step(1.,vLook);
  float a=mix(smoothstep(1.,.35,r),sqrt(soft)*smoothstep(.72,1.25,cloud+soft*.75),puff);
  vec3 eye=normalize(vec3(0.,0.,1.));
  vec3 toward=normalize((viewMatrix*vec4(sunward,0.)).xyz);
  // Spray is brightest when the sun stands behind it.
  float through=pow(clamp(dot(vec3(0.,0.,-1.),toward)*.5+.5,0.,1.),4.);
  vec3 n=normalize(vec3(vCorner,sqrt(max(0.,1.-r))));
  float side=clamp(dot(n,toward)*.5+.5,0.,1.);
  vec3 colour=skylight*(.62+.38*n.y)+sunlight*(.10+.22*side+.62*through)*vTone.r;
  float far=1.-exp(-mist*mist*vDeep*vDeep);
  gl_FragColor=vec4(mix(colour,haze,far),a*vTone.a);
  #include <colorspace_fragment>
}`

const kinds = {
  // Blown off the crest, back over the wave, by the wind from the land.
  drift: [2600, `
    vec4 d=dice(seed.x*91.7);
    life=1.1+1.3*d.x;
    float cycle=time/life+seed.y, turn=floor(cycle);
    age=(cycle-turn)*life;
    vec4 e=dice(turn*3.17+seed.x*57.1);
    float phase=mix(-.45,1.5,pow(e.x,.8));
    float x=peel-pace*0.*age-phase*run-sweep*age;
    phase=wavePhase(x)-sweep*age/run*0.;
    float s=mix(${tipColumn - 0.1},${tipColumn},e.y);
    vec3 from=waveThen(x,s,clamp((peel-sweep*age-x)/run,-1.,2.),age);
    going=vec3(sweep*.12*(e.w-.3),1.1+2.4*e.z,pace*.72+1.2*(e.w-.5));
    place=from+flight(going,wind,1.7,3.2,age);
    place.y+=.05;
    float k=age/life;
    vLook=1.+e.w;
    size=mix(.10,.85,sqrt(k))*(.55+.9*e.z);
    solid=.30*smoothstep(0.,.06,k)*(1.-k)*(1.-k)*(.4+.6*smoothstep(-.45,.3,phase));
  `],
  // Drops and threads that leave the falling edge.
  fringe: [2600, `
    vec4 d=dice(seed.x*37.9);
    life=.35+.55*d.x;
    float cycle=time/life+seed.y, turn=floor(cycle);
    age=(cycle-turn)*life;
    vec4 e=dice(turn*5.31+seed.x*23.9);
    float then=mix(.12,1.08,e.x);
    float x=peel-sweep*age-then*run;
    vec3 from=waveThen(x,${tipColumn}+.012*(e.y-.5),then,age);
    going=vec3(1.4*(e.y-.5),.9*e.z-1.9*then,pace+1.5+2.2*(e.w-.4));
    place=from+flight(going,vec3(0.,0.,wind.z*.2),.5,9.8,age);
    going+=vec3(0.,-9.8*age,-pace);
    float k=age/life;
    vLook=e.z>.62 ? 1.2+e.w : 0.;
    size=vLook>0. ? (.10+.20*e.w)*(.6+k) : .004+.010*e.w*e.w;
    stretch=vLook>0. ? 0. : .012;
    solid=(vLook>0. ? .17 : .9)*(1.-k*k)*smoothstep(0.,.1,k);
  `],
  // The explosion where the lip lands.
  burst: [3600, `
    vec4 d=dice(seed.x*71.3);
    life=.7+.9*d.x;
    float cycle=time/life+seed.y, turn=floor(cycle);
    age=(cycle-turn)*life;
    vec4 e=dice(turn*7.77+seed.x*11.3);
    float then=1.02+1.7*e.x*e.x;
    float x=peel-sweep*age-then*run;
    vec3 from=waveThen(x,${tipColumn},then,age);
    from.y=max(.05,from.y*.3);
    float out_=e.y*6.283, wide=sqrt(e.z);
    // It is thrown up in gusts, not evenly.
    float gust=.45+.75*hash(floor(x*.55)+floor(time*.9+x*.07)*7.);
    going=vec3(cos(out_)*wide*2.3,(2.4+4.6*e.w)*gust*sqrt(high/3.4),pace*.95+1.6+sin(out_)*wide*2.4);
    bool cloudy=e.w<.62;
    float drag=cloudy ? 1.5 : .55;
    place=from+flight(going,cloudy ? vec3(0.,0.,wind.z*.4+pace*.25) : vec3(0.),drag,cloudy ? 6.2 : 9.8,age);
    going=going*exp(-drag*age)-vec3(0.,9.8*age,pace);
    float k=age/life;
    vLook=cloudy ? 1.+e.x : 0.;
    size=cloudy ? mix(.22,1.05,sqrt(k))*(.6+.7*e.x) : .006+.013*e.x;
    stretch=cloudy ? 0. : .013;
    solid=(cloudy ? .5 : .95)*smoothstep(0.,.05,k)*(1.-k)*(cloudy ? 1.-k : 1.);
  `],
  // Mist that hangs over the white water.
  veil: [1500, `
    vec4 d=dice(seed.x*13.7);
    life=1.8+2.2*d.x;
    float cycle=time/life+seed.y, turn=floor(cycle);
    age=(cycle-turn)*life;
    vec4 e=dice(turn*2.13+seed.x*67.1);
    float then=1.9+9.*e.x*e.x;
    float x=peel-sweep*age-then*run;
    vec3 from=waveThen(x,mix(.2,${rootColumn},e.y),min(9.,then),age);
    going=vec3(1.5*(e.y-.5),1.2+2.6*e.z,pace*.8);
    place=from+flight(going,vec3(0.,.1,wind.z*.5),1.2,1.9,age);
    float k=age/life;
    vLook=1.+e.w;
    size=mix(.5,1.9,sqrt(k))*(.6+.7*e.z);
    solid=.26*smoothstep(0.,.12,k)*(1.-k)*(1.-k*.5);
  `],
  // The tube breathes out through its mouth.
  breath: [700, `
    vec4 d=dice(seed.x*19.1);
    life=.7+.6*d.x;
    float cycle=time/life+seed.y, turn=floor(cycle);
    age=(cycle-turn)*life;
    vec4 e=dice(turn*9.3+seed.x*31.7);
    float then=1.5+.9*e.x;
    float x0=peel-sweep*age-then*run;
    vec3 from=mix(waveThen(x0,${footColumn - 0.12},then,age),waveThen(x0,${tipColumn + 0.03},then,age),.2+.6*e.y);
    float x=x0;
    place=from+vec3((sweep+9.*breathing)*(1.-exp(-1.1*age))/1.1+0.,.4*(e.z-.5)*age,pace*age+(e.w-.3)*1.3*age);
    float k=age/life;
    vLook=1.+e.w;
    size=mix(.2,.95,k)*(.6+.6*e.z);
    solid=.30*breathing*smoothstep(0.,.15,k)*(1.-k);
  `],
}

/** One cloud of quads for each kind. `shared` holds the values of the ocean's shader. */
export function makeSpray(game, shared, quality = 1) {
  const added = {
    wind: { value: new THREE.Vector3(0.3, 0.25, -5.5) },
    sweep: { value: 7.5 },
    breathing: { value: 0 },
    sunlight: { value: new THREE.Color() },
    skylight: { value: new THREE.Color() },
    sunward: { value: new THREE.Vector3(0, 1, 0) },
    haze: { value: new THREE.Color() },
    mist: { value: 0 },
  }
  const quad = new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0])
  const uniforms = { ...added }
  for (const name of ['time', 'peel', 'run', 'front', 'high', 'pace', 'chop', 'steep', 'focus', 'imageMap', 'imageMap2']) uniforms[name] = shared[name]
  const clouds = {}
  for (const [name, [count, code]] of Object.entries(kinds)) {
    const n = Math.round(count * quality),
      geometry = new THREE.InstancedBufferGeometry(),
      seeds = new Float32Array(n * 4)
    for (let i = 0; i < seeds.length; i += 4) {
      seeds[i] = (i / 4 + 1) / n
      seeds[i + 1] = game.random()
      seeds[i + 2] = game.random()
      seeds[i + 3] = game.random()
    }
    geometry.setAttribute('position', new THREE.BufferAttribute(quad, 3))
    geometry.setIndex([0, 1, 2, 0, 2, 3])
    geometry.setAttribute('seed', new THREE.InstancedBufferAttribute(seeds, 4))
    geometry.instanceCount = n
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5)
    const material = new THREE.ShaderMaterial({
      vertexShader: vertex(code).replace('uniform float amount;', 'uniform float amount, sweep, breathing;'),
      fragmentShader: sprayFragment,
      uniforms: { ...uniforms, amount: { value: 1 } },
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    })
    const mesh = new THREE.Mesh(geometry, material)
    mesh.frustumCulled = false
    mesh.castShadow = mesh.receiveShadow = false
    mesh.renderOrder = 5
    mesh.userData.count = n
    game.scene.add(mesh)
    clouds[name] = mesh
  }
  return { clouds, values: added }
}
