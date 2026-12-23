import type { CinemaPass } from './cinema-dialect';

/** Where each value sits in the uniform block. See CinemaFrame, which fills it. */
export const rows={
  size:0,       // width, height, one pixel in uv
  state:1,      // temporal, noise step, performance quality, parallel camera
  focus:2,      // distance, half-width of the sharp zone, largest blur in pixels
  sheen:3,      // reflections, reach, floor height, floor only
  haze:4,       // density, height, falloff, reach
  tint:5,       // colour of the mist, number of lamps in it
  contact:6,    // ambient occlusion, its reach, contact shadows, their reach
  sun:7,        // direction to the sun in view space, how much the mist catches of it
  sunlight:8,   // colour, one if a shadow map is there to read
  grade:9,      // exposure, saturation, contrast, warmth
  finish:10,    // tone curve, vignette, grain, fringe
  detail:11,    // sharpening, bloom, automatic exposure, edge filter
  motion:12,    // shutter, longest blur in uv, seconds since the last picture, start afresh
  jitter:13,    // offset of this picture in uv, seconds, bias of the shadow map
  depth:14,     // the terms of the inverse projection that give depth
  spare:15,
  toView:16,toClip:20,toWorld:24,before:28,toShadow:32,
  emitter:36,radiance:39,cone:42,
} as const;
const row=(name:keyof typeof rows)=>`frame[${rows[name]}]`;
const matrix=(name:'toView'|'toClip'|'toWorld'|'before'|'toShadow')=>
  `fn ${name}()->mat4x4f {return mat4x4f(${[0,1,2,3].map(i=>`frame[${rows[name]+i}]`).join(',')});}\n`;

const library=`
fn brightness(c:vec3f)->f32 {return dot(c,vec3f(.2126,.7152,.0722));}
// Neighbouring pixels get far-apart values. Each picture of a sequence gets a
// new pattern, so the temporal filter averages it away.
fn scatterAt(pixel:vec2f,k:f32)->f32 {
  let p:vec2f=pixel+5.588238*(${row('state')}.y+k*17.);
  return fract(52.9829189*fract(dot(p,vec2f(.06711056,.00583715))));
}
`;

const space=`
${matrix('toView')}${matrix('toClip')}${matrix('toWorld')}
fn toUV(q:vec4f)->vec2f {
  let p:vec2f=q.xy/max(.00001,q.w);
  return .5+.5*vec2f(p.x,p.y*upward);
}
fn positionAt(uv:vec2f,d:f32)->vec3f {
  let q:vec4f=toView()*vec4f(uv.x*2.-1.,(uv.y*2.-1.)*upward,clipDepth(d),1.);
  return q.xyz/q.w;
}
fn viewZ(p:vec2i)->f32 {
  let d:f32=clipDepth(depthPixel(p));
  let k:vec4f=${row('depth')};
  return (k.x*d+k.y)/max(.0000001,k.z*d+k.w);
}
fn viewAt(p:vec2i)->vec3f {
  return positionAt((vec2f(p)+.5)*${row('size')}.zw,depthPixel(p));
}
fn inside(uv:vec2f)->bool {
  return uv.x>0. && uv.y>0. && uv.x<1. && uv.y<1.;
}
`;

const motion=`
${matrix('before')}
// Movement since the last picture in uv. Things that move by themselves were
// drawn with their own. Everything else moves with the camera.
fn motionAt(p:vec2i)->vec2f {
  let own:vec4f=surfacePixel(p);
  if(own.w!=0.){return own.xy;}
  let q:vec4f=before()*vec4f(viewAt(p),1.);
  return (vec2f(p)+.5)*${row('size')}.zw-${row('jitter')}.xy-toUV(q);
}
`;

