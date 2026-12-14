import * as THREE from 'three';
import type { LandscapeBiome } from './terrain-field';
import type { Vec3 } from './project';

type Point=[number,number,number];

/** A single static clump or crown mesh is shared across every resident
 * tile. Faceted surfaces carry their own color gradients and root shade. */
class Plant {
  private readonly positions:number[]=[];
  private readonly colors:number[]=[];
  private readonly color=new THREE.Color();

  triangle(a:Point,b:Point,c:Point,tint:string,low=1,high=1) {
    this.positions.push(...a,...b,...c);
    const {r,g,b:blue}=this.color.set(tint);
    this.colors.push(r*low,g*low,blue*low,r*low,g*low,blue*low,r*high,g*high,blue*high);
  }

  crown(x:number,z:number,sides:number,phase:number,rings:number[][],tint:string) {
    let previous:Point[]=[];
    for(let layer=0;layer<rings.length;layer++) {
      const [y,r,light]=rings[layer];
      const next:Point[]=[];
      for(let i=0;i<sides;i++) {
        const a=phase+Math.PI*2*i/sides;
        const size=i%2 ? r*.9 : r;
        next.push([x+Math.sin(a)*size,y,z+Math.cos(a)*size]);
      }
      if(layer) {
        const [,radius,shade]=rings[layer-1];
        for(let i=0;i<sides;i++) {
          const j=(i+1)%sides;
          if(radius) this.triangle(previous[i],previous[j],next[i],tint,shade,light);
          if(r) this.triangle(next[j],next[i],previous[j],tint,light,shade);
        }
      }
      previous=next;
    }
  }

  geometry() {
    const geo=new THREE.BufferGeometry();
    geo.setAttribute('position',new THREE.Float32BufferAttribute(this.positions,3));
    geo.setAttribute('color',new THREE.Float32BufferAttribute(this.colors,3));
    geo.computeVertexNormals();
    geo.computeBoundingSphere();
    // Account for the maximum vertex displacement during frustum culling.
    geo.boundingSphere!.radius+=.7;
    return geo;
  }
}

export function grassGeometry(biome:LandscapeBiome) {
  const plant=new Plant();
  const shade=biome==='alpine' ? '#80a98b' : biome==='meadow' ? '#a0ce58' : '#e6b554';
  for(let i=0;i<5;i++) {
    const s=Math.sin(i*2.4), c=Math.cos(i*2.4);
    const h=.33+.13*Math.cos(i*1.4);
    const point=(r:number,w:number,y:number):Point=>[s*r+c*w,y,c*r-s*w];
    const a=point(.1,-.045,-.04), b=point(.1,.045,-.04);
    const m=point(.135,-.035,.59*h), n=point(.135,.035,.59*h);
    plant.triangle(a,b,m,shade,.27,.86);
    plant.triangle(n,m,b,shade,.86,.27);
    plant.triangle(m,n,point(.23,0,h),shade,.86,1.38);
  }
  // A few seed heads per patch. The shader hides their petals on most
  // clumps using a stable hash of the instance pivot.
  plant.triangle([-.016,.1,0],[.016,.1,0],[.07,.51,0],shade,.45,1);
  for(let i=0;i<4;i++) {
    const a=i*Math.PI*.5;
    plant.triangle([.065,.46,0],[.065+.092*Math.cos(a),.51,.092*Math.sin(a)],
      [.065-.092*Math.sin(a),.51,.092*Math.cos(a)],'#fff4ad',2,2);
  }
  return plant.geometry();
}

export function treeGeometry(biome:LandscapeBiome) {
  const plant=new Plant();
  plant.crown(0,0,6,0,[[-.36,.22,.45],[.48,.13,.92],[2,.08,1.05]],'#775039');
  if(biome==='alpine') {
    for(let i=0;i<3;i++) {
      const y=.61+.74*i, r=1.02-.17*i;
      plant.crown(0,0,8,i*.53,[[y-.12,0,.5],[y,r,.65],[y+.36,r*.84,1],[y+1.69,0,1.3]],
        ['#194f52','#24675d','#3b836d'][i]);
    }
    plant.crown(0,0,8,1.06,[[3.05,.407,.9],[3.83,0,1.15]],'#e4f3ec');
  } else {
    const autumn=biome==='autumn';
    const crown=(x:number,z:number,y:number,r:number,tint:string)=>{
      plant.crown(x,z,7,y,[[y-r*.67,0,.35],[y-r*.37,r*.86,.59],[y+r*.27,r,1],
        [y+r*.85,r*.65,1.2],[y+r*1.06,0,1.45]],tint);
    };
    crown(-.54,.05,1.68,.78,autumn ? '#da5533' : '#419658');
    crown(.56,.14,1.95,.83,autumn ? '#ff9632' : '#70ad4e');
    crown(.02,-.13,2.43,1.04,autumn ? '#ffb539' : '#91c646');
  }
  return plant.geometry();
}

