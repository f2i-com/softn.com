import type * as THREE from 'three';

// The scene drops references by node ID immediately. Release only the old
// resource identities here: a new copy may already occupy the same cell.
interface RetiredMesh {
  mesh:THREE.Mesh;
  geometry?:THREE.BufferGeometry;
  material:THREE.Material;
  bytes:number;
}

export function bufferBytes(geometry:THREE.BufferGeometry) {
  let bytes=geometry.index?.array.byteLength ?? 0;
  for(const attribute of Object.values(geometry.attributes))bytes+=attribute.array.byteLength;
  return bytes;
}

/** Bounded FIFO for detached static meshes and their private instance
 * buffers. Each dispose event also queues native renderer cleanup in ZIPP. */
export class MeshDisposals {
  private readonly queue:RetiredMesh[]=[];
  private bytes=0;

  get pending(){return this.queue.length;}

  defer(mesh:THREE.Mesh,shared:boolean) {
    if(this.pending>=256 || mesh.children.length || Array.isArray(mesh.material) ||
        !(mesh.material as THREE.MeshStandardMaterial).isMeshStandardMaterial)return false;
    const geometry=shared ? undefined : mesh.geometry;
    const batch=mesh as THREE.InstancedMesh;
    let bytes=geometry ? bufferBytes(geometry) : 0;
    if(batch.isInstancedMesh)bytes+=batch.instanceMatrix.array.byteLength+(batch.instanceColor?.array.byteLength ?? 0);
    if(this.bytes+bytes>4*1024*1024)return false;
    mesh.removeFromParent();
    this.queue.push({mesh,geometry,material:mesh.material,bytes});
    this.bytes+=bytes;
    return true;
  }

  drain(all=false,deadline=Infinity) {
    if(!this.pending)return;
    const end=all ? Infinity : Math.min(deadline,performance.now()+1);
    let count=0;
    do {
      const {mesh,geometry,material,bytes}=this.queue.shift()!;
      this.bytes-=bytes;
      if((mesh as THREE.InstancedMesh).isInstancedMesh)(mesh as THREE.InstancedMesh).dispose();
      else if(mesh.userData.softnStreamed)
        (mesh as unknown as THREE.EventDispatcher<{dispose:object}>).dispatchEvent({type:'dispose'});
      geometry?.dispose();
      material.dispose();
    }while(this.pending && (all || (++count<16 && performance.now()<end)));
  }
}
