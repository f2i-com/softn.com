import {makeNode,type GameEnvironment,type GameProject} from '@softn/game'
import {Paint,type Vec3} from './paint.ts'
import {noise} from './scenic.ts'

const {sin,cos,exp,abs,pow,PI}=Math, tau=2*PI
const limit=(v:number)=>Math.min(1,Math.max(0,v))
const blend=(a:number,b:number,t:number)=>a+(b-a)*t
const smooth=(x:number)=>x*x*(3-2*x)
const mix=(a:Vec3,b:Vec3,t:number):Vec3=>[blend(a[0],b[0],t),blend(a[1],b[1],t),blend(a[2],b[2],t)]
const hex=(rgb:Vec3)=>'#'+rgb.map(v=>Math.round(v).toString(16).padStart(2,'0')).join('')

// Smooth periodic value noise. Sampling the direction vector in 3D avoids
// an equirectangular seam and streaks at the poles of the panorama.
function skyNoise(){
  const rnd=noise(275)
  const grid=Float32Array.from({length:32768},rnd)
  const at=(x:number,y:number,z:number)=>grid[(x&31)+32*(y&31)+1024*(z&31)]
  return (x:number,y:number,z:number)=>{
    const i=Math.floor(x),j=Math.floor(y),k=Math.floor(z)
    const u=smooth(x-i),v=smooth(y-j),w=smooth(z-k)
    const layer=(p:number)=>blend(blend(at(i,j,p),at(i+1,j,p),u),blend(at(i,j+1,p),at(i+1,j+1,p),u),v)
    return blend(layer(k),layer(k+1),w)
  }
}

// Build the studio's native panoramic sky in linear radiance. Scattered
// sunlight warms thin strands while denser banks keep a cool underside.
// This sampler runs at authoring time only, including all six octaves.
export function paintedSky(bell:boolean):GameEnvironment{
  const values=Buffer.alloc(512*256*4),sample=skyNoise()
  function cloud(x:number,y:number,z:number){
    let scale=.54,sum=0
    for(let n=0;n<6;n++){
      sum+=scale*sample(x,y,z)
      scale*=.48
      const a=x
      x=1.71*x+z*1.1+7.1;z=1.71*z-1.1*a;y=y*2.09+8
    }
    return sum
  }
  const pole:Vec3=bell?[.058,.118,.32]:[.017,.145,.46]
  const rim:Vec3=bell?[.38,.49,.75]:[.29,.74,1.13]
  const dir=bell?1:-1
  for(let j=0;j<256;j++)for(let i=0;i<512;i++){
    const theta=((i+.5)/512-.5)*tau,phi=(.5-(j+.5)/256)*PI
    const x=cos(theta)*cos(phi),y=sin(phi),z=sin(theta)*cos(phi)
    const dot=limit(-.46*x+.244*y+.8537*z*dir)
    const glow=pow(dot,5)
    const u=x*3.6+2*z,v=y*19+sin(theta*2)*.5,w=z*3.3
    const n=cloud(u,v,w),wave=cloud(u+1.7,n*1.8+v*.46,w)
    const cloudiness=limit((n*.52+wave*.48-.51)*10)
    const wisps=limit((cloud(u*1.6,v*2+wave*4.2,w)-.49)*5)
    const height=smooth(limit((y+.045)*2.9))
    let color=mix(rim,pole,pow(limit(y*1.76),.68))
    const blue:Vec3=bell?[.11,.27,.55]:[.05,.46,1.03]
    color=mix(color,blue,exp(-((y-.23)**2)/.026)*.5)
    if(y<0)color=mix(rim,[.4,.63,.93],limit(-y*3))
    const fringe=exp(-((y-.06)**2)/.009)
    const lit=limit(wave+.4*n-.22+glow*.55)
    const veil=mix([.54,.78,1.12],[1.88,1.59,1.25],lit)
    color=mix(color,veil,(cloudiness*.64+wisps*.17)*(.88-.39*height)*limit(1-abs(y)*.72))
    const halo=glow*.062+pow(dot,35)*.42+pow(dot,235)*1.7+pow(dot,1070)*26
    color[0]+=halo*1.35+fringe*(.014+glow*.135)
    color[1]+=halo*.8+fringe*.05
    color[2]+=halo*.33
    const exponent=Math.ceil(Math.log2(Math.max(...color)+.0001))
    const factor=2**(8-exponent),start=(j*512+i)*4
    for(let c=0;c<3;c++)values[start+c]=Math.min(255,Math.round(color[c]*factor))
    values[start+3]=128+exponent
  }
  return {preset:'custom',intensity:bell?.37:.74,rotation:0,background:true,rgbe:values.toString('base64')}
}

