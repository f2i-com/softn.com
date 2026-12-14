import * as THREE from 'three';
import type { Vec3 } from './project';

// Each vertex defines a world-space particle in a repeating volume. Wrap
// against the actual draw camera so orbit, play and split views stay coherent.
// A soft edge hides wrapping. Perspective rain streaks point along velocity.
const vertexShader=`
uniform float clock, amount;
uniform highp uint weatherSeed;
uniform vec3 wind, translation;
varying vec2 tangent;
varying float fade;
uint hashWeather(uint x){
  x ^= x>>16u;
  x *= 0x7feb352du;
  x ^= x>>15u;
  x *= 0x846ca68bu;
  return x^(x>>16u);
}
float randomWeather(uint x){
  return float(hashWeather(x)>>8u)*(1./16777216.);
}
void main(){
  uint index=hashWeather(uint(gl_VertexID)+weatherSeed);
  float strength=smoothstep(0.,.09,1.09*amount-randomWeather(index+3u));
  if(strength<=0.) {
    gl_Position=vec4(2.,2.,2.,1.);
    gl_PointSize=1.;
    return;
  }
  vec3 randoms=vec3(randomWeather(index),randomWeather(index+1u),randomWeather(index+2u));
  vec3 extent=vec3(54.,36.,54.);
  vec3 flow=translation;
  vec3 velocity=wind;
  #if SNOW==1
    float speed=1.26+.82*randoms.x;
    float size=.053;
    flow.xz+=.49*vec2(sin(clock*1.17+randoms.x*61.),cos(clock*.85+randoms.y*52.));
  #else
    float speed=13.+5.*randoms.y;
    float size=.215;
  #endif
  velocity.y-=speed;
  flow.y-=clock*speed;
  vec3 delta=(fract(randoms+(flow-cameraPosition)/extent+.5)-.5)*extent;
  vec4 eye=vec4(mat3(viewMatrix)*delta,1.);
  gl_Position=projectionMatrix*eye;
  float width=size*420.*projectionMatrix[1][1]*(.68+.58*randoms.z)/max(.01,gl_Position.w);
  gl_PointSize=clamp(width,1.,64.);
  vec3 edge=abs(delta)/extent;
  float inside=1.-smoothstep(.34,.5,max(max(edge.x,edge.z),edge.y));
  fade=strength*inside*smoothstep(.87,3.3,length(delta))*min(1.,width);
  if(fade<=.0001)gl_Position=vec4(2.,2.,2.,1.);
  vec4 clip=projectionMatrix*vec4(mat3(viewMatrix)*velocity,0.);
  vec2 dir=clip.xy*gl_Position.w-gl_Position.xy*clip.w;
  dir*=vec2(projectionMatrix[1][1],-projectionMatrix[0][0]);
  tangent=dot(dir,dir)>.0000001?normalize(dir):vec2(0.,1.);
}`;
const fragmentShader=`
varying vec2 tangent;
varying float fade;
void main(){
  vec2 p=gl_PointCoord*2.-1.;
  float r=dot(p,p);
  if(r>=1.) discard;
  #if SNOW==1
    gl_FragColor=vec4(vec3(.86,.95,1.),fade*.81*(1.-smoothstep(.08,1.,r)));
  #else
    float across=dot(p,vec2(-tangent.y,tangent.x));
    float width=max(.063,.64*fwidth(across));
    float tail=smoothstep(-1.,.57,dot(p,tangent))*(1.-smoothstep(.72,1.,r));
    gl_FragColor=vec4(vec3(.52,.74,1.),.48*fade*tail*exp(-across*across/(width*width)));
  #endif
  #include <colorspace_fragment>
}`;

const volume=[54,36,54] as const;
function makeCloud(scene:THREE.Scene,snow:boolean) {
  const geometry=new THREE.BufferGeometry();
  geometry.setDrawRange(0,snow?12288:24576);
  const material=new THREE.ShaderMaterial({
    uniforms:{clock:{value:0},amount:{value:0},weatherSeed:{value:0},
      wind:{value:new THREE.Vector3()},translation:{value:new THREE.Vector3()}},
    vertexShader,fragmentShader,defines:{SNOW:snow?1:0},
    transparent:true,depthWrite:false,
  });
  const points=new THREE.Points(geometry,material);
  points.name=snow?'Weather · Snow':'Weather · Rain';
  points.frustumCulled=false;
  points.raycast=()=>{};
  scene.add(points);
  return points;
}

/** Two persistent draws at most. No per-drop JS objects or position buffers. */
export class WeatherClouds {
  private clouds:Array<ReturnType<typeof makeCloud> | undefined>=[];
  count=0;
  constructor(private scene:THREE.Scene) {}

  update(seconds:number,rain:number,snow:number,wind:Vec3,drift:Vec3,base:Vec3,gustTravel:number,seed:number) {
    this.count=0;
    for(let i=0;i<2;i++){
      const density=i?snow:rain;
      if(density<=0){
        const cloud=this.clouds[i];
        if(cloud)cloud.visible=false;
        continue;
      }
      const cloud=this.clouds[i] ??= makeCloud(this.scene,i===1);
      cloud.visible=true;
      this.count+=cloud.geometry.drawRange.count;
      const u=cloud.material.uniforms;
      u.amount.value=density;
      u.clock.value=seconds;
      u.weatherSeed.value=seed+(i?183131:0);
      u.wind.value.fromArray(wind);
      for(let j=0;j<3;j++)u.translation.value.setComponent(j,(drift[j]+base[j]*gustTravel)%volume[j]);
    }
  }
  dispose() {
    for(const cloud of this.clouds)if(cloud){
      cloud.removeFromParent();
      cloud.geometry.dispose();
      cloud.material.dispose();
    }
    this.clouds=[];
    this.count=0;
  }
}
