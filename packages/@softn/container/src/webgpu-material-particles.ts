const hashWGSL=`
fn snHash(inputValue:u32)->u32 {
  var x=inputValue;
  x=(x^(x>>16u))*0x7feb352du;
  x=(x^(x>>15u))*0x846ca68bu;
  return x^(x>>16u);
}
fn snRandom(key:u32)->f32 {
  return f32(snHash(key)>>8u)*(1./16777216.);
}
fn snQuad(quad:vec3f,screen:vec2f,clip:vec4f,direction:vec4f,proj:mat4x4f,diameter:f32,color:vec4f)->mat4x4f {
  let dir=(direction.xy*clip.w-clip.xy*direction.w)*vec2f(proj[1].y,-proj[0].x);
  let tangent=select(vec2f(0.,1.),normalize(dir),dot(dir,dir)>1.e-10);
  var center=clip+vec4f(quad.xy*diameter*clip.w/screen,0.,0.);
  if(color.a<=.0001 || clip.w<=0. || any(abs(clip.xy)>vec2f(clip.w))){center=vec4f(2.,2.,2.,1.);}
  return mat4x4f(center,color,vec4f(quad.x,-quad.y,tangent),vec4f(0.));
}`;

const shared='id:u32,quad:vec3f,proj:mat4x4f,screen:vec2f,clock:f32,wind:vec3f,';
function weatherVertex(snow:boolean) {
  return `fn snWeather(${shared}view:mat4x4f,camera:vec3f,seed:u32,amount:f32,translation:vec3f)->mat4x4f {
    let key=snHash(id+seed);
    let strength=smoothstep(0.,.09,1.09*amount-snRandom(key+3u));
    if(strength<=0.){return mat4x4f();}
    let rnd=vec3f(snRandom(key),snRandom(key+1u),snRandom(key+2u));
    let extent=vec3f(54.,36.,54.);
    var flow=translation;
    ${snow?`let speed=1.26+.82*rnd.x;
    let size=.053;
    flow+=.49*vec3f(sin(clock*1.17+rnd.x*61.),0.,cos(clock*.85+rnd.y*52.));`
    :'let speed=13.+5.*rnd.y; let size=.215;'}
    let velocity=wind-vec3f(0.,speed,0.);
    flow.y-=clock*speed;
    let delta=(fract(rnd+(flow-camera)/extent+vec3f(.5))-vec3f(.5))*extent;
    let clip=proj*vec4f((view*vec4f(delta,0.)).xyz,1.);
    let width=size*420.*proj[1].y*(.68+.58*rnd.z)/max(.01,clip.w);
    let edge=abs(delta)/extent;
    let inside=1.-smoothstep(.34,.5,max(max(edge.x,edge.z),edge.y));
    let fade=strength*inside*smoothstep(.87,3.3,length(delta))*min(1.,width);
    return snQuad(quad,screen,clip,proj*view*vec4f(velocity,0.),proj,clamp(width,1.,64.),vec4f(1.,1.,1.,fade));
  }
  ${hashWGSL}`;
}

