// WebGL 2 provides the particle index directly. Each invocation reconstructs
// the same initial conditions without a host buffer or previous-frame state.
export const particleVertexShader = `
  uniform highp uint emitterSeed;
  uniform float clock;
  uniform vec4 motion;     // speed, gravity, spread, lifetime
  uniform vec4 dynamics;   // drag, angular speed, turbulence, opacity
  uniform vec3 wind;
  uniform vec3 sizes;      // initial diameter, final diameter, intensity
  uniform vec3 tint,endTint;
  varying vec4 shade;
  #if SHAPE == 3
    varying vec2 streakAxis;
  #endif

  const float TAU = 6.28318530718;
  uint scramble(uint x) {
    x ^= x >> 16u;
    x *= 0x7feb352du;
    x ^= x >> 15u;
    x *= 0x846ca68bu;
    return x ^ (x >> 16u);
  }

  vec3 randomTriple() {
    uint key = scramble(uint(gl_VertexID) + 0x9e3779b9u) ^ emitterSeed;
    return vec3(uvec3(scramble(key),scramble(key+1u),scramble(key+2u)) >> 8u) * (1.0/16777216.0);
  }

  void flight(float t, out float travel, out float drop, out float decay) {
    // Exact solution of dv/dt = gravity - drag * v. A short Taylor
    // expansion near zero avoids cancellation for tiny drag or young points.
    float drag = dynamics.x, k = drag*t;
    decay = exp(-k);
    travel = k < .01 ? t*(1.-k*(.5-k/6.)) : (1.-decay)/drag;
    drop = k < .01 ? t*t*(.5-k*(1./6.-k/24.)) : (t-travel)/drag;
  }

  void trajectory(vec3 rnd, float t, float sampleClock, out vec3 offset, out vec3 velocity) {
    float phase = rnd.x;
    float speed = motion.x, gravity = motion.y, spread = motion.z, lifetime = motion.w;
    float drag = dynamics.x, spin = dynamics.y, turbulence = dynamics.z;
    float age = t/lifetime;
    float angle = TAU*rnd.y;
    float r = sqrt(rnd.z);
    float travel,drop,decay;
    flight(t,travel,drop,decay);
    #if KIND == 0
      vec3 a = vec3(angle+sampleClock,sampleClock*1.6+angle,sampleClock*.8+phase*TAU);
      offset = vec3(cos(angle)*r,phase*.6,sin(angle)*r)*spread;
      vec3 drift = speed*decay*vec3(sin(a.x),cos(a.y),sin(a.z));
      offset += drift;
      velocity = speed*decay*vec3(cos(a.x),-1.6*sin(a.y),.8*cos(a.z))-drag*drift;
    #elif KIND == 2 || KIND == 7
      offset = vec3(cos(angle)*r*spread,-speed*travel,sin(angle)*r*spread);
      velocity = vec3(0.,-speed*decay,0.);
      #if KIND == 2
        offset.xz += vec2(.4*sin(angle+t),.22*cos(t));
        velocity.xz += vec2(.4*cos(angle+t),-.22*sin(t));
      #endif
    #elif KIND == 4
      // Three loose braids winding around a widening column.
      angle = TAU*floor(rnd.y*3.)/3. + (fract(rnd.y*3.)-.5)*(.5+2.*rnd.z);
      vec2 axis = vec2(cos(angle),sin(angle));
      float width = spread*(.26+.74*r);
      float ring = width*(.22+.78*age);
      offset = vec3(axis.x*ring,speed*travel,axis.y*ring);
      velocity = vec3(axis.x*.78*width/lifetime,speed*decay,axis.y*.78*width/lifetime);
    #elif KIND == 5
      // A spiral disk with a thick core and a thinner outer rim.
      float distanceRatio = pow(rnd.z,.77);
      float arm = floor(phase*3.);
      float fuzz = (rnd.y-.5)*(.75+3.2*pow(fract(phase*3.),7.));
      angle = arm*TAU/3. + 5.7*distanceRatio + fuzz - speed*(sampleClock-t+travel);
      float height = (fract(phase*3.)-.5)*(.42-.35*distanceRatio);
      offset = vec3(cos(angle)*distanceRatio,height,sin(angle)*distanceRatio)*spread;
      velocity = vec3(offset.z,0.,-offset.x)*speed*decay;
    #elif KIND == 6
      float y = rnd.z*2.-1.;
      float horizontal = sqrt(max(0.,1.-y*y))*spread;
      vec3 launch = vec3(cos(angle)*horizontal,y,sin(angle)*horizontal)*speed*(.7+.3*phase);
      offset = launch*travel;
      velocity = launch*decay;
    #else
      vec3 launch = vec3(cos(angle)*r*spread,speed*(.65+.35*phase),sin(angle)*r*spread);
      offset = launch*travel;
      velocity = launch*decay;
    #endif

    offset.y += gravity*drop;
    velocity.y += gravity*travel;
    if(spin != 0.) {
      #if KIND == 5
        float turn = spin*sampleClock;
      #else
        float turn = spin*t;
      #endif
      float c = cos(turn), s = sin(turn);
      mat2 twist = mat2(c,-s,s,c);
      offset.xz = twist*offset.xz;
      velocity.xz = twist*velocity.xz + spin*vec2(offset.z,-offset.x);
    }
    if(turbulence > 0.) {
      vec3 rates = vec3(2.37,1.43,1.91)+rnd;
      vec3 a = TAU*rnd.zxy;
      vec3 b = a+t*rates;
      offset += turbulence*(sin(b)-sin(a));
      velocity += turbulence*rates*cos(b);
    }
    offset += wind*t;
    velocity += wind;
  }

  #if COLLIDERS > 0
    uniform mat4 contacts[COLLIDERS];

    // Find the earliest entering contact on this chord. The slab and
    // quadratic tests also hit thin solids when both ends are outside.
    float sweep(vec3 start, vec3 delta, out vec3 normal, out vec3 response) {
      float best=2.;
      for(int i=0; i<COLLIDERS; ++i) {
        mat4 frame=contacts[i];
        float kind=frame[0].w;
        if(kind<.5) continue;
        vec3 a=(frame*vec4(start,1.)).xyz, d=mat3(frame)*delta;
        float hit;
        vec3 axis;
        if(kind<1.5) {
          if(d.x>=0. || a.x<0. || a.x+d.x>0.) continue;
          hit=-a.x/d.x;
          axis=vec3(1.,0.,0.);
        } else if(kind<2.5) {
          vec3 inv=1./mix(d,vec3(1.e-12),lessThan(abs(d),vec3(1.e-12)));
          vec3 t0=(-.5-a)*inv, t1=(.5-a)*inv;
          vec3 lo=min(t0,t1), hi=max(t0,t1);
          hit=max(lo.x,max(lo.y,lo.z));
          if(hit<0. || hit>min(hi.x,min(hi.y,hi.z))) continue;
          axis=hit==lo.x ? vec3(1.,0.,0.) : hit==lo.y ? vec3(0.,1.,0.) : vec3(0.,0.,1.);
          axis*=-sign(d);
        } else {
          float b=dot(a,d), c=dot(a,a)-.25;
          float disc=b*b-dot(d,d)*c;
          if(c<0. || b>=0. || disc<0.) continue;
          hit=c/(sqrt(disc)-b);
          axis=a+hit*d;
        }
        if(hit<=1. && hit<best && dot(axis,d)<0.) {
          best=hit;
          // Inverse transpose for non-uniformly scaled primitives.
          normal=normalize(axis*mat3(frame));
          response=vec3(frame[1].w,frame[2].w,frame[3].w);
        }
      }
      return best;
    }

    bool simulate(vec3 rnd, float t, out vec3 pos, out vec3 vel) {
      // Replay a fixed number of analytic segments from birth. Unlike a
      // frame-integrated simulation this works after a seek, pause or restart.
      float stepTime=motion.w/clamp(ceil(motion.w*8.),12.,32.);
      float elapsed=0.;
      bool reflected=false;
      vec3 force=vec3(0.,motion.y,0.)+wind*dynamics.x;
      vec3 acceleration=force;
      #if BURST == 1
        float rate=.86;
      #else
        float rate=1.;
      #endif
      float birth=clock-rate*t;
      trajectory(rnd,0.,birth,pos,vel);
      // Limit work in corners or between closely spaced surfaces.
      for(int i=0; i<48; ++i) {
        float dt=min(stepTime,t-elapsed);
        if(dt<=0.) break;
        vec3 nextPos,nextVel;
        if(reflected) {
          float travel,drop,decay;
          flight(dt,travel,drop,decay);
          nextPos=pos+vel*travel+acceleration*drop;
          nextVel=vel*decay+acceleration*travel;
          acceleration=force;
        } else {
          trajectory(rnd,elapsed+dt,birth+(elapsed+dt)*rate,nextPos,nextVel);
        }
        vec3 normal,response;
        vec3 delta=nextPos-pos;
        float hit=sweep(pos,delta,normal,response);
        if(hit>1.) {
          elapsed+=dt;
          pos=nextPos;
          vel=nextVel;
          continue;
        }
        if(response.x>1.5) return false;
        pos+=delta*hit+normal*.0002;
        if(response.x>.5) {
          vel=vec3(0.);
          return true;
        }
        // Approximate the time on a curved path using the segment's
        // change in velocity. Keep the point on the actual swept surface.
        float chord=dot(delta,normal);
        float curve=.5*dt*dot(nextVel-vel,normal);
        if(chord<-.00001) hit=clamp(hit+hit*(1.-hit)*curve/chord,0.,1.);
        elapsed+=dt*hit;
        vel=mix(vel,nextVel,hit);
        float inward=min(0.,dot(vel,normal));
        vec3 tangent=vel-inward*normal;
        vel=tangent*(1.-response.z)-normal*inward*response.y;
        reflected=true;
        // On near-resting contacts resolve the support force for one step,
        // allowing motion along the surface without tiny repeated impacts.
        float pressure=min(0.,dot(normal,force));
        if(dot(normal,vel)<.001-.5*pressure*stepTime) {
          vel-=normal*dot(normal,vel);
          acceleration=force-normal*pressure;
          if(dot(vel,vel)<.0001 && dot(acceleration,acceleration)<.0001) return true;
        }
      }
      return true;
    }
  #endif

  void main(){
    vec3 rnd = randomTriple();
    float phase = rnd.x;
    float cycle = clock/motion.w;
    #if BURST == 1
      float age = clamp((cycle-phase*.14)/.86,0.,1.);
    #else
      float age = fract(cycle+phase);
    #endif
    float fade = smoothstep(0.,.12,age)*(1.-smoothstep(.64,1.,age));
    float size = mix(sizes.x,sizes.y,age);
    float t = age*motion.w;
    vec3 offset,velocity;
    #if COLLIDERS > 0
      if(fade<=0. || !simulate(rnd,t,offset,velocity)) {
        gl_Position=vec4(2.,2.,2.,1.);
        gl_PointSize=1.;
        return;
      }
    #else
      trajectory(rnd,t,clock,offset,velocity);
    #endif
    vec4 mv = modelViewMatrix*vec4(offset,1.);
    gl_Position = projectionMatrix*mv;
    float diameter = size*420.*projectionMatrix[1][1]*(.6+phase*.7)/max(.01,gl_Position.w);
    gl_PointSize = clamp(diameter,1.,120.);
    shade = vec4(mix(tint,endTint,age)*sizes.z,fade*dynamics.w*min(1.,diameter));
    if(shade.a <= .0001) gl_Position = vec4(2.,2.,2.,1.);
    #if SHAPE == 3
      // Project the velocity into pixel coordinates, including perspective
      // and a rolled camera. gl_PointCoord has a downward positive Y axis.
      vec4 tangentClip = projectionMatrix*modelViewMatrix*vec4(velocity,0.);
      vec2 screenDir = tangentClip.xy*gl_Position.w - gl_Position.xy*tangentClip.w;
      screenDir *= vec2(projectionMatrix[1][1],-projectionMatrix[0][0]);
      streakAxis = dot(screenDir,screenDir) > 1.e-10 ? normalize(screenDir) : vec2(0.,1.);
    #endif
  }`;

