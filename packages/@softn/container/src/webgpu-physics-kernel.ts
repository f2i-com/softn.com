// One workgroup owns a cloth, so every Jacobi pass and substep fits in
// 16 KiB of shared memory. No cross-workgroup atomics or CPU fence.
export const clothKernel=`
struct Clock {
  modelInverse:mat4x4f,
  force:vec4f,
  contact:vec4f,
  counts:vec4u,
}
@group(0) @binding(0) var<storage,read_write> particles:array<vec4f>;
@group(0) @binding(1) var<storage,read> mesh:array<vec4f>;
@group(0) @binding(2) var<storage,read> drivers:array<vec4f>;
@group(0) @binding(3) var<uniform> cfg:Clock;
@group(0) @binding(4) var<storage,read_write> positions:array<f32>;
@group(0) @binding(5) var<storage,read_write> normals:array<f32>;
var<workgroup> points:array<vec4f,1024>;
const dt=1.0/120.0;

fn project(p:vec3f, old:vec3f, n:vec3f, depth:f32, friction:f32)->vec3f {
  let motion=p-old;
  let slide=motion-n*dot(motion,n);
  return p+n*depth-slide*min(1.0,depth*friction/max(length(slide),0.000001));
}

fn contacts(start:vec3f, old:vec3f)->vec3f {
  var p=start;
  let r=cfg.contact.y;
  for(var j=0u;j<u32(cfg.contact.w)*5u;j+=5u) {
    let center=drivers[j];
    let halfSize=drivers[j+1u];
    let x=drivers[j+2u];
    let y=drivers[j+3u].xyz;
    let z=drivers[j+4u].xyz;
    let diff=p-center.xyz;
    var delta=diff;
    var thickness=r;
    let friction=sqrt(max(0.0,cfg.contact.z*x.w));
    if(center.w>0.0) {
      delta-=y*clamp(dot(diff,y),-halfSize.w,halfSize.w);
      thickness+=center.w;
    } else {
      let q=vec3f(dot(x.xyz,diff),dot(y,diff),dot(z,diff));
      let distanceToFace=halfSize.xyz-abs(q);
      let d=min(distanceToFace.x,min(distanceToFace.y,distanceToFace.z));
      if(d < -r){continue;}
      if(d>=0.0) {
        var n=z*select(1.0,-1.0,q.z<0.0);
        if(d==distanceToFace.x) {n=x.xyz*select(1.0,-1.0,q.x<0.0);}
        else if(d==distanceToFace.y) {n=y*select(1.0,-1.0,q.y<0.0);}
        p=project(p,old,n,d+r,friction);
        continue;
      }
      let b=clamp(q,-halfSize.xyz,halfSize.xyz);
      delta-=x.xyz*b.x+y*b.y+z*b.z;
    }
    let d=length(delta);
    if(d<thickness) {
      let n=select(vec3f(0,1,0),delta/max(0.000001,d),d>0.000001);
      p=project(p,old,n,thickness-d,friction);
    }
  }
  let depth=cfg.contact.x+r-p.y;
  if(depth>0.0){p=project(p,old,vec3f(0,1,0),depth,sqrt(max(0.0,cfg.contact.z*0.5)));}
  return p;
}

@compute @workgroup_size(256)
fn simulate(@builtin(local_invocation_index) lane:u32) {
  var current:array<vec3f,4>;
  var velocity:array<vec3f,4>;
  var revised:array<vec4f,4>;
  let count=cfg.counts.x;
  let drag=exp(-dt*cfg.force.w);
  for(var i=lane;i<count;i+=256u) {
    let k=i/256u;
    current[k]=particles[2u*i].xyz;
    velocity[k]=particles[2u*i+1u].xyz+drivers[41u+i*2u].xyz;
  }
  for(var tick=0u;tick<cfg.counts.w;tick++) {
    for(var i=lane;i<count;i+=256u) {
      let k=i/256u;
      let anchor=drivers[40u+i*2u];
      let v=velocity[k]*drag+cfg.force.xyz*dt;
      points[i]=select(vec4f(current[k]+v*dt,1.0),vec4f(anchor.xyz,0.0),anchor.w>0.0);
    }
    workgroupBarrier();
    for(var iteration=0u;iteration<cfg.counts.z;iteration++) {
      for(var i=lane;i<count;i+=256u) {
        let k=i/256u;
        let a=points[i];
        revised[k]=a;
        if(a.w==0.0){continue;}
        let span=vec2u(mesh[i].xy);
        var shift=vec3f(0);
        var weight=0.0;
        for(var j=0u;j<span.y;j++) {
          let edge=mesh[span.x+j];
          let b=points[u32(edge.x)];
          let delta=b.xyz-a.xyz;
          let d=length(delta);
          if(d>0.000001) {
            shift+=delta*(1.0-edge.y/d)*edge.z/(1.0+b.w);
            weight+=edge.z;
          }
        }
        let p=a.xyz+shift/max(weight,1.0);
        revised[k]=vec4f(contacts(p,current[k]),1.0);
      }
      workgroupBarrier();
      for(var i=lane;i<count;i+=256u){points[i]=revised[i/256u];}
      workgroupBarrier();
    }
    for(var i=lane;i<count;i+=256u) {
      let k=i/256u;
      let p=points[i];
      let v=(p.xyz-current[k])*120.0;
      velocity[k]=v*(p.w*100.0/max(100.0,length(v)));
      current[k]=p.xyz;
    }
    workgroupBarrier();
  }
  for(var i=lane;i<count;i+=256u) {
    particles[2u*i]=vec4f(current[i/256u],1.0);
    particles[2u*i+1u]=vec4f(velocity[i/256u],0.0);
  }
}

// Reconstruct area-weighted normals and scatter editable vertices to
// renderer slots, including duplicates at UV seams.
@compute @workgroup_size(64)
fn publish(@builtin(global_invocation_id) id:vec3u) {
  let slot=id.x;
  if(slot>=cfg.counts.y){return;}
  let i=u32(mesh[cfg.counts.x+slot].x);
  let p=particles[2u*i].xyz;
  let span=vec2u(mesh[i].zw);
  var normal=vec3f(0);
  for(var j=0u;j<span.y;j++) {
    let face=vec2u(mesh[span.x+j].xy);
    let a=cfg.modelInverse*vec4f(particles[face.x*2u].xyz-p,0);
    let b=cfg.modelInverse*vec4f(particles[face.y*2u].xyz-p,0);
    normal+=cross(a.xyz,b.xyz);
  }
  normal=select(vec3f(0,0,1),normal/max(length(normal),0.0000001),length(normal)>0.0000001);
  let pos=cfg.modelInverse*vec4f(p,1);
  for(var k=0u;k<3u;k++) {
    positions[slot*3u+k]=pos[k];
    normals[slot*3u+k]=normal[k];
  }
}
`;