const paths=[
  `let a=vec3f(angle+clock,clock*1.6+angle,clock*.8+phase*tau);
    let drift=speed*decay*vec3f(sin(a.x),cos(a.y),sin(a.z));
    pos=vec3f(cos(angle)*r,phase*.6,sin(angle)*r)*spread+drift;
    vel=speed*decay*vec3f(cos(a.x),-1.6*sin(a.y),.8*cos(a.z))-drag*drift;`,
  '', '', '',
  `angle=tau*floor(rnd.y*3.)/3.+(fract(rnd.y*3.)-.5)*(.5+2.*rnd.z);
    let axis=vec2f(cos(angle),sin(angle));
    let width=spread*(.26+.74*r);
    let ring=width*(.22+.78*age);
    pos=vec3f(axis.x*ring,speed*travel,axis.y*ring);
    vel=vec3f(axis.x*.78*width/lifetime,speed*decay,axis.y*.78*width/lifetime);`,
  `let ratio=pow(rnd.z,.77);
    let arm=floor(phase*3.);
    let fuzz=(rnd.y-.5)*(.75+3.2*pow(fract(phase*3.),7.));
    angle=arm*tau/3.+5.7*ratio+fuzz-speed*(clock-t+travel);
    let height=(fract(phase*3.)-.5)*(.42-.35*ratio);
    pos=vec3f(cos(angle)*ratio,height,sin(angle)*ratio)*spread;
    vel=vec3f(pos.z,0.,-pos.x)*speed*decay;`,
  `let y=rnd.z*2.-1.;
    let horizontal=sqrt(max(0.,1.-y*y))*spread;
    let launch=vec3f(cos(angle)*horizontal,y,sin(angle)*horizontal)*speed*(.7+.3*phase);
    pos=launch*travel;vel=launch*decay;`,
];
function path(kind:number) {
  const falling=`pos=vec3f(cos(angle)*r*spread,-speed*travel,sin(angle)*r*spread);
    vel=vec3f(0.,-speed*decay,0.);`;
  const snow=`pos+=vec3f(.4*sin(angle+t),0.,.22*cos(t));
    vel+=vec3f(.4*cos(angle+t),0.,-.22*sin(t));`;
  const jet=`let launch=vec3f(cos(angle)*r*spread,speed*(.65+.35*phase),sin(angle)*r*spread);
    pos=launch*travel; vel=launch*decay;`;
  return `fn snFlight(t:f32,drag:f32)->vec3f {
    let k=drag*t;
    let decay=exp(-k);
    if(k<.01){return vec3f(t*(1.-k*(.5-k/6.)),t*t*(.5-k*(1./6.-k/24.)),decay);}
    let travel=(1.-decay)/drag;
    return vec3f(travel,(t-travel)/drag,decay);
  }
  fn snPath(rnd:vec3f,t:f32,clock:f32,wind:vec3f,motion:vec4f,dynamics:vec4f)->mat2x3f {
    let speed=motion.x;let lifetime=motion.w;let age=t/lifetime;let spread=motion.z;
    let drag=dynamics.x;let spin=dynamics.y;let turbulence=dynamics.z;
    let phase=rnd.x;let tau=6.28318530718;var angle=tau*rnd.y;let r=sqrt(rnd.z);
    let flight=snFlight(t,drag);
    let travel=flight.x;let decay=flight.z;
    var pos:vec3f;var vel:vec3f;
    ${kind===2?falling+snow:kind===7?falling:paths[kind]||jet}
    pos.y+=motion.y*flight.y;
    vel.y+=motion.y*travel;
    if(spin!=0.){
      let turn=spin*${kind===5?'clock':'t'};
      let c=cos(turn);let s=sin(turn);
      let twist=mat3x3f(vec3f(c,0.,-s),vec3f(0.,1.,0.),vec3f(s,0.,c));
      pos=twist*pos;vel=twist*vel+spin*vec3f(pos.z,0.,-pos.x);
    }
    if(turbulence>0.) {
      let rates=vec3f(2.37,1.43,1.91)+rnd;
      let a=tau*rnd.zxy;
      let b=a+t*rates;
      pos+=turbulence*(sin(b)-sin(a));
      vel+=turbulence*rates*cos(b);
    }
    return mat2x3f(pos+wind*t,vel+wind);
  }`;
}

export function particleVertex(weather:boolean,d:Record<string,number>):string {
  if(weather)return weatherVertex(!!d.SNOW);
  const count=d.COLLIDERS;
  const names=Array.from({length:count},(_,i)=>'c'+i);
  const params=names.map(n=>','+n+':mat4x4f').join('');
  return `fn snParticle(${shared}mv:mat4x4f,seed:u32,tint:vec3f,endTint:vec3f,sizes:vec3f,motion:vec4f,dynamics:vec4f${params})->mat4x4f {
    let key=snHash(id+0x9e3779b9u)^seed;
    let rnd=vec3f(snRandom(key),snRandom(key+1u),snRandom(key+2u));
    let cycle=clock/motion.w;
    let age=${d.BURST?'clamp((cycle-rnd.x*.14)/.86,0.,1.)':'fract(cycle+rnd.x)'};
    let fade=smoothstep(0.,.12,age)*(1.-smoothstep(.64,1.,age));
    let t=age*motion.w;
    if(fade<=0.){return mat4x4f();}
    ${count?`let contacts=array<mat4x4f,${count}>(${names.join(',')});
    ${collision(count,d.BURST)}`:`let samplePos=snPath(rnd,t,clock,wind,motion,dynamics);
    let pos=samplePos[0];let vel=samplePos[1];`}
    let clip=proj*mv*vec4f(pos,1.);
    let diameter=mix(sizes.x,sizes.y,age)*420.*proj[1].y*(.6+rnd.x*.7)/max(.01,clip.w);
    let shade=vec4f(mix(tint,endTint,age)*sizes.z,fade*dynamics.w*min(1.,diameter));
    return snQuad(quad,screen,clip,proj*mv*vec4f(vel,0.),proj,clamp(diameter,1.,120.),shade);
  }
  ${hashWGSL}
  ${path(d.KIND)}`;
}