const light=`
${matrix('toShadow')}
fn unpackNormal(v:f32)->vec3f {
  let a:f32=floor(v/4096.);
  let e:vec2f=vec2f(a,v-a*4096.)/2047.-1.;
  let z:f32=1.-abs(e.x)-abs(e.y);
  let k:f32=max(0.,-z);
  return normalize(vec3f(e.x-k*sign(e.x),e.y-k*sign(e.y),z));
}
fn surfaceNormal(p:vec2i,v:vec3f)->vec3f {
  let l:vec3f=v-viewAt(p-vec2i(1,0));
  let r:vec3f=viewAt(p+vec2i(1,0))-v;
  let b:vec3f=v-viewAt(p-vec2i(0,1));
  let t:vec3f=viewAt(p+vec2i(0,1))-v;
  let n:vec3f=cross(select(r,l,abs(l.z)<abs(r.z)),select(t,b,abs(b.z)<abs(t.z)))*upward;
  return n/max(.000000001,length(n));
}
// One where the sun reaches a point, and where the shadow map ends.
fn sunlit(p:vec3f)->f32 {
  if(${row('sunlight')}.w<.5){return 1.;}
  let q:vec4f=toShadow()*vec4f(p,1.);
  if(!inside(q.xy) || q.z>=1.){return 1.;}
  return select(0.,1.,q.z-${row('jitter')}.w<=shadowPixel(vec2i(q.xy*shadowSize())));
}
fn visibility(uv:vec2f,p:vec3f,n:vec3f,turn:f32)->f32 {
  let reach:f32=${row('contact')}.y;
  let clip:mat4x4f=toClip();
  let radius:f32=.5*reach*${row('size')}.y*clip[1][1]/max(.001,clip[3][3]+p.z*clip[2][3]);
  let fade:f32=smoothstep(3.,6.,radius);
  if(fade<=0.){return 1.;}
  let wide:f32=clamp(radius,3.,${row('size')}.y*.16);
  var dir:vec2f=vec2f(cos(turn*6.2831853),sin(turn*6.2831853));
  var sum:f32=0.;
  let samples:i32=select(14,8,${row('state')}.z>0.);
  for(var i:i32=0;i<samples;i++){
    dir=vec2f(-.737369*dir.x-.67549*dir.y,.67549*dir.x-.737369*dir.y);
    let t:f32=(f32(i)+fract(turn*7.13+.5))/f32(samples);
    let tap:vec2f=uv+dir*${row('size')}.zw*(1.+wide*t*t);
    if(!inside(tap)){continue;}
    let v:vec3f=viewAt(vec2i(tap*${row('size')}.xy))-p;
    let gap:f32=max(.0001,length(v));
    sum+=max(0.,dot(n,v)/gap-.06)*(1.-smoothstep(.08,1.,gap/reach));
  }
  return mix(1.,clamp(1.-sum*${row('contact')}.x*3.4/f32(samples),.2,1.),fade);
}
// March a short way towards the sun. The shadow map is too coarse to hold a
// pebble to the ground. The depth of the picture is not.
fn contactShadow(p:vec3f,n:vec3f,jitter:f32)->f32 {
  let sun:vec3f=${row('sun')}.xyz;
  let facing:f32=dot(n,sun);
  if(facing<=.02){return 0.;}
  let reach:f32=min(${row('contact')}.w,-p.z*.25);
  let start:vec3f=p+n*max(.003,-p.z*.0015);
  let steps:i32=select(16,8,${row('state')}.z>0.);
  let thick:f32=reach*.4+.02;
  for(var i:i32=0;i<steps;i++){
    let t:f32=(f32(i)+jitter)/f32(steps);
    let q:vec3f=start+sun*(reach*t);
    if(q.z>=-.01){break;}
    let tap:vec2f=toUV(toClip()*vec4f(q,1.));
    if(!inside(tap)){break;}
    let gap:f32=viewZ(vec2i(tap*${row('size')}.xy))-q.z;
    if(gap>max(.002,-p.z*.0012) && gap<thick){
      return (1.-t*t)*smoothstep(.02,.2,facing);
    }
  }
  return 0.;
}
// A mirror ray for smooth surfaces. Rough ones lean it by the shape of their
// highlight (GGX), a different way each picture.
fn reflection(uv:vec2f,pixel:vec2f,p:vec3f,n:vec3f,rough:f32,metal:bool,own:vec3f)->vec3f {
  let sheen:vec4f=${row('sheen')};
  let keep:f32=1.-smoothstep(.4,.7,rough);
  if(keep<=0.){return own;}
  let incident:vec3f=select(normalize(p),vec3f(0.,0.,-1.),${row('state')}.w>0.);
  let a:f32=rough*rough;
  let u:f32=.75*scatterAt(pixel,1.)*${row('state')}.x;
  let turn:f32=6.2831853*scatterAt(pixel,2.);
  let c:f32=sqrt((1.-u)/(1.+(a*a-1.)*u));
  let s:f32=sqrt(max(0.,1.-c*c));
  let side:vec3f=normalize(cross(n,select(vec3f(1.,0.,0.),vec3f(0.,1.,0.),abs(n.x)>.7)));
  let facet:vec3f=normalize(n*c+(side*cos(turn)+cross(n,side)*sin(turn))*s);
  var ray:vec3f=reflect(incident,facet);
  if(dot(n,ray)<.02){ray=reflect(incident,n);}
  if(dot(n,ray)<.02){return own;}
  let start:vec3f=p+n*max(.01,-p.z*.0015);
  let steps:i32=select(36,16,${row('state')}.z>0.);
  let first:f32=mix(1.,.35+.65*scatterAt(pixel,3.),${row('state')}.x);
  var last:f32=0.;
  for(var i:i32=0;i<steps;i++){
    let t:f32=(f32(i)+first)/f32(steps);
    let travel:f32=sheen.y*t*(.15+.85*t);
    let q:vec3f=start+ray*travel;
    if(q.z>=-.01){break;}
    let seen:vec2f=toUV(toClip()*vec4f(q,1.));
    if(!inside(seen)){break;}
    if(viewZ(vec2i(seen*${row('size')}.xy))>=q.z){
      var lo:f32=last;
      var hi:f32=travel;
      for(var j:i32=0;j<5;j++){
        let mid:f32=(lo+hi)*.5;
        let m:vec3f=start+ray*mid;
        if(viewZ(vec2i(toUV(toClip()*vec4f(m,1.))*${row('size')}.xy))>=m.z){hi=mid;}else{lo=mid;}
      }
      let hit:vec3f=start+ray*hi;
      let tap:vec2f=toUV(toClip()*vec4f(hit,1.));
      if(viewZ(vec2i(tap*${row('size')}.xy))-hit.z>max(.08,-hit.z*.02)){break;}
      let spread:vec2f=${row('size')}.zw*(.5+rough*rough*40.*hi/max(.5,-p.z));
      let far:vec3f=.25*(sourceAt(tap+spread).rgb+sourceAt(tap-spread).rgb+
        sourceAt(tap+vec2f(spread.x,-spread.y)).rgb+sourceAt(tap+vec2f(-spread.x,spread.y)).rgb);
      let bright:vec3f=min(whole(far),vec3f(12.));
      let edge:vec2f=smoothstep(vec2f(0.),vec2f(.08),.5-abs(tap-.5));
      let rim:f32=pow(clamp(1.+dot(facet,incident),0.,1.),5.);
      let weight:f32=sheen.x*keep*edge.x*edge.y*(1.-smoothstep(.7,1.,t));
      // The surface already shows the sky here. The scene stands in front of it.
      if(metal){
        let paint:vec3f=own/max(.05,max(own.r,max(own.g,own.b)));
        return mix(own,bright*mix(paint,vec3f(1.),rim),weight*.92);
      }
      return mix(own,bright,weight*(.04+.96*rim)*mix(1.,.6,rough));
    }
    last=travel;
  }
  return own;
}
// Mist lit by the sky, the sun and up to three lamps. Steps grow with distance.
fn atmosphere(uv:vec2f,surface:vec3f,jitter:f32,own:vec3f)->vec3f {
  let haze:vec4f=${row('haze')};
  let sun:vec4f=${row('sun')};
  let from_:vec3f=positionAt(uv,0.);
  let span:vec3f=surface-from_;
  let full:f32=max(.00001,length(span));
  let reach:f32=min(haze.w,full);
  let start:vec3f=(toWorld()*vec4f(from_,1.)).xyz;
  let along:vec3f=(toWorld()*vec4f(span/full,0.)).xyz;
  // Fine drops throw most of the light onwards (Henyey-Greenstein).
  let c:f32=dot(span/full,sun.xyz);
  let phase:f32=.0796*(1.-.49)/pow(max(.02,1.49-1.4*c),1.5)+.05;
  let steps:i32=select(20,10,${row('state')}.z>0.);
  var clear:f32=1.;
  var glow:vec3f=vec3f(0.);
  var last:f32=0.;
  for(var i:i32=0;i<steps;i++){
    let k:f32=f32(i+1)/f32(steps);
    let next:f32=reach*k*(.25+.75*k);
    let q:vec3f=start+along*mix(last,next,jitter);
    let density:f32=haze.x*exp(-max(0.,q.y-haze.y)*haze.z);
    let taken:f32=1.-exp(-density*(next-last));
    var lamp:vec3f=${row('tint')}.rgb;
    if(sun.w>0. && taken>.00001){lamp+=${row('sunlight')}.rgb*(sun.w*phase*sunlit(q));}
    for(var j:i32=0;j<3;j++){
      if(f32(j)>=${row('tint')}.w){break;}
      let place:vec4f=frame[${rows.emitter}+j];
      let power:vec4f=frame[${rows.radiance}+j];
      let aim:vec4f=frame[${rows.cone}+j];
      let d:vec3f=q-place.xyz;
      let r:f32=length(d);
      var amount:f32=1.-smoothstep(.55,1.,r/max(.001,place.w));
      if(aim.w>=-1.){amount*=smoothstep(aim.w,max(aim.w+.0001,power.w),dot(d/max(.001,r),aim.xyz));}
      lamp+=power.rgb*(amount/(1.+r*r));
    }
    glow+=lamp*(taken*clear);
    clear*=1.-taken;
    last=next;
  }
  return glow+own*clear;
}
`;

