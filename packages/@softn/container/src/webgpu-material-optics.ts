// Dielectric slab with Fresnel reflection and a finite optical path.
// Screen UV and Y offset have WebGPU's top-left origin.
export const optics=`
fn snGloss(color:vec3f,normal:vec3f,roughness:f32)->vec3f {
  let r=reflect(-normalize(snEye),normalize(normal));
  let rough=clamp(roughness,0.,1.);
  let horizon=smoothstep(-.1-rough,.1+rough,r.y);
  let light=normalize(vec3f(-.4,.8,.55));
  let shine=pow(max(dot(r,light),0.),mix(160.,2.,sqrt(rough)));
  let sky=mix(vec3f(.22,.21,.27),vec3f(.78,.89,1.),horizon);
  return color*(sky+vec3f(shine*(1.7-rough)));
}
fn snIncident()->vec3f {
  return select(-normalize(snEye),vec3f(0.,0.,-1.),snProjection.z>.5);
}
fn snReflectance(normal:vec3f,indexRatio:f32,strength:f32)->f32 {
  let ior=max(indexRatio,.001);
  if(abs(ior-1.)<1e-6){return 0.;}
  let ci=clamp(abs(dot(normalize(normal),snIncident())),0.,1.);
  let sin2=(1.-ci*ci)/(ior*ior);
  if(sin2>=1.){return 1.;}
  let ct=sqrt(1.-sin2);
  let s=(ci-ior*ct)/max(ci+ior*ct,1e-6);
  let p=(ior*ci-ct)/max(ior*ci+ct,1e-6);
  return .5*(s*s+p*p)*clamp(strength,0.,1.);
}
fn snGlass(scene:texture_2d<f32>,sampleScene:sampler,tint:vec3f,normal:vec3f,ior:f32,thickness:f32,roughness:f32,reflectance:f32)->vec4f {
  let incident=snIncident();
  var n=normalize(normal);
  if(dot(incident,n)>0.){n=-n;}
  let ray=refract(incident,n,1./max(ior,.001));
  let rough=clamp(roughness,0.,1.);
  let reflection=snGloss(vec3f(1.),n,rough);
  if(dot(ray,ray)<1.e-8){return vec4f(reflection,1.);}
  let pathLength=max(thickness,0.)/max(.001,-dot(ray,n));
  let transmission=exp(log(clamp(tint,vec3f(1.e-6),vec3f(1.)))*pathLength);
  let exitPoint=-snEye+ray*pathLength;
  let orthographic=snProjection.z>.5;
  let startDepth=select(max(snEye.z,1.e-5),1.,orthographic);
  let exitDepth=select(max(-exitPoint.z,1.e-5),1.,orthographic);
  let offset=snProjection.xy*(exitPoint.xy/exitDepth+snEye.xy/startDepth);
  let room=select(snScreen,vec2f(1.)-snScreen,offset>=vec2f(0.));
  let limit=room/max(abs(offset),vec2f(1e-6));
  let uv=snScreen+offset*min(1.,.98*min(limit.x,limit.y));
  let res=vec2f(textureDimensions(scene));
  let radius=.35*rough*rough*pathLength*abs(snProjection.y)*res.y/exitDepth;
  let lod=log2(max(1.,radius));
  var backdrop=textureSampleLevel(scene,sampleScene,uv,lod).rgb;
  if(radius>1. && textureNumLevels(scene)==1u) {
    let d=vec2f(radius*.55)/res;
    backdrop=.25*backdrop+.1875*(
      textureSampleLevel(scene,sampleScene,uv+vec2f(d.x,0.),0.).rgb+
      textureSampleLevel(scene,sampleScene,uv-vec2f(d.x,0.),0.).rgb+
      textureSampleLevel(scene,sampleScene,uv+vec2f(0.,d.y),0.).rgb+
      textureSampleLevel(scene,sampleScene,uv-vec2f(0.,d.y),0.).rgb);
  }
  return vec4f(mix(backdrop*transmission,reflection,reflectance),1.);
}
`;

export const inlay=`
fn snRotate(p:vec3f,axis:vec3f,angle:f32)->vec3f {
  if(length(axis)<1e-8){return p;}
  let n=normalize(axis);
  return p*cos(angle)+cross(n,p)*sin(angle)+n*dot(n,p)*(1.-cos(angle));
}
fn snBrick(coord:vec2f,dimensions:vec2f,first:vec3f,second:vec3f,mortar:vec3f,width:f32,
  feather:f32,bias:f32,offset:vec2f,squash:vec2f)->vec4f {
  var size=max(abs(dimensions),vec2f(.0001));var p=coord;
  let row=floor(p.y/size.y);
  if(squash.y>=1. && row%max(floor(squash.y),1.)==0.){size.x*=max(.0001,squash.x);}
  if(offset.y>=1. && row%max(floor(offset.y),1.)==0.){p.x+=offset.x*size.x;}
  let cell=floor(p/size);
  let edge=size*(vec2f(.5)-abs(fract(p/size)-vec2f(.5)));
  let d=min(edge.x,edge.y);
  let aa=max(.00001,.5*fwidth(d));
  let grout=select(1.-smoothstep(width*(1.-clamp(feather,0.,1.))-aa,width+aa,d),0.,width<=0.);
  let tile=mix(first,second,clamp(bias+snHashCell(vec3f(cell,0.)),0.,1.));
  return vec4f(mix(tile,mortar,grout),grout);
}
fn snToon(color:vec3f,n:vec3f,size:f32,feather:f32,glossy:bool)->vec3f {
  let dir=select(normalize(n),reflect(-normalize(snEye),normalize(n)),glossy);
  let angle=acos(clamp(dot(normalize(vec3f(-.4,.8,.55)),dir),-1.,1.))*.63661977;
  let edge=max(fwidth(angle),clamp(feather,.0001,1.));
  return color*mix(1.,select(.27,.035,glossy),smoothstep(size,size+edge,angle));
}
fn snVelvet(color:vec3f,n:vec3f,roughness:f32)->vec3f {
  let grazing=1.-clamp(abs(dot(normalize(n),normalize(snEye))),0.,1.);
  let rim=pow(grazing,mix(6.,.6,clamp(roughness,0.,1.)));
  let light=.3+.7*max(dot(n,normalize(vec3f(-.4,.8,.55))),0.);
  return color*light+mix(color,vec3f(1.),.23)*rim;
}
`;
