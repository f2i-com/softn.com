import type { Camera, Material, Scene, ShaderMaterial, Vector2, WebGLRenderer, WebGLRenderTarget } from 'three';
import { BloomPass } from './bloom';
import { cinematic } from './cinema-settings';
import { CinemaGL } from './cinema-webgl';
import { validLens } from './lens';
import { StudioSky } from './studio-sky';
import { drawnSky, skyAngle, SkyDome } from './sky-dome';
import { PlanarReflection, type WaterSurfaces } from './planar-reflection';

type Three = typeof import('three');

/** One linear, mipmapped colour buffer per renderer. Browser SDK and the
 * native worker both use this pass. Pixels never cross the guest boundary. */
export class SceneColorPass {
  private target?: WebGLRenderTarget;
  private bloom?: BloomPass;
  private cinema?: CinemaGL;
  private reflection?: PlanarReflection;
  private readonly water:WaterSurfaces = new Map();
  private readonly sky;
  private dome?:SkyDome;
  private readonly receivers = new Set<ShaderMaterial>();
  private readonly excluded = new Set<Material>();
  private readonly viewport: Vector2;

  constructor(private readonly three: Three, private readonly reserve?: (bytes: number) => boolean,
    private readonly reserveBloom?: (bytes: number) => boolean,
    private readonly reserveMirror?: (bytes: number) => boolean, reserveSky?: (bytes:number)=>boolean) {
    this.viewport = new three.Vector2();
    this.sky=new StudioSky(three,reserveSky);
  }

  private readonly collect = (mat: Material) => {
    if (!mat.visible) return;
    const shader = mat as ShaderMaterial;
    if (shader.isShaderMaterial && shader.defines?.SOFTN_SCENE_COLOR === 1) {
      this.receivers.add(shader);
      this.excluded.add(mat);
    } else if (mat.transparent) this.excluded.add(mat);
  };

  render(renderer: WebGLRenderer, scene: Scene, camera: Camera) {
    const texture = this.sky.prepare(scene);
    const env = scene.userData.softnEnvironment;
    const turned = texture ? skyAngle(scene) : 0;
    const drawn = !!drawnSky(scene);
    const background=scene.background, previous=scene.environment;
    const intensity=scene.environmentIntensity, angle=scene.environmentRotation.y;
    const bgIntensity=scene.backgroundIntensity, bgAngle=scene.backgroundRotation.y;
    try {
      if (texture) {
        scene.environment=texture;
        scene.environmentIntensity=env.intensity;
        scene.environmentRotation.y=turned;
        if (env.background && !drawn) {
          scene.background=texture;
          scene.backgroundIntensity=env.intensity;
          scene.backgroundRotation.y=scene.environmentRotation.y;
        }
      }
      if (drawn) (this.dome ??= new SkyDome(this.three)).begin(scene,camera);
      scene.traverseVisible(obj => {
        if (!obj.layers.test(camera.layers)) return;
        const mesh=obj as import('three').Mesh;
        const material=mesh.material;
        if (!material) return;
        const visit=(mat:Material) => {
          this.collect(mat);
          const shader=mat as ShaderMaterial;
          if (!mat.visible || !shader.isShaderMaterial) return;
          if (shader.defines?.SOFTN_SCENE_LIGHTS === 1) this.sky.bind(shader,texture,turned);
          if ((shader.defines?.SOFTN_WATER === 1 || shader.defines?.SOFTN_MIRROR_AXIS) && mesh.isMesh) {
            const materials=this.water.get(mesh);
            if(materials) materials.push(shader);
            else this.water.set(mesh,[shader]);
            this.excluded.add(mat);
          }
        };
        if (Array.isArray(material)) material.forEach(visit);
        else visit(material);
      });
      if (this.water.size) {
        this.reflection ??= new PlanarReflection(this.three,this.reserveMirror);
        this.reflection.render(renderer,scene,camera,this.water,this.excluded);
      } else if (this.reflection) {
        this.reflection.dispose();
        this.reflection=undefined;
      }
      if (this.receivers.size) this.capture(renderer, scene, camera);
      else if (this.target) this.releaseTarget();
      this.present(renderer,scene,camera);
    } finally {
      if (drawn) this.dome?.end();
      this.receivers.clear();
      this.reflection?.restore();
      this.water.clear();
      this.excluded.clear();
      if (texture) {
        scene.background=background;
        scene.environment=previous;
        scene.environmentIntensity=intensity;
        scene.environmentRotation.y=angle;
        scene.backgroundIntensity=bgIntensity;
        scene.backgroundRotation.y=bgAngle;
      }
    }
  }