/** Contact shading, contact shadows, reflections and mist over the drawn scene. */
export const litPass:CinemaPass={name:'lit',textures:[
  {name:'source'},{name:'depth',kind:'depth'},{name:'surface'},{name:'shadow',kind:'shadow'},
],code:space+light+`
fn shade(uv:vec2f,pixel:vec2f)->vec4f {
  let p:vec2i=vec2i(pixel);
  let base:vec4f=sourcePixel(p);
  // Half floats stop at 65504. One endless highlight would spread everywhere.
  var rgb:vec3f=whole(base.rgb);
  let d:f32=depthPixel(p);
  let v:vec3f=positionAt(uv,d);
  let jitter:f32=select(.5,scatterAt(pixel,0.),${row('state')}.x>0.);
  if(d<.999999){
    let own:vec4f=surfacePixel(p);
    let contact:vec4f=${row('contact')};
    if(contact.x>0. || contact.z>0. || ${row('sheen')}.x>0.){
      let flatNormal:vec3f=surfaceNormal(p,v);
      if(${row('sheen')}.x>0. && own.w!=0.){
        let sheen:vec4f=${row('sheen')};
        let level:vec4f=toWorld()*vec4f(v,1.);
        let up:vec4f=toWorld()*vec4f(flatNormal,0.);
        if(sheen.w<.5 || (abs(level.y-sheen.z)<=.055 && up.y>=.9)){
          rgb=reflection(uv,pixel,v,unpackNormal(own.z),abs(own.w)-.01,own.w<0.,rgb);
        }
      }
      if(contact.x>0.){rgb*=visibility(uv,v,flatNormal,jitter*${row('state')}.x);}
      if(contact.z>0.){
        let world:vec4f=toWorld()*vec4f(v+flatNormal*max(.02,-v.z*.004),1.);
        rgb*=1.-.7*contact.z*contactShadow(v,flatNormal,jitter)*sunlit(world.xyz);
      }
    }
  }
  if(${row('haze')}.x>0.){rgb=atmosphere(uv,v,jitter,rgb);}
  return vec4f(whole(rgb),base.a);
}`};

