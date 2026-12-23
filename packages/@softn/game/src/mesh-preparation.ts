import {Box3,BufferAttribute,BufferGeometry,Vector3} from 'three';
import {checkFace,checkPoint,layout,normal,triangles} from './mesh-faces';
import type {GameNode,PolygonMesh} from './project';

export function largePolygon(node:GameNode) {
  return node.kind==='mesh' && !!node.mesh && !node.smooth &&
    (node.mesh.vertices?.length>=256 || node.mesh.faces?.length>=64);
}

// The proof only lives during the synchronous cell validation call. Never
// cache an editable mesh by identity between edits or separate loads.
const verified=new WeakMap<PolygonMesh,number>();
export const checkedCorners=(mesh:PolygonMesh|undefined)=>mesh && verified.get(mesh);

const bounds=new WeakMap<BufferGeometry,{box:Box3,position:BufferAttribute,array:BufferAttribute['array']}>();
export function preparedBounds(geometry:BufferGeometry) {
  const entry=bounds.get(geometry);
  if(entry && entry.position===geometry.attributes.position && entry.array===entry.position.array &&
    entry.position.version===0)return entry.box;
}

// Streaming polygons are static and non-indexed. Validate and size the
// arrays incrementally, then write final Float32 attributes directly. A face
// is the largest atomic unit (at most 64 corners, including concave faces).
class PolygonBuild {
  private point=0;
  private checked=0;
  private face=0;
  private count=0;
  corners=0;
  private readonly source=new Box3();
  private readonly box=new Box3();
  private readonly a=new Vector3();
  private readonly b=new Vector3();
  private readonly c=new Vector3();
  private min!:number[];
  private size!:number[];
  private position!:Float32Array;
  private uv!:Float32Array;
  private normals!:Float32Array;
  private polygons:number[]=[];

  constructor(private mesh:PolygonMesh) {
    layout(mesh);
  }

  step(limit:number) {
    const {vertices,faces}=this.mesh;
    while(this.point<vertices.length && limit>0) {
      const point=vertices[this.point++];
      checkPoint(point);
      this.source.expandByPoint(this.a.fromArray(point));
      limit--;
    }
    while(this.checked<faces.length && limit>0) {
      const face=faces[this.checked++];
      this.corners=checkFace(vertices,face,this.corners);
      limit-=face.length;
    }
    if(limit<=0)return;
    if(!this.position) {
      this.min=this.source.min.toArray();
      this.size=this.source.getSize(this.a).toArray();
      const count=(this.corners-2*faces.length)*3;
      this.position=new Float32Array(count*3);
      this.uv=new Float32Array(count*2);
      this.normals=new Float32Array(count*3);
    }
    while(this.face<faces.length && limit>0) {
      const face=faces[this.face];
      this.append(face);
      this.face++;
      limit-=face.length;
    }
    if(this.face===faces.length) {
      const geometry=new BufferGeometry();
      const position=new BufferAttribute(this.position,3);
      geometry.setAttribute('position',position);
      geometry.setAttribute('uv',new BufferAttribute(this.uv,2));
      geometry.setAttribute('normal',new BufferAttribute(this.normals,3));
      geometry.attributes.normal.needsUpdate=true;
      geometry.userData.polygons=this.polygons;
      bounds.set(geometry,{position,array:position.array,box:this.box});
      return geometry;
    }
  }

  private append(face:number[]) {
    const {vertices}=this.mesh;
    const n=normal(vertices,face).toArray(),abs=n.map(Math.abs);
    const side=abs.indexOf(Math.max(...abs));
    const u=side===0 ? 2 : 0,v=side===1 ? 2 : 1;
    const {a,b,c,position,uv,min,size,normals}=this;
    for(const triangle of triangles(vertices,face,n)) {
      const start=this.count*3;
      for(const index of triangle) {
        const p=vertices[index],i=this.count++;
        position.set(p,i*3);
        uv[i*2]=(p[u]-min[u])/(size[u] || 1);
        uv[i*2+1]=(p[v]-min[v])/(size[v] || 1);
      }
      // Match Three's computeVertexNormals, including Float32 rounding of
      // positions and the intermediate cross product before normalization.
      this.box.expandByPoint(a.fromArray(position,start));
      this.box.expandByPoint(b.fromArray(position,start+3));
      this.box.expandByPoint(c.fromArray(position,start+6));
      c.sub(b).cross(a.sub(b)).toArray(normals,start);
      c.fromArray(normals,start).normalize();
      c.toArray(normals,start);
      c.toArray(normals,start+3);
      c.toArray(normals,start+6);
      this.polygons.push(this.face);
    }
  }
}

/** A single detached archive cell owns the scratch arrays between turns. */
export class PolygonPreparation {
  private readonly pending:GameNode[];
  private readonly counts=new Map<PolygonMesh,number>();
  private work?:PolygonBuild;
  private total=0;
  readonly geometries=new Map<GameNode,BufferGeometry>();

  constructor(nodes:GameNode[]) {
    this.pending=nodes.filter(largePolygon).reverse();
  }

  step() {
    const node=this.pending[this.pending.length-1];
    if(!node)return true;
    const work=this.work??=new PolygonBuild(node.mesh!);
    const result=work.step(64);
    if(result) {
      this.geometries.set(node,result);
      this.counts.set(node.mesh!,work.corners);
      this.total+=work.corners;
      if(this.total>100000)throw new Error('Too many mesh corners in this scene (100,000 maximum).');
      this.work=undefined;
      this.pending.pop();
    }
    return !this.pending.length;
  }

  validate(check:()=>void) {
    for(const [mesh,count] of this.counts)verified.set(mesh,count);
    try {check();}
    finally {for(const mesh of this.counts.keys())verified.delete(mesh);}
  }

  dispose() {
    for(const geometry of this.geometries.values())geometry.dispose();
    this.geometries.clear();
  }
}

// Bounds remain valid while detached. Drop the extra identity after the
// detail and visibility registries have consumed it during publication.
export function forgetBounds(geometry:BufferGeometry) {
  bounds.delete(geometry);
}