export function particleFragment(weather:boolean,d:Record<string,number>):string {
  const shape=weather?d.SNOW?4:5:d.SHAPE;
  const kernels=[
    'alpha*=.84*(1.-smoothstep(.22,1.,r));',
    `let core=exp(-10.*r);
    color=color*(1.+3.*core)+vec3f(.32*core);
    alpha*=max(core,.4*(1.-r)*(1.-r));`,
    `let glow=exp(-13.*r);
    let flare=pow(max(0.,1.-min(abs(p.x),abs(p.y))*9.),2.)*(1.-r);
    alpha*=max(glow,.87*flare);
    color*=1.+1.8*glow;`,
    `let width=max(.09,.8*fwidth(across));
    let tail=smoothstep(-1.,.37,along)*(1.-smoothstep(.45,1.,along));
    alpha*=tail*exp(-across*across/(width*width));`,
    `color=vec3f(.86,.95,1.);alpha*=.81*(1.-smoothstep(.08,1.,r));`,
    `let width=max(.063,.64*fwidth(across));
    let tail=smoothstep(-1.,.57,along)*(1.-smoothstep(.72,1.,r));
    color=vec3f(.52,.74,1.);
    alpha*=.48*tail*exp(-across*across/(width*width));`,
  ];
  return `fn snSprite(shade:vec4f,coord:vec4f)->vec4f {
    let p=coord.xy;
    let r=dot(p,p);
    let across=dot(p,vec2f(-coord.w,coord.z));
    let along=dot(p,coord.zw);
    var color=shade.rgb;var alpha=shade.a;
    ${kernels[shape]}
    if(r>=1.){discard;}
    return vec4f(color,alpha);
  }`;
}

// Match the WebGL trajectory replay and swept contact convention. The
// matrices transform the flight segment to unit sphere/box or plane space.
function collision(count:number,burst:number){
  return `let dtMax=motion.w/clamp(ceil(motion.w*8.),12.,32.);
    var elapsed=0.;
    var reflected=false;
    let force=vec3f(0.,motion.y,0.)+wind*dynamics.x;
    var acceleration=force;
    let rate=${burst?'.86':'1.'};
    let birth=clock-rate*t;
    let start=snPath(rnd,0.,birth,wind,motion,dynamics);
    var pos=start[0];var vel=start[1];
    for(var i=0;i<48;i++){
      let dt=min(dtMax,t-elapsed);
      if(dt<=0.){break;}
      var nextPos:vec3f;var nextVel:vec3f;
      if(reflected) {
        let f=snFlight(dt,dynamics.x);
        nextPos=pos+vel*f.x+acceleration*f.y;
        nextVel=vel*f.z+acceleration*f.x;
        acceleration=force;
      } else {
        let samplePos=snPath(rnd,elapsed+dt,birth+(elapsed+dt)*rate,wind,motion,dynamics);
        nextPos=samplePos[0];nextVel=samplePos[1];
      }
      let delta=nextPos-pos;
      var normal:vec3f;var response:vec3f;var hit=2.;
      for(var j=0;j<${count};j++){
        let frame=contacts[j];
        let kind=frame[0].w;
        if(kind<.5){continue;}
        let a=(frame*vec4f(pos,1.)).xyz;
        let d=(frame*vec4f(delta,0.)).xyz;
        var crossing:f32;var axis:vec3f;
        if(kind<1.5){
          if(d.x>=0. || a.x<0. || a.x+d.x>0.){continue;}
          crossing=-a.x/d.x;axis=vec3f(1.,0.,0.);
        }else if(kind<2.5){
          let inv=vec3f(1.)/select(d,vec3f(1.e-12),abs(d)<vec3f(1.e-12));
          let t0=(vec3f(-.5)-a)*inv;let t1=(vec3f(.5)-a)*inv;
          let lo=min(t0,t1);let hi=max(t0,t1);
          crossing=max(lo.x,max(lo.y,lo.z));
          if(crossing<0. || crossing>min(hi.x,min(hi.y,hi.z))){continue;}
          axis=select(select(vec3f(0.,0.,1.),vec3f(0.,1.,0.),crossing==lo.y),vec3f(1.,0.,0.),crossing==lo.x);
          axis*=-sign(d);
        }else{
          let b=dot(a,d);let c=dot(a,a)-.25;
          let disc=b*b-dot(d,d)*c;
          if(c<0. || b>=0. || disc<0.){continue;}
          crossing=c/(sqrt(disc)-b);
          axis=a+crossing*d;
        }
        if(crossing<=1. && crossing<hit && dot(axis,d)<0.){
          hit=crossing;
          normal=normalize((vec4f(axis,0.)*frame).xyz);
          response=vec3f(frame[1].w,frame[2].w,frame[3].w);
        }
      }
      if(hit>1.){elapsed+=dt;pos=nextPos;vel=nextVel;continue;}
      if(response.x>1.5){return mat4x4f();}
      pos+=delta*hit+normal*.0002;
      if(response.x>.5){vel=vec3f(0.);break;}
      let chord=dot(delta,normal);
      let curve=.5*dt*dot(nextVel-vel,normal);
      if(chord< -.00001){hit=clamp(hit+hit*(1.-hit)*curve/chord,0.,1.);}
      elapsed+=dt*hit;
      vel=mix(vel,nextVel,hit);
      let inward=min(0.,dot(vel,normal));
      let tangent=vel-inward*normal;
      vel=tangent*(1.-response.z)-normal*inward*response.y;
      reflected=true;
      let pressure=min(0.,dot(normal,force));
      if(dot(normal,vel)<.001-.5*pressure*dtMax){
        vel-=normal*dot(normal,vel);
        acceleration=force-normal*pressure;
        if(dot(vel,vel)<.0001 && dot(acceleration,acceleration)<.0001){break;}
      }
    }`;
}
