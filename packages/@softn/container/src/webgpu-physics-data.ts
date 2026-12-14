export interface ClothTopology {
  points:number[]; links:number[]; triangles:number[]; slots:number[];
}
export interface ClothFrame {
  tick:number; passes:number; params:number[]; pins:number[]; kicks:number[]; solids:number[];
}
export interface ClothPacket {topology:ClothTopology;frame:ClothFrame}

const integer=(n:number,min:number,max:number)=>Number.isSafeInteger(n) && n>=min && n<=max;
function list(a:number[],size:number,max:number) {
  return Array.isArray(a) && a.length<=max && a.length%size===0 &&
    a.every(x=>Number.isFinite(x) && Math.abs(x)<=1e9);
}

/** Only numeric topology and controls cross the VM. Validate before either
 * retaining a packet or allocating storage for its adjacency and triangles. */
export function clothPacket(source:unknown,update:unknown,prior?:ClothPacket):ClothPacket|undefined {
  const topology=(source===null ? prior?.topology : source) as ClothTopology;
  if(!topology)return;
  const {points,links,triangles,slots}=topology;
  if(source!==null) {
    if(!list(points,3,3072) || points.length<6 || !list(links,4,32768) ||
       !list(triangles,3,12288) || !triangles.length || !list(slots,1,4096) || !slots.length)return;
    const valid=(i:number)=>integer(i,0,points.length/3-1);
    if(!triangles.every(valid) || !slots.every(valid))return;
    const degree=new Uint16Array(points.length/3);
    for(const i of triangles)degree[i]++;
    let work=0;
    for(const i of slots)if((work+=degree[i])>65536)return;
    for(let i=0;i<links.length;i+=4)if(!valid(links[i]) || !valid(links[i+1]) ||
      links[i+2]<0 || links[i+3]<0 || links[i+3]>1)return;
  }
  const f=update as ClothFrame;
  if(!f || !integer(f.tick,0,Number.MAX_SAFE_INTEGER) || !integer(f.passes,1,12) ||
     !list(f.params,4,24) || f.params.length!==24 || !list(f.solids,20,160) ||
     !list(f.pins,4,4096) || !list(f.kicks,4,4100)) return;
  for(let i=0;i<f.pins.length;i+=4)if(!integer(f.pins[i],0,points.length/3-1))return;
  for(let i=0;i<f.kicks.length;i+=4)if(!integer(f.kicks[i],-1,points.length/3-1))return;
  // Never retain unrelated properties from the guest.
  return {topology:source===null ? topology : {points,links,triangles,slots},
    frame:{tick:f.tick,passes:f.passes,params:f.params,pins:f.pins,kicks:f.kicks,solids:f.solids}};
}