// Paint cloud lobes with a sunlit edge and a blue foundation. Their smooth
// normals keep the cloud sea distinct from the faceted stone cliffs.
function lobe(p:Paint,center:Vec3,size:Vec3,phase:number){
  const sides=10,rings=6
  const latitudes=Array.from({length:rings+1},(_,j)=>{
    const a=j*PI/rings
    return Array.from({length:sides},(_,i)=>{
      const b=i*tau/sides,dx=cos(b)*sin(a),dz=sin(b)*sin(a),dy=cos(a)
      const wrinkle=1+(.073*sin(3*b+phase+a*3)+.058*cos(2*b-phase))*sin(a)
      const at:Vec3=[center[0]+size[0]*dx*wrinkle,center[1]+size[1]*dy*wrinkle,center[2]+size[2]*dz*wrinkle]
      const light=smooth(limit(.5+.52*dy-.14*dx-.09*dz))
      const tint=hex(mix([76,117,185],[246,235+5*sin(phase),224+13*sin(phase)],light))
      return {at,tint}
    })
  })
  for(let j=0;j<rings;j++)for(let i=0;i<sides;i++){
    const k=(i+1)%sides,a=latitudes[j],b=latitudes[j+1]
    const f=!j?[a[i],b[k],b[i]]:j===rings-1?[a[i],a[k],b[i]]:[a[i],a[k],b[k],b[i]]
    p.face(f.map(v=>v.at),f.map(v=>v.tint),'smooth')
  }
}

function bank(seed:number,high=false){
  const p=new Paint(),rnd=noise(seed)
  for(let i=0;i<(high?1:14);i++){
    const x=high?0:rnd()*234-117,y=high?0:rnd()*10,z=high?0:rnd()*194-97,r=high?13:11+rnd()*13
    lobe(p,[x,y,z],[1.9*r,.49*r,1.23*r],rnd()*7)
    for(let j=-2;j<=2;j++){
      const s=r*(.5+rnd()*.47),h=(1-.21*abs(j))*(.58+rnd()*.66)
      lobe(p,[x+j*r*.7,y+h*s*.45,z+(rnd()-.5)*r],[s*1.14,h*s,s],rnd()*7)
    }
  }
  return p
}

function shade(r:number){
  const p=new Paint()
  const pt=(n:number,s:number):Vec3=>[cos(n*PI/10)*s*r,0,-sin(n*PI/10)*s*r]
  for(let i=0;i<20;i++){
    // The native player also accepts these layers when vertex alpha is
    // unavailable. A thin centre shadow falls away to a barely tinted edge.
    p.tri([0,0,0],pt(i,.56),pt(i+1,.56),'#31234435')
    p.quad(pt(i,.56),pt(i,1.06),pt(i+1,1.06),pt(i+1,.56),'#2d244417')
  }
  return p
}

export function skylight(scene:GameProject,bell:boolean){
  scene.environment=paintedSky(bell)
  scene.fill=bell?.38:.48
  scene.sun=.54
  scene.lens={filmic:true,saturation:1.045,contrast:1.045,exposure:-.15,vignette:.29,antialias:true,supersample:true,occlusionRadius:.72}
  scene.bloom=.15
  scene.occlusion=.58
  scene.weather=bell?{preset:'Mist',skyColor:'#5679a4',fogDensity:.0125,fogColor:'#769aba',sunColor:'#fcd7b1',elevation:29,azimuth:-122}:
    {preset:'Clear',skyColor:'#77bee2',fogDensity:.0025,fogColor:'#84bada',sunColor:'#ffe2c6',elevation:35,azimuth:-121}
  scene.lights![0].intensity=bell?.78:.5
  scene.lights!.push({type:'directional',id:'sunbeam',name:'West light',position:[-27,40,-22],target:[0,2,0],
    shadow:true,color:bell?'#abc7ed':'#ffe0af',intensity:bell?.95:2.35})
  // Twin ribbons of propeller wash. Their origins are in ship space and
  // their tapered edges remain translucent under both rendering backends.
  const wake=new Paint()
  for(const side of [-1,1])for(let k=0;k<3;k++){
    const point=(i:number,r:number):Vec3=>{
      const t=i/20,angle=k*tau/3+side*t*4.4
      return [side*2.161+(.42+t*.34+r)*cos(angle),1.62+(.42+t*.34+r)*sin(angle),2.8+t*6.7]
    }
    for(let i=0;i<20;i++){
      const a=.058*(1-i/20),b=.058*(1-(i+1)/20)
      wake.quad(point(i,-a),point(i,a),point(i+1,b),point(i+1,-b),'#adfff98b')
    }
  }
  scene.nodes.push(wake.node('wake',[0,0,0],{name:'Propeller wash',resident:true,hidden:true}))
  const mist=bank(65).model(),veil=bank(81,true).model()
  const rnd=noise(74),dir=bell?1:-1
  for(let i=0;i<3;i++)scene.nodes.push(makeNode('gltf','cloudbank_'+i,{name:'Cloud bank '+i,model:mist,
    position:[0,-41,dir*i*172],rotation:[0,i*180,0],scale:[1.14,.86,1.22],resident:true}))
  for(const n of scene.nodes){
    if(n.id.startsWith('shade_'))n.model=shade(n.id==='shade_sinder'?.345:n.id==='shade_airship'?2:.48).model()
  }
  for(let i=0;i<15;i++){
    const side=i%2?1:-1,x=side*(72+rnd()*56),z=dir*(i*28-48)
    const size=.57+rnd()*.85
    scene.nodes.push(makeNode('gltf','wisp_'+i,{name:'Sunlit clouds '+i,model:veil,
      position:[x,-21+rnd()*29,z],rotation:[0,rnd()*53-20,0],scale:[size,size,size*.85],resident:true}))
  }
}