  private present(renderer:WebGLRenderer,scene:Scene,camera:Camera) {
    const level = (v:unknown) => typeof v === 'number' && Number.isFinite(v) ? Math.max(0,Math.min(2,v)) : 0;
    const amount = level(scene.userData.softnBloom), ao=level(scene.userData.softnOcclusion);
    const lens=validLens(scene.userData.softnLens) ? scene.userData.softnLens : undefined;
    if (lens && cinematic(lens)) {
      this.dropBloom();
      this.cinema ??= new CinemaGL(this.three,this.reserveBloom);
      if (this.cinema.render(renderer,scene,camera,this.viewport,lens)) return;
    }
    this.cinema?.dispose();
    this.cinema=undefined;
    if (amount || ao || lens) {
      this.bloom ??= new BloomPass(this.three,this.reserveBloom);
      if (this.bloom.render(renderer,scene,camera,amount,this.viewport,ao,lens)) return;
    }
    this.dropBloom();
    renderer.render(scene, camera);
  }

  private dropBloom() {
    this.bloom?.dispose();
    this.bloom = undefined;
  }

  private capture(renderer: WebGLRenderer, scene: Scene, camera: Camera) {
    const { x, y } = renderer.getDrawingBufferSize(this.viewport);
    // Limit the second pass to one megapixel and account conservatively for
    // RGBA8, the mip chain and a 32-bit depth buffer in the worker quota.
    const scale = Math.min(1, 2048 / Math.max(1,x,y), 1024 / Math.sqrt(Math.max(1,x*y)));
    const width = Math.max(1,Math.floor(x*scale)), height = Math.max(1,Math.floor(y*scale));
    const ready = x > 0 && y > 0 && (this.reserve?.(width * height * 12) ?? true);
    if (ready) {
      if (!this.target) {
        this.target = new this.three.WebGLRenderTarget(width, height, {
          minFilter: this.three.LinearMipmapLinearFilter, generateMipmaps: true, depthBuffer: true,
        });
      } else this.target.setSize(width,height);
      const prior = renderer.getRenderTarget(), clear = renderer.autoClear;
      try {
        // Exclude individual materials, preserving opaque children of glass
        // meshes and opaque groups on meshes with multiple materials.
        for (const mat of this.excluded) mat.visible = false;
        renderer.setRenderTarget(this.target);
        renderer.autoClear = true;
        renderer.render(scene,camera);
      } finally {
        for (const mat of this.excluded) mat.visible = true;
        renderer.autoClear = clear;
        renderer.setRenderTarget(prior);
      }
    } else this.releaseTarget();

    for (const mat of this.receivers) {
      // The worker owns these uniforms even if a guest provided other values.
      const u = mat.uniforms;
      (u.softnViewport ??= { value: null }).value = this.viewport;
      (u.softnSceneColor ??= { value: null }).value = this.target?.texture ?? null;
      (u.softnSceneReady ??= { value: 0 }).value = ready ? 1 : 0;
      mat.uniformsNeedUpdate = true;
    }
  }

  dispose() {
    this.sky.dispose();
    this.dome?.dispose();
    this.dome=undefined;
    this.reflection?.dispose();
    this.reflection=undefined;
    this.dropBloom();
    this.cinema?.dispose();
    this.cinema=undefined;
    this.releaseTarget();
  }

  private releaseTarget() {
    this.target?.dispose();
    this.target = undefined;
    this.reserve?.(0);
  }
}