/** Average this picture with the ones before it, each followed to where it went. */
export const temporalPass:CinemaPass={name:'temporal',textures:[
  {name:'source'},{name:'depth',kind:'depth'},{name:'surface'},{name:'history'},
],code:space+motion+`
fn toYCC(c:vec3f)->vec3f {
  return vec3f(dot(c,vec3f(.25,.5,.25)),dot(c,vec3f(.5,0.,-.5)),dot(c,vec3f(-.25,.5,-.25)));
}
fn toRGB(c:vec3f)->vec3f {
  return vec3f(c.x+c.y-c.z,c.x+c.z,c.x-c.y-c.z);
}
// Compress highlights while averaging, or a single one flickers.
fn squeeze(c:vec3f)->vec3f {return c/(1.+brightness(c));}
fn restore(c:vec3f)->vec3f {return c/max(.002,1.-brightness(c));}
// Five bilinear taps of a Catmull-Rom filter. It keeps what a plain one blurs.
fn sharpHistory(uv:vec2f)->vec3f {
  let size:vec2f=${row('size')}.xy;
  let at:vec2f=uv*size;
  let middle:vec2f=floor(at-.5)+.5;
  let f:vec2f=at-middle;
  let a:vec2f=f*(-.5+f*(1.-.5*f));
  let b:vec2f=1.+f*f*(-2.5+1.5*f);
  let c:vec2f=f*(.5+f*(2.-1.5*f));
  let d:vec2f=f*f*(-.5+.5*f);
  let m:vec2f=b+c;
  let px:vec2f=${row('size')}.zw;
  let lo:vec2f=(middle-1.)*px;
  let hi:vec2f=(middle+2.)*px;
  let mid:vec2f=(middle+c/m)*px;
  let sum:vec3f=historyAt(vec2f(mid.x,lo.y)).rgb*(m.x*a.y)+historyAt(vec2f(lo.x,mid.y)).rgb*(a.x*m.y)+
    historyAt(mid).rgb*(m.x*m.y)+historyAt(vec2f(hi.x,mid.y)).rgb*(d.x*m.y)+historyAt(vec2f(mid.x,hi.y)).rgb*(m.x*d.y);
  let total:f32=m.x*a.y+a.x*m.y+m.x*m.y+d.x*m.y+m.x*d.y;
  return max(vec3f(0.),sum/total);
}
fn shade(uv:vec2f,pixel:vec2f)->vec4f {
  let p:vec2i=vec2i(pixel);
  let own:vec4f=sourcePixel(p);
  if(${row('motion')}.w>0.){return vec4f(whole(own.rgb),own.a);}
  var mean:vec3f=vec3f(0.);
  var square:vec3f=vec3f(0.);
  var nearest:f32=2.;
  var front:vec2i=p;
  for(var y:i32=-1;y<=1;y++){
    for(var x:i32=-1;x<=1;x++){
      let at:vec2i=p+vec2i(x,y);
      let c:vec3f=toYCC(squeeze(whole(sourcePixel(at).rgb)));
      mean+=c;
      square+=c*c;
      // Edges move with whatever stands in front.
      let d:f32=depthPixel(at);
      if(d<nearest){nearest=d;front=at;}
    }
  }
  mean/=9.;
  let spread:vec3f=sqrt(max(vec3f(0.),square/9.-mean*mean));
  let flow:vec2f=motionAt(front);
  let earlier:vec2f=uv-flow;
  // What a moving view has just revealed has no past, so its neighbours stand in for the frames to come.
  if(!inside(earlier)){return vec4f(restore(max(vec3f(0.),toRGB(mean))),own.a);}
  let past:vec3f=toYCC(squeeze(select(sharpHistory(earlier),historyAt(earlier).rgb,${row('state')}.z>0.)));
  // Pull the past towards what surrounds this pixel now, so nothing leaves a ghost.
  let speed:f32=length(flow*${row('size')}.xy);
  let wide:vec3f=spread*mix(1.5,.9,saturate(speed*.25))+.0005;
  let away:vec3f=abs(past-mean)/wide;
  let far:f32=max(away.x,max(away.y,away.z));
  let kept:vec3f=select(past,mean+(past-mean)/max(1.,far),far>1.);
  let now:vec3f=toYCC(squeeze(whole(own.rgb)));
  let fresh:f32=mix(.07,.18,saturate(speed*.08));
  return vec4f(whole(restore(max(vec3f(0.),toRGB(mix(kept,now,fresh))))),own.a);
}`};

