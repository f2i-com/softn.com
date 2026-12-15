import type { BufferAttribute, BufferGeometry } from 'three';

// A freshly replaced attribute can have version zero too. Keep the original
// identities for the life of this geometry, including editor resyncs. A shared
// sphere or box only needs to be checked once per synchronous draw-list pass.
const originals=new WeakMap<BufferGeometry,PrimitiveSource>();

export function primitiveSource(geometry:BufferGeometry) {
  let source=originals.get(geometry);
  if(!source)originals.set(geometry,source=new PrimitiveSource(geometry));
  return source;
}

class PrimitiveSource {
  private readonly position:BufferAttribute;
  private readonly normal:BufferAttribute;
  private readonly uv:BufferAttribute;
  private readonly index:BufferAttribute|null;
  private readonly arrays;
  private pass?:object;
  private valid=false;

  constructor(private geometry:BufferGeometry) {
    const {attributes,index}=geometry;
    this.position=attributes.position as BufferAttribute;
    this.normal=attributes.normal as BufferAttribute;
    this.uv=attributes.uv as BufferAttribute;
    this.index=index;
    this.arrays=[this.position?.array,this.normal?.array,this.uv?.array,index?.array];
  }

  unchanged(pass?:object) {
    if(pass && this.pass===pass)return this.valid;
    this.pass=pass;
    const {attributes:a,index,drawRange}=this.geometry;
    return this.valid=a.position===this.position && a.normal===this.normal && a.uv===this.uv &&
      index===this.index && this.position?.version===0 && this.normal?.version===0 &&
      this.uv?.version===0 && index?.version===0 && this.position.array===this.arrays[0] &&
      this.normal.array===this.arrays[1] && this.uv.array===this.arrays[2] &&
      index.array===this.arrays[3] && drawRange.start===0 && drawRange.count===Infinity;
  }
}
