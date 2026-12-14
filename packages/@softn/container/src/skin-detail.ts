import type * as Three from 'three';

export type SkinLevel=0|1|2;

// Each immutable template owns at most two additional index buffers. The
// original attributes stay shared, including skinning, UV and colour data.
const variants=new WeakMap<Three.BufferGeometry,Map<SkinLevel,Three.BufferGeometry>>();
type Attribute=Three.BufferAttribute|Three.InterleavedBufferAttribute;

function close(a:Attribute,i:number,j:number,tolerance:number) {
  for(let k=0;k<a.itemSize;k++) {
    if(Math.abs(a.getComponent(i,k)-a.getComponent(j,k))>tolerance)return false;
  }
  return true;
}

/** Collapse only actual edges, never disconnected sheets, UV seams or
 * unrelated limbs. Each surviving vertex keeps its exact bind weights.
 * Index-only variants work with Three's standard skinning shader. */
function simplify(T:typeof Three,g:Three.BufferGeometry,level:SkinLevel) {
  const attrs=g.attributes, pos=attrs.position, normals=attrs.normal, joints=attrs.skinIndex, weights=attrs.skinWeight;
  const indices=g.index;
  if(!indices || !pos || !joints || !weights || pos.count<192 || pos.count>150000 ||
    indices.count<900 || indices.count>600000 || indices.count%3 ||
    g.groups.length || g.drawRange.start!==0 || g.drawRange.count!==Infinity ||
    Object.keys(g.morphAttributes).length || attrs.uv1 || attrs.uv2 || attrs.uv3) return g;
  if(!g.boundingBox)g.computeBoundingBox();
  const {min,max}=g.boundingBox!;
  const step=(level===1?32:14)/Math.max(max.x-min.x,max.y-min.y,max.z-min.z);
  if(!Number.isFinite(step))return g;
  const cells=new Int32Array(pos.count);
  const remap=new Int32Array(pos.count);
  for(let i=0;i<pos.count;i++) {
    const x=Math.round((pos.getX(i)-min.x)*step),y=Math.round((pos.getY(i)-min.y)*step);
    cells[i]=(x*64+y)*64+Math.round((pos.getZ(i)-min.z)*step);
    remap[i]=i;
  }
  function root(i:number) {
    while(i!==remap[i])i=remap[i]=remap[remap[i]];
    return i;
  }
  function join(a:number,b:number) {
    if(cells[a]!==cells[b])return;
    a=root(a);b=root(b);
    if(a===b)return;
    if(normals && normals.getX(a)*normals.getX(b)+normals.getY(a)*normals.getY(b)+
        normals.getZ(a)*normals.getZ(b)<.78)return;
    if((attrs.uv && !close(attrs.uv,a,b,.1)) || (attrs.color && !close(attrs.color,a,b,.18)) ||
        !close(joints,a,b,0) || !close(weights,a,b,.2))return;
    remap[b]=a;
  }
  for(let i=0;i<indices.count;i+=3) {
    const a=indices.getX(i),b=indices.getX(i+1),c=indices.getX(i+2);
    if(a>=pos.count || b>=pos.count || c>=pos.count)return g;
    join(a,b); join(b,c); join(c,a);
  }
  const triangles:number[]=[];
  for(let i=0;i<indices.count;i+=3) {
    const a=root(indices.getX(i)),b=root(indices.getX(i+1)),c=root(indices.getX(i+2));
    if(a!==b && b!==c && c!==a)triangles.push(a,b,c);
  }
  if(triangles.length<90 || triangles.length>=indices.count*.92)return g;
  const result=new T.BufferGeometry();
  for(const name of Object.keys(attrs))result.setAttribute(name,attrs[name]);
  result.setIndex(triangles);
  result.boundingBox=g.boundingBox;
  result.boundingSphere=g.boundingSphere;
  result.userData.__softnSharedTemplate=g.userData.__softnSharedTemplate;
  return result;
}

export function skinVariant(T:typeof Three,source:Three.BufferGeometry,level:SkinLevel) {
  if(!level)return source;
  let levels=variants.get(source);
  if(!levels) {
    levels=new Map();
    variants.set(source,levels);
    const dispose=()=>{
      source.removeEventListener('dispose',dispose);
      variants.delete(source);
      for(const variant of levels!.values())if(variant!==source)variant.dispose();
      levels!.clear();
    };
    source.addEventListener('dispose',dispose);
  }
  const existing=levels.get(level);
  if(existing)return existing;
  const result=simplify(T,source,level);
  levels.set(level,result);
  return result;
}

/** Attach only after the glTF loader has finished. A detail request may
 * arrive from the VM before the template itself is available. */
export class SkinDetail {
  private originals=new Map<Three.SkinnedMesh,Three.BufferGeometry>();
  constructor(private T:typeof Three,root:Three.Object3D) {
    root.traverse(o=>{
      const skin=o as Three.SkinnedMesh;
      if(skin.isSkinnedMesh && !Array.isArray(skin.material) && !('wireframe' in skin.material && skin.material.wireframe))
        this.originals.set(skin,skin.geometry);
    });
  }
  set(level:SkinLevel) {
    for(const [mesh,original] of this.originals)mesh.geometry=skinVariant(this.T,original,level);
  }
}