/** The fastest movement in each tile of 16 pixels. */
export const tilePass:CinemaPass={name:'tiles',textures:[
  {name:'depth',kind:'depth'},{name:'surface'},
],code:space+motion+`
fn shade(uv:vec2f,pixel:vec2f)->vec4f {
  let corner:vec2i=vec2i(pixel)*16;
  var most:vec2f=vec2f(0.);
  for(var y:i32=0;y<4;y++){
    for(var x:i32=0;x<4;x++){
      let flow:vec2f=motionAt(min(corner+vec2i(x*4+2,y*4+2),vec2i(${row('size')}.xy)-1));
      if(dot(flow,flow)>dot(most,most)){most=flow;}
    }
  }
  return vec4f(most,0.,1.);
}`};

/** Smear moving things along their way and defocus what is out of range. */
export const cameraPass:CinemaPass={name:'camera',textures:[
  {name:'source'},{name:'depth',kind:'depth'},{name:'surface'},{name:'tiles'},
],code:space+motion+`
fn blurRadius(z:f32)->f32 {
  let focus:vec4f=${row('focus')};
  return focus.z*clamp(2.*max(0.,abs(z-focus.x)-focus.y)/max(.001,z),0.,1.);
}
fn defocus(uv:vec2f,p:vec2i,base:vec3f,turn:f32)->vec3f {
  let z:f32=-viewZ(p);
  let radius:f32=blurRadius(z);
  if(radius<.6){return base;}
  var sum:vec3f=base;
  var weight:f32=1.;
  var dir:vec2f=vec2f(cos(turn),sin(turn));
  let samples:i32=select(28,12,${row('state')}.z>0.);
  for(var i:i32=0;i<samples;i++){
    dir=vec2f(-.737369*dir.x-.67549*dir.y,.67549*dir.x-.737369*dir.y);
    let r:f32=radius*sqrt((f32(i)+.5)/f32(samples));
    let tap:vec2f=uv+dir*(r*${row('size')}.zw);
    let there:f32=-viewZ(vec2i(tap*${row('size')}.xy));
    let accept:f32=select(1.,smoothstep(r-.65,r+.35,blurRadius(there)),there<z);
    sum+=whole(sourceAt(tap).rgb)*accept;
    weight+=accept;
  }
  return sum/weight;
}
fn shade(uv:vec2f,pixel:vec2f)->vec4f {
  let p:vec2i=vec2i(pixel);
  let base:vec4f=sourcePixel(p);
  var rgb:vec3f=whole(base.rgb);
  // Blend the edges of the tiles by looking up a slightly different one.
  let dither:f32=fract(52.9829189*fract(dot(pixel,vec2f(.06711056,.00583715))));
  if(${row('focus')}.z>0.){rgb=defocus(uv,p,rgb,dither*6.2831853);}
  if(${row('motion')}.x<=0.){return vec4f(rgb,base.a);}
  let tile:vec2i=vec2i((pixel+(dither-.5)*8.)/16.);
  var most:vec2f=vec2f(0.);
  for(var y:i32=-1;y<=1;y++){
    for(var x:i32=-1;x<=1;x++){
      let flow:vec2f=tilesPixel(tile+vec2i(x,y)).xy;
      if(dot(flow,flow)>dot(most,most)){most=flow;}
    }
  }
  most*=${row('motion')}.x;
  let long_:f32=length(most);
  if(long_*${row('size')}.y<.75){return vec4f(rgb,base.a);}
  most*=min(1.,${row('motion')}.y/long_);
  let z:f32=-viewZ(p);
  let own:f32=min(length(motionAt(p))*${row('motion')}.x,${row('motion')}.y);
  let samples:i32=select(14,8,${row('state')}.z>0.);
  let reach:f32=length(most);
  var sum:vec3f=rgb;
  var weight:f32=1.;
  for(var i:i32=0;i<samples;i++){
    let t:f32=(f32(i)+dither)/f32(samples)-.5;
    let tap:vec2f=uv+most*t;
    if(!inside(tap)){continue;}
    let at:vec2i=vec2i(tap*${row('size')}.xy);
    let there:f32=-viewZ(at);
    let off:f32=abs(t)*reach;
    // Something in front smears over this pixel only as far as it moved itself.
    let theirs:f32=min(length(motionAt(at))*${row('motion')}.x,${row('motion')}.y);
    let front:f32=saturate(1.-(there-z)/max(.05,.05*z));
    let back:f32=saturate(1.-(z-there)/max(.05,.05*z));
    let accept:f32=front*saturate((theirs*.5-off)/max(.0001,reach*.1)+1.)*step(off,theirs*.5+.0005)+
      back*step(off,own*.5+.0005);
    sum+=whole(sourceAt(tap).rgb)*accept;
    weight+=accept;
  }
  return vec4f(sum/weight,base.a);
}`};

