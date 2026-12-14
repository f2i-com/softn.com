import type { BufferGeometry, Camera, InstancedMesh, Material, Object3D, Points, RenderTarget, Scene, ShaderMaterial } from 'three';
import type { WebGPURenderer } from 'three/webgpu';
import type { WebGPUMaterials } from './webgpu-materials';
import type { WebGPUUploads } from './webgpu-uploads';

// The staged Three r170 worker exposes just the single-object portion of
// compileAsync. Older cached vendors can keep using normal on-demand draws.
type Renderer = WebGPURenderer & {
  softnPrepareObject?(object:Object3D, scene:Scene, camera:Camera, target?:RenderTarget):Promise<void>;
};

function candidate(obj:Object3D):Material|undefined {
  if(obj.visible || obj.children.length)return;
  const mesh=obj as InstancedMesh;
  const material=mesh.material as ShaderMaterial;
  if(!material?.visible || Array.isArray(material))return;
  if(mesh.isInstancedMesh && mesh.count===0 && mesh.instanceColor && mesh.instanceMatrix.count<=64 &&
      (material as Material & {isMeshStandardMaterial?:boolean}).isMeshStandardMaterial)return material;
  if((obj as Points).isPoints && material.isShaderMaterial && material.defines?.BURST===1)return material;
}

/** Work on one dormant draw at a time between ZIPP frames. No speculative
 * draw calls, second canvas or device, and no strong queue of unloaded cells. */
export class WebGPUPreparation {
  private seen=new WeakMap<Object3D,{
    material:Material;version:number;geometry:BufferGeometry;
    matrix:InstancedMesh['instanceMatrix'];colour:InstancedMesh['instanceColor'];
  }>();
  private cursor=0;
  private busy=false;
  private stopped=false;
  private timer?:ReturnType<typeof setTimeout>;
  private scene?:Scene;
  private camera?:Camera;
  private target?:RenderTarget;

  constructor(private renderer:Renderer,private materials:WebGPUMaterials,private uploads?:Pick<WebGPUUploads,'stage'>) {}

  schedule(scene:Scene,camera:Camera,target?:RenderTarget) {
    if(this.stopped)return;
    if(this.scene!==scene || this.camera!==camera || this.target!==target){
      this.seen=new WeakMap();
      this.cursor=0;
    }
    this.scene=scene;
    this.camera=camera;
    this.target=target;
    if(this.busy || !this.renderer.softnPrepareObject || !scene.userData.softnPrepare)return;
    const children=scene.children;
    // Bound the scan even when thousands of meshes are already warm.
    for(let i=0;i<Math.min(children.length,64);i++){
      if(this.cursor>=children.length)this.cursor=0;
      const obj=children[this.cursor++];
      const material=candidate(obj);
      if(!material)continue;
      const previous=this.seen.get(obj),mesh=obj as InstancedMesh;
      if(previous?.material===material && previous.version===material.version &&
        previous.geometry===mesh.geometry && previous.matrix===mesh.instanceMatrix && previous.colour===mesh.instanceColor)continue;
      this.busy=true;
      this.timer=setTimeout(()=>{
        this.timer=undefined;
        void this.run(scene,camera,target,obj,material).finally(()=>{this.busy=false;});
      },0);
      break;
    }
  }

  private async run(scene:Scene,camera:Camera,target:RenderTarget|undefined,obj:Object3D,material:Material,uploaded?:BufferGeometry):Promise<void>{
    if(this.stopped || this.scene!==scene || this.camera!==camera || this.target!==target ||
        obj.parent!==scene || !scene.userData.softnPrepare || candidate(obj)!==material)return;
    try {
      let pipeline:Promise<void>|undefined, upload:Promise<void>|undefined;
      // Cache the canonical streams, not the transient particle adapter.
      const mesh=obj as InstancedMesh;
      const {geometry,instanceMatrix:matrix,instanceColor:colour}=mesh;
      let staged:BufferGeometry|undefined;
      // The particle adapter traverses visible children. Restore the canonical
      // mirrored object before yielding, even if a device request is pending.
      obj.visible=true;
      try {
        if(!this.materials.begin(obj))return;
        obj.visible=false;
        // The adapted geometry can be a dedicated WebGPU particle quad.
        // Stage it before shader preparation tries to allocate all buffers.
        staged=mesh.geometry;
        if(uploaded && uploaded!==staged)return;
        if(!uploaded)upload=this.uploads?.stage(staged);
        if(!upload) {
          this.seen.set(obj,{material,version:material.version,geometry,matrix,colour});
          pipeline=this.renderer.softnPrepareObject!(obj,scene,camera,target);
        }
      } finally {
        this.materials.end();
        obj.visible=false;
      }
      if(upload) {
        await upload;
        return this.run(scene,camera,target,obj,material,staged);
      }
      await pipeline;
    } catch {
      // A rejected speculative compilation is retried synchronously at draw.
      // The regular WebGPU device-loss/error handler still owns fallback.
    }
  }

  dispose() {
    this.stopped=true;
    if(this.timer!==undefined)clearTimeout(this.timer);
    this.scene=this.camera=this.target=undefined;
    this.seen=new WeakMap();
  }
}