const vertexShader=`
  uniform float clockTime;
  uniform vec2 breeze;
  uniform vec3 sunlight, daylight, ambientTint;
  varying vec3 pigment;
  varying float distanceFromEye;
  void main(){
    mat4 frame=modelMatrix*instanceMatrix;
    vec2 pivot=frame[3].xz;
    float variation=fract(52.982*fract(dot(pivot,vec2(.06711,.00584))));
    vec3 local=position;
    vec3 tint=color;
    if(color.r>1.7) {
      if(variation<.76) local=vec3(0.);
      tint=variation>.9 ? vec3(1.,.31,.21) : vec3(1.,.87,.39);
    }
    vec4 world=frame*vec4(local,1.);
    float wave=sin(dot(pivot,vec2(.34,.21))-clockTime*2.15)+
      .34*sin(dot(pivot,vec2(-.93,.71))+clockTime*3.9);
    float height=max(0.,local.y);
    float bend=height*min(height*1.6,.75);
    world.xz+=breeze*(.48+.48*wave)*bend;
    vec3 n=normalize(mat3(frame)*normal);
    float diffuse=.24+.76*max(0.,dot(n,sunlight));
    vec3 hue=mix(vec3(.78,.88,1.),vec3(1.25,1.02,.72),variation);
    pigment=tint*hue*(ambientTint+daylight*diffuse);
    vec4 eye=viewMatrix*world;
    distanceFromEye=max(0.,-eye.z);
    gl_Position=projectionMatrix*eye;
  }
`;

const fragmentShader=`
  uniform vec3 mist;
  uniform float density;
  varying vec3 pigment;
  varying float distanceFromEye;
  void main(){
    float fogAmount=1.-exp(-density*density*distanceFromEye*distanceFromEye);
    gl_FragColor=vec4(mix(pigment,mist,fogAmount),1.);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export function foliageMaterial() {
  return new THREE.ShaderMaterial({
    vertexShader,fragmentShader,side:THREE.DoubleSide,vertexColors:true,
    uniforms:{
      clockTime:{value:0},breeze:{value:new THREE.Vector2()},sunlight:{value:new THREE.Vector3()},
      daylight:{value:new THREE.Color()},ambientTint:{value:new THREE.Color()},
      density:{value:0},mist:{value:new THREE.Color()},
    },
  });
}

/** Animate every instance using one shared set of uniforms. */
export function lightFoliage(material:THREE.ShaderMaterial,scene:THREE.Scene,time:number,response:number,wind?:Vec3) {
  const u=material.uniforms;
  const speed=Math.hypot(wind?.[0] ?? 0,wind?.[2] ?? 0);
  const breeze=u.breeze.value as THREE.Vector2;
  if(wind && speed>.01) breeze.set(wind[0],wind[2]).normalize();
  else breeze.set(.9,.43);
  breeze.multiplyScalar(Math.min(.15,response*(.045+.009*speed)));
  u.clockTime.value=response ? time : 0;
  const fog=scene.fog;
  u.density.value=fog instanceof THREE.FogExp2 ? fog.density : 0;
  if(fog) u.mist.value.copy(fog.color);
  u.sunlight.value.set(0,1,0);
  u.daylight.value.setRGB(0,0,0);
  u.ambientTint.value.setRGB(.12,.13,.15);
  let sun=false;
  for(const o of scene.children) {
    if(!o.visible) continue;
    if(o instanceof THREE.HemisphereLight) {
      u.ambientTint.value.copy(o.color).multiplyScalar(o.intensity*.36);
    } else if(o instanceof THREE.DirectionalLight && !sun) {
      sun=true;
      u.sunlight.value.copy(o.position).sub(o.target.position).normalize();
      u.daylight.value.copy(o.color).multiplyScalar(o.intensity*.34);
    }
  }
}
