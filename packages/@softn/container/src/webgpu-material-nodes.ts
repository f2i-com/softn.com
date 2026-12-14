export const globals=`
var<private> snEye:vec3f;
var<private> snScreen:vec2f;
var<private> snProjection:vec3f;
var<private> snBase:vec3f;
var<private> snN:vec3f;
var<private> snRough:f32;
var<private> snMetal:f32;
var<private> snUV:vec2f;

// Separate reflected light from emission, so Three's native PBR pass
// handles lights, shadows, probes and fog on the shaded branch.
fn snLight(base:vec3f,n:vec3f,viewDir:vec3f,roughness:f32,metallic:f32)->vec3f {
  snBase=base;snN=n;snRough=roughness;snMetal=metallic;
  return vec3f(0.);
}
fn snMod(x:f32,y:f32)->f32 {return x-y*floor(x/y);}
fn snHashCell(point:vec3f)->f32 {
  var p=fract(point*.1031);
  p+=vec3f(dot(p,p.yzx+vec3f(33.33)));
  return fract((p.x+p.y)*p.z);
}
fn snNoise(p:vec3f)->f32 {
  let a=floor(p);let f=smoothstep(vec3f(0.),vec3f(1.),fract(p));let b=a+vec3f(1.);
  return mix(mix(mix(snHashCell(a),snHashCell(vec3f(b.x,a.yz)),f.x),
                 mix(snHashCell(vec3f(a.x,b.y,a.z)),snHashCell(vec3f(b.xy,a.z)),f.x),f.y),
             mix(mix(snHashCell(vec3f(a.xy,b.z)),snHashCell(vec3f(b.x,a.y,b.z)),f.x),
                 mix(snHashCell(vec3f(a.x,b.yz)),snHashCell(b),f.x),f.y),f.z);
}
`;

export const mapping=`
fn snNormal(tex:vec3f,strength:f32)->vec3f {
  let n=snN;
  let dx=dpdx(-snEye);let dy=dpdy(-snEye);
  let du=dpdx(snUV);let dv=dpdy(snUV);
  let x=cross(dy,n);let y=cross(n,dx);
  let t=x*du.x+y*dv.x;let b=x*du.y+y*dv.y;
  let scale=inverseSqrt(max(max(dot(t,t),dot(b,b)),1.e-12));
  let mapped=mat3x3f(t*scale,b*scale,n)*(tex*2.-vec3f(1.));
  return normalize(mix(n,mapped,max(strength,0.)));
}
fn snHSV(color:vec3f,hue:f32,saturation:f32,value:f32)->vec3f {
  let hi=max(color.r,max(color.g,color.b));let lo=min(color.r,min(color.g,color.b));let delta=hi-lo;
  if(delta<=1.e-8){return color*value;}
  let h=select(select(4.+(color.r-color.g)/delta,2.+(color.b-color.r)/delta,hi==color.g),(color.g-color.b)/delta,hi==color.r);
  let rgb=abs(fract(vec3f(h/6.+hue-.5)+vec3f(0.,2./3.,1./3.))*6.-vec3f(3.));
  return value*mix(vec3f(hi),hi*clamp(rgb-vec3f(1.),vec3f(0.),vec3f(1.)),clamp(saturation*delta/max(hi,1e-8),0.,1.));
}
`;

export const cells=`
fn snCells(p:vec3f,randomness:f32,second:bool)->f32 {
  let cell=floor(p);var d1=1.e8;var d2=1.e8;
  for(var i=0;i<27;i++){
    let index=cell+vec3f(f32(i%3),f32((i/3)%3),f32(i/9))-vec3f(1.);
    let seed=vec3f(snHashCell(index),snHashCell(index+vec3f(19.3)),snHashCell(index+vec3f(51.7)));
    let site=index+seed*randomness;
    let d=dot(site-p,site-p);
    if(d<d1){d2=d1;d1=d;}else if(d<d2){d2=d;}
  }
  return sqrt(select(d1,d2,second));
}
fn snBump(n:vec3f,h:f32,strength:f32)->vec3f {
  let dx=dpdx(-snEye);let dy=dpdy(-snEye);
  let x=cross(dy,n);let y=cross(n,dx);let det=dot(dx,x);
  let gradient=sign(det)*(x*dpdx(h)+y*dpdy(h));
  return normalize(max(1.e-12,abs(det))*n-gradient*strength);
}
`;

export const beams=`
fn snBeams(p:vec3f,clock:f32)->vec4f {
  let u=p.x*40.+p.y*6.+clock*.12;
  let depth=smoothstep(-.3,.31,p.y);
  let beam=pow(max(0.,cos(u+.6*sin(u*1.3+clock*.28))),6.);
  var sea=mix(vec3f(.004,.024,.095),vec3f(.015,.49,.59),depth);
  sea+=vec3f(.04,.14,.145)*depth*(beam*.53+.35*cos(2.*u+p.y*6.));
  return vec4f(sea,1.);
}`;
export const facets=`
fn snFacet(p:vec3f,clock:f32,isNormal:f32)->vec3f {
  let m=mat3x3f(vec3f(.7071,.5774,.4082),vec3f(-.7071,.5774,.4082),vec3f(0.,-.5774,.8165));
  var v=m*p;
  if(isNormal>.5){return normalize(v);}
  v.y*=1.62;
  return v*(1.+.022*sin(clock*2.));
}`;

export const crystal=`
fn snCrystal(coords:vec2f,clock:f32,tint:vec3f,flashes:vec2f,camera:vec3f,world:mat4x4f)->mat4x4f {
  let uv=vec2f(coords.x,1.-coords.y);
  let edge=max(abs(uv.x-.5),abs(uv.y-.5));
  let streak=.5+.5*sin((uv.x-uv.y)*6.+clock*1.6);
  let body=mix(vec3f(.115,.06,.8),tint,.16+streak*.84);
  let phase=clock+.06*distance(camera,world[3].xyz);
  var pulses=0.;
  for(var i=1;i<=3;i++){
    let layer=f32(i);
    let angle=dot(uv,trunc(flashes))*layer+phase;
    pulses+=pow(.5+.5*cos(angle*3.),18.)/layer;
  }
  let emission=body*.38+smoothstep(.472,.49,edge)*vec3f(.52,.94,1.)+pulses*vec3f(.2,.36,.51);
  return mat4x4f(vec4f(body,1.),vec4f(emission,.15),vec4f(0.,0.,1.,.24),vec4f(0.));
}`;
