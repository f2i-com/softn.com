import * as THREE from 'three';

// Cluster the non-indexed, flat-shaded triangles created by meshGeometry.
// Keep the first authored point in each grid cell, preserving mesh bounds.
// Both clustering and normal generation can stop between batches of faces.
export class MeshCluster {
  private readonly positions:Float32Array;
  private readonly slots:Uint32Array;
  private readonly indices:Uint32Array;
  private readonly faces=new Set<number>();
  private readonly factor:number;
  private readonly stride:number;
  private readonly min:THREE.Vector3;
  private cursor=0;
  private count=0;
  private output?:Float32Array;
  private normals?:Float32Array;
  private readonly a=new THREE.Vector3();
  private readonly b=new THREE.Vector3();
  private readonly c=new THREE.Vector3();

  constructor(private source:THREE.BufferGeometry,level:1|2) {
    const box=source.boundingBox!;
    const span=box.getSize(this.a);
    const cells=level===1?20:9;
    this.min=box.min;
    this.factor=cells/Math.max(span.x,span.y,span.z);
    this.stride=cells+1;
    this.positions=source.attributes.position.array as Float32Array;
    this.slots=new Uint32Array(this.stride**3);
    this.indices=new Uint32Array(this.positions.length/3);
  }

  private slot(offset:number) {
    const p=this.positions,min=this.min,k=this.factor;
    const x=Math.round((p[offset]-min.x)*k);
    const y=Math.round((p[offset+1]-min.y)*k);
    const z=Math.round((p[offset+2]-min.z)*k);
    const id=x+this.stride*(y+this.stride*z);
    if(!this.slots[id])this.slots[id]=offset+1;
    return id;
  }

  private collect(end:number) {
    const size=this.slots.length;
    for(let i=this.cursor;i<end;i+=9){
      const a=this.slot(i),b=this.slot(i+3),c=this.slot(i+6);
      if(a===b || a===c || b===c)continue;
      const lo=Math.min(a,b,c),hi=Math.max(a,b,c);
      // At most 21^3 cells. A sorted triple fits exactly in one JS number.
      const key=(lo*size+(a+b+c-lo-hi))*size+hi;
      if(this.faces.has(key))continue;
      this.faces.add(key);
      this.indices[this.count++]=this.slots[a]-1;
      this.indices[this.count++]=this.slots[b]-1;
      this.indices[this.count++]=this.slots[c]-1;
    }
    this.cursor=end;
  }

  private emit(end:number) {
    const {a,b,c,indices,positions}=this;
    const output=this.output!,normals=this.normals!;
    for(let i=this.cursor;i<end;i+=3) {
      a.fromArray(positions,indices[i]).toArray(output,i*3);
      b.fromArray(positions,indices[i+1]).toArray(output,i*3+3);
      c.fromArray(positions,indices[i+2]).toArray(output,i*3+6);
      const normal=c.sub(b).cross(a.sub(b)).normalize();
      normal.toArray(normals,i*3);
      normal.toArray(normals,i*3+3);
      normal.toArray(normals,i*3+6);
    }
    this.cursor=end;
  }

  /** No partially constructed geometry is published to the renderer. */
  step(limit:number):THREE.BufferGeometry|undefined {
    if(!Number.isFinite(this.factor))return this.source;
    if(!this.output) {
      const start=this.cursor;
      this.collect(Math.min(this.positions.length,this.cursor+limit*9));
      // Avoid materializing a geometry which saves less than 10%.
      if(this.count>=this.indices.length*.9)return this.source;
      if(this.cursor<this.positions.length)return;
      if(this.count<12)return this.source;
      this.output=new Float32Array(this.count*3);
      this.normals=new Float32Array(this.count*3);
      limit-=(this.cursor-start)/9;
      this.cursor=0;
      if(!limit)return;
    }
    this.emit(Math.min(this.count,this.cursor+limit*3));
    if(this.cursor<this.count)return;
    const result=new THREE.BufferGeometry();
    result.setAttribute('position',new THREE.BufferAttribute(this.output,3));
    result.setAttribute('normal',new THREE.BufferAttribute(this.normals!,3));
    // The guest bridge needs a sphere on first upload. Avoid a second
    // unbounded scan by using the conservative bounds of the original mesh.
    result.boundingSphere=this.source.boundingBox!.getBoundingSphere(new THREE.Sphere());
    return result;
  }
}
