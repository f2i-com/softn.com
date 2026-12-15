import * as THREE from 'three';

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

  private enqueue(mesh:THREE.Mesh,shared:boolean,detach:boolean) {
    if(this.pending>=256 || mesh.children.length || Array.isArray(mesh.material) ||
        !(mesh.material as THREE.MeshStandardMaterial).isMeshStandardMaterial)return false;
    const geometry=shared ? undefined : mesh.geometry;
    const batch=mesh as THREE.InstancedMesh;
    let bytes=geometry ? bufferBytes(geometry) : 0;
    if(batch.isInstancedMesh)bytes+=batch.instanceMatrix.array.byteLength+(batch.instanceColor?.array.byteLength ?? 0);
    if(this.bytes+bytes>4*1024*1024)return false;
    if(detach)mesh.removeFromParent();
    this.queue.push({mesh,geometry,material:mesh.material,bytes});
    this.bytes+=bytes;
    return true;
  }

  defer(mesh:THREE.Mesh,shared:boolean) {
    return this.enqueue(mesh,shared,true);
  }

  // Streamed cells are attached in a contiguous run. Three.remove searches
  // and shifts the same child list once per object. Only splice a whole run
  // when every release can be deferred and no removal callback can observe
  // the intermediate scene. Edited or reparented cells take the normal path.
  deferCell(scene:THREE.Scene,nodes:readonly {id:string}[],objects:Map<string,THREE.Object3D>,
    shared:(geometry:THREE.BufferGeometry)=>boolean) {
    const prototype=THREE.Object3D.prototype;
    if(nodes.length<4 || this.pending+nodes.length>256 ||
       scene.remove!==prototype.remove || observesRemoval(scene,'childremoved'))return false;
    const first=objects.get(nodes[0].id);
    if(!first)return false;
    const start=scene.children.indexOf(first);
    if(start<0 || start+nodes.length>scene.children.length)return false;
    const pending=this.pending,bytes=this.bytes;
    for(let i=0;i<nodes.length;i++) {
      const mesh=scene.children[start+i];
      if(mesh!==objects.get(nodes[i].id) || mesh.parent!==scene || !(mesh instanceof THREE.Mesh) ||
         mesh.removeFromParent!==prototype.removeFromParent || observesRemoval(mesh,'removed') ||
         !this.enqueue(mesh,shared(mesh.geometry),false)) {
        this.queue.length=pending;
        this.bytes=bytes;
        return false;
      }
    }
    for(const mesh of scene.children.splice(start,nodes.length))mesh.parent=null;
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

function observesRemoval(object:THREE.Object3D,event:string) {
  // EventDispatcher.hasEventListener requires a particular listener.
  const listeners=(object as {_listeners?:Record<string,unknown[]>})._listeners;
  return object.dispatchEvent!==THREE.Object3D.prototype.dispatchEvent || !!listeners?.[event]?.length;
}