const blurTaps=(read:string)=>`
fn shade(uv:vec2f,pixel:vec2f)->vec4f {
  let d:vec2f=.8/sourceSize();
  return vec4f(.25*(${read}(uv+d)+${read}(uv-d)+${read}(uv+vec2f(d.x,-d.y))+${read}(uv+vec2f(-d.x,d.y))),1.);
}`;
/** The highlights at half size. */
export const extractPass:CinemaPass={name:'extract',textures:[{name:'source'}],code:`
fn highlight(uv:vec2f)->vec3f {
  let c:vec3f=min(whole(sourceAt(uv).rgb),vec3f(12.));
  let p:f32=max(c.r,max(c.g,c.b));
  return c*(smoothstep(.65,1.45,p)*(1.-.5/max(.5,p)));
}`+blurTaps('highlight')};
export const reducePass:CinemaPass={name:'reduce',textures:[{name:'source'}],code:`
fn plain(uv:vec2f)->vec3f {return sourceAt(uv).rgb;}`+blurTaps('plain')};

/** One pixel that follows the brightness of the picture, as an eye does. */
export const exposurePass:CinemaPass={name:'exposure',textures:[{name:'source'},{name:'history'}],code:`
fn shade(uv:vec2f,pixel:vec2f)->vec4f {
  var sum:f32=0.;
  var weight:f32=0.;
  for(var y:i32=0;y<12;y++){
    for(var x:i32=0;x<16;x++){
      let at:vec2f=(vec2f(vec2i(x,y))+.5)/vec2f(16.,12.);
      let k:f32=1.-.6*length(at-.5);
      sum+=k*log2(clamp(brightness(whole(sourceAt(at).rgb)),.002,50.));
      weight+=k;
    }
  }
  let goal:f32=pow(clamp(.2/exp2(sum/weight),.2,5.),${row('detail')}.z);
  let settle:f32=select(1.-exp(-${row('motion')}.z*2.2),1.,${row('motion')}.w>0.);
  return vec4f(mix(whole(historyPixel(vec2i(0)).rgb).r,goal,settle),0.,0.,1.);
}`};