export const particleFragmentShader = `
  varying vec4 shade;
  #if SHAPE == 3
    varying vec2 streakAxis;
  #endif
  void main(){
    vec2 p = gl_PointCoord*2.-1.;
    float r = dot(p,p);
    if(r>=1.) discard;
    vec3 color = shade.rgb;
    float alpha = shade.a;
    #if SHAPE == 1
      float core = exp(-10.*r);
      color = color*(1.+3.*core)+.32*core;
      alpha *= max(core,.4*(1.-r)*(1.-r));
    #elif SHAPE == 2
      float glow = exp(-13.*r);
      float flare = pow(max(0.,1.-min(abs(p.x),abs(p.y))*9.),2.)*(1.-r);
      alpha *= max(glow,.87*flare);
      color *= 1.+1.8*glow;
    #elif SHAPE == 3
      float lengthwise = dot(p,streakAxis);
      float crosswise = dot(p,vec2(-streakAxis.y,streakAxis.x));
      float softWidth = max(.09,fwidth(crosswise)*.8);
      float tail = smoothstep(-1.,.37,lengthwise)*(1.-smoothstep(.45,1.,lengthwise));
      alpha *= tail*exp(-crosswise*crosswise/(softWidth*softWidth));
    #else
      alpha *= .84*(1.-smoothstep(.22,1.,r));
    #endif
    gl_FragColor = vec4(color,alpha);
    #include <colorspace_fragment>
  }`;
