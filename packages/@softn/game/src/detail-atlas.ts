import * as THREE from 'three';

function stream(geometry:THREE.BufferGeometry,name:string,width:number) {
  const attribute=geometry.attributes[name];
  if(!(attribute instanceof THREE.BufferAttribute) || !(attribute.array instanceof Float32Array) ||
     attribute.normalized || attribute.itemSize!==width || !Number.isInteger(attribute.count) ||
     attribute.count<1 || attribute.array.length!==attribute.count*width)
    throw new RangeError('Invalid detail atlas attribute '+name);
  return attribute.array;
}

function level(geometry:THREE.BufferGeometry) {
  const position=stream(geometry,'position',3);
  const normal=stream(geometry,'normal',3);
  const uv=stream(geometry,'uv',2);
  const vertices=position.length/3;
  const {index,drawRange}=geometry;
  if(normal.length!==position.length || uv.length!==vertices*2 || !index ||
     !(index.array instanceof Uint16Array || index.array instanceof Uint32Array) ||
     index.itemSize!==1 || index.normalized || index.count!==index.array.length ||
     !index.count || index.count%3 || drawRange.start!==0 || !(drawRange.count>=index.count))
    throw new RangeError('Expected a complete indexed detail level');
  return {position,normal,uv,vertices,indices:index.array};
}

/** One vertex and index allocation for three opaque primitive draws. Three
 * uses the near range for ordinary draws and picks. Indirect draws can use
 * any of the three groups without replacing the geometry or its bindings. */
export function detailAtlas(source:THREE.BufferGeometry,medium:THREE.BufferGeometry,far:THREE.BufferGeometry):THREE.BufferGeometry {
  const levels=[level(source),level(medium),level(far)];
  const vertices=levels[0].vertices+levels[1].vertices+levels[2].vertices;
  const count=levels[0].indices.length+levels[1].indices.length+levels[2].indices.length;
  if(vertices>0xffffffff || count>0xffffffff)throw new RangeError('Detail atlas exceeds indexed draw limits');
  const position=new Float32Array(vertices*3);
  const normal=new Float32Array(vertices*3);
  const uv=new Float32Array(vertices*2);
  // As in Three, leave 0xffff available for primitive restart.
  const indices=vertices>0xffff ? new Uint32Array(count) : new Uint16Array(count);
  const atlas=new THREE.BufferGeometry();
  let base=0,start=0;
  for(let i=0;i<levels.length;i++) {
    const part=levels[i],input=part.indices;
    position.set(part.position,base*3);
    normal.set(part.normal,base*3);
    uv.set(part.uv,base*2);
    // The near draw needs no rebasing. Validate and copy it in bulk, with
    // a bounded argument count even for a larger custom input.
    if(base===0 && input.length<=4096) {
      if(Math.max(...input)>=part.vertices)throw new RangeError('Detail atlas index outside its level');
      indices.set(input);
    } else for(let j=0;j<input.length;j++) {
      const index=input[j];
      if(index>=part.vertices)throw new RangeError('Detail atlas index outside its level');
      indices[start+j]=base+index;
    }
    atlas.addGroup(start,input.length,i);
    start+=input.length;
    base+=part.vertices;
  }
  atlas.setAttribute('position',new THREE.BufferAttribute(position,3));
  atlas.setAttribute('normal',new THREE.BufferAttribute(normal,3));
  atlas.setAttribute('uv',new THREE.BufferAttribute(uv,2));
  atlas.setIndex(new THREE.BufferAttribute(indices,1));
  atlas.setDrawRange(0,levels[0].indices.length);
  return atlas;
}