/** Tone curves, in the order of toneCurves in cinema.ts. */
const curves=`
fn filmic(c:vec3f)->vec3f {
  let x:vec3f=min(c,vec3f(100.));
  return clamp((x*(2.51*x+.03))/(x*(2.43*x+.59)+.14),vec3f(0.),vec3f(1.));
}
// Stephen Hill's fit of the ACES reference and output transforms.
fn aces(c:vec3f)->vec3f {
  let x:vec3f=mat3x3f(vec3f(.59719,.076,.0284),vec3f(.35458,.90834,.13383),vec3f(.04823,.01566,.83777))*(c/.6);
  let y:vec3f=(x*(x+.0245786)-.000090537)/(x*(.983729*x+.432951)+.238081);
  return clamp(mat3x3f(vec3f(1.60475,-.10208,-.00327),vec3f(-.53108,1.10813,-.07276),vec3f(-.07367,-.00605,1.07602))*y,vec3f(0.),vec3f(1.));
}
// AgX by Troy Sobotka, with Benjamin Wrensch's polynomial. Bright colours fade
// towards white as film does and keep their hue.
fn agx(c:vec3f)->vec3f {
  let wide:mat3x3f=mat3x3f(vec3f(.6274,.0691,.0164),vec3f(.3293,.9195,.088),vec3f(.0433,.0113,.8956));
  let narrow:mat3x3f=mat3x3f(vec3f(1.6605,-.1246,-.0182),vec3f(-.5876,1.1329,-.1006),vec3f(-.0728,-.0083,1.1187));
  let inset:mat3x3f=mat3x3f(vec3f(.856627153315983,.137318972929847,.11189821299995),
    vec3f(.0951212405381588,.761241990602591,.0767994186031903),vec3f(.0482516061458583,.101439036467562,.811302368396859));
  let outset:mat3x3f=mat3x3f(vec3f(1.1271005818144368,-.1413297634984383,-.14132976349843826),
    vec3f(-.11060664309660323,1.157823702216272,-.11060664309660294),vec3f(-.016493938717834573,-.016493938717834257,1.2519364065950405));
  let k:vec3f=clamp((log2(max(inset*(wide*c),vec3f(.0000000001)))+12.47393)/16.5,vec3f(0.),vec3f(1.));
  let s:vec3f=k*k;
  let q:vec3f=s*s;
  let v:vec3f=15.5*q*s-40.14*q*k+31.96*q-6.868*s*k+.4298*s+.1191*k-.00232;
  return clamp(narrow*pow(max(vec3f(0.),outset*v),vec3f(2.2)),vec3f(0.),vec3f(1.));
}
// The Khronos neutral curve leaves base colours as they were painted.
fn neutral(c:vec3f)->vec3f {
  let low:f32=min(c.r,min(c.g,c.b));
  let k:vec3f=c-select(.04,low-6.25*low*low,low<.08);
  let peak:f32=max(k.r,max(k.g,k.b));
  if(peak<.76){return max(vec3f(0.),k);}
  let top:f32=1.-.0576/(peak+.24-.76);
  return clamp(mix(k*(top/peak),vec3f(top),1.-1./(.15*(peak-top)+1.)),vec3f(0.),vec3f(1.));
}
`;

/** Bloom, exposure, tone curve and the marks a real lens and film leave. */
export const finishPass:CinemaPass={name:'finish',textures:[
  {name:'source'},{name:'nearGlow'},{name:'midGlow'},{name:'farGlow'},{name:'halo'},{name:'exposure'},
],code:curves+`
fn curve(c:vec3f)->vec3f {
  let kind:f32=${row('finish')}.x;
  if(kind<.5){return c;}
  if(kind<1.5){return filmic(c);}
  if(kind<2.5){return aces(c);}
  if(kind<3.5){return agx(c);}
  return neutral(c);
}
// Follow an edge and blend along it. Only for pictures without the temporal filter.
fn softEdge(uv:vec2f,base:vec3f)->vec3f {
  let px:vec2f=1./sourceSize();
  let nw:f32=brightness(sourceAt(uv+px*vec2f(-1.,upward)).rgb);
  let ne:f32=brightness(sourceAt(uv+px*vec2f(1.,upward)).rgb);
  let sw:f32=brightness(sourceAt(uv+px*vec2f(-1.,-upward)).rgb);
  let se:f32=brightness(sourceAt(uv+px*vec2f(1.,-upward)).rgb);
  let mine:f32=brightness(base);
  let low:f32=min(mine,min(min(nw,ne),min(sw,se)));
  let high:f32=max(mine,max(max(nw,ne),max(sw,se)));
  if(high-low<max(.018,.1*high)){return base;}
  let way:vec2f=vec2f(sw+se-nw-ne,(ne+se-nw-sw)*upward);
  let d:vec2f=px*clamp(way/(min(abs(way.x),abs(way.y))+max((nw+ne+sw+se)*.03125,.008)),vec2f(-6.),vec2f(6.));
  let a:vec3f=.5*(sourceAt(uv-d/6.).rgb+sourceAt(uv+d/6.).rgb);
  let b:vec3f=.5*a+.25*(sourceAt(uv-d*.5).rgb+sourceAt(uv+d*.5).rgb);
  let light:f32=brightness(b);
  return select(b,a,light<low || light>high);
}
fn glowAt(uv:vec2f)->vec3f {
  let a:vec2f=.6/nearGlowSize();
  let b:vec2f=.6/midGlowSize();
  let c:vec2f=.6/farGlowSize();
  let d:vec2f=.6/haloSize();
  let e:vec2f=vec2f(1.,-1.);
  return .04*(nearGlowAt(uv+a)+nearGlowAt(uv-a)+nearGlowAt(uv+a*e)+nearGlowAt(uv-a*e)).rgb+
    .0725*(midGlowAt(uv+b)+midGlowAt(uv-b)+midGlowAt(uv+b*e)+midGlowAt(uv-b*e)).rgb+
    .0775*(farGlowAt(uv+c)+farGlowAt(uv-c)+farGlowAt(uv+c*e)+farGlowAt(uv-c*e)).rgb+
    .06*(haloAt(uv+d)+haloAt(uv-d)+haloAt(uv+d*e)+haloAt(uv-d*e)).rgb;
}
fn shade(uv:vec2f,pixel:vec2f)->vec4f {
  let grade:vec4f=${row('grade')};
  let finish:vec4f=${row('finish')};
  let detail:vec4f=${row('detail')};
  let base:vec4f=sourceAt(uv);
  var rgb:vec3f=whole(base.rgb);
  if(detail.w>0.){rgb=softEdge(uv,rgb);}
  let out_:vec2f=uv-.5;
  if(finish.w>0.){
    // A simple lens bends red and blue apart towards the corners.
    let shift:vec2f=out_*(dot(out_,out_)*finish.w*.02);
    rgb=vec3f(sourceAt(uv-shift).r,rgb.g,sourceAt(uv+shift).b);
  }
  if(detail.x>0.){
    let px:vec2f=1./sourceSize();
    let a:vec3f=whole(sourceAt(uv+vec2f(px.x,0.)).rgb);
    let b:vec3f=whole(sourceAt(uv-vec2f(px.x,0.)).rgb);
    let c:vec3f=whole(sourceAt(uv+vec2f(0.,px.y)).rgb);
    let d:vec3f=whole(sourceAt(uv-vec2f(0.,px.y)).rgb);
    // Never brighter or darker than the pixels around, so no halo appears.
    let low:vec3f=min(rgb,min(min(a,b),min(c,d)));
    let high:vec3f=max(rgb,max(max(a,b),max(c,d)));
    rgb=clamp(rgb+(rgb-.25*(a+b+c+d))*detail.x,low,high);
  }
  if(detail.y>0.){rgb+=glowAt(uv)*detail.y;}
  if(detail.z>0.){rgb*=exposurePixel(vec2i(0)).r;}
  rgb=max(vec3f(0.),rgb*grade.x*vec3f(1.+grade.w*.28,1.,1.-grade.w*.24));
  rgb=max(vec3f(0.),mix(vec3f(brightness(rgb)),rgb,grade.y));
  rgb=curve(max(vec3f(0.),(rgb-.18)*grade.z+.18));
  rgb*=1.-finish.y*smoothstep(.14,1.9,4.*dot(out_,out_));
  if(finish.z>0.){
    let seed:vec2f=pixel+fract(${row('jitter')}.z*vec2f(7.31,3.77))*611.;
    let speck:f32=fract(sin(dot(seed,vec2f(12.9898,78.233)))*43758.5453)-.5;
    let k:f32=brightness(rgb);
    rgb=max(vec3f(0.),rgb+speck*finish.z*.16*sqrt(max(.0001,k))*(1.-.6*saturate(k)));
  }
  return vec4f(rgb,whole(vec3f(base.a)).r);
}`};

export const cinemaLibrary=library;
/** Half a step of noise hides the bands that eight bits leave in a clear sky. */
const dither='(fract(52.9829189*fract(dot(PIXEL,vec2(.06711056,.00583715))))-.5)/255.';
export const encode={
  glsl:`result=linearToOutputTexel(result);
  result.rgb+=${dither.replace('PIXEL','gl_FragCoord.xy')};`,
  wgsl:`let c=clamp(result.rgb,vec3f(0.),vec3f(1.));
  let srgb=select(1.055*pow(c,vec3f(1./2.4))-.055,12.92*c,c<=vec3f(.0031308));
  result=vec4f((srgb+${dither.replace('PIXEL','in.position.xy').replace('vec2(','vec2f(')})*result.a,result.a);`,
};
export const cinemaPasses=[litPass,temporalPass,tilePass,cameraPass,extractPass,reducePass,exposurePass,finishPass] as const;
export type CinemaPassName='lit'|'temporal'|'tiles'|'camera'|'extract'|'reduce'|'exposure'|'finish';
