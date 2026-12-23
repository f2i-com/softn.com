import type { Camera, RawShaderMaterial, Scene, ShaderMaterial, Texture, Vector2, WebGLRenderer, WebGLRenderTarget } from 'three';
import { CinemaFrame } from './cinema';
import { cinemaSource } from './cinema-dialect';
import { cinemaLibrary, cinemaPasses, encode, rows, type CinemaPassName } from './cinema-shaders';
import { cinemaSize, CinemaSurfaces, glSurfaces } from './cinema-surfaces';
import type { GameLens } from './lens';

type Three=typeof import('three');

/** The cinematic pipeline on WebGL 2. The passes are those of WebGPU. */
export class CinemaGL {
  private readonly frame;
  private readonly surfaces;
  private readonly main;
  private readonly surface;
  private readonly work:WebGLRenderTarget[];
  private readonly tiles;
  private readonly glow;
  private readonly eye;
  private readonly materials=new Map<CinemaPassName,ShaderMaterial>();
  private readonly world;
  private readonly camera;
  private readonly quad;
  private readonly size;
  private readonly tint;
  private readonly blank;
  private readonly lit;
  private readonly shared;
  private turn=0;

  constructor(private readonly three:Three,private readonly reserve?:(bytes:number)=>boolean) {
    const T=three;
    this.frame=new CinemaFrame(T,false);
    const half=(options={})=>new T.WebGLRenderTarget(1,1,{type:T.HalfFloatType,depthBuffer:false,...options});
    this.main=half({depthBuffer:true});
    this.main.depthTexture=new T.DepthTexture(1,1,T.UnsignedIntType);
    this.surface=new T.WebGLRenderTarget(1,1,{type:T.FloatType,minFilter:T.NearestFilter,magFilter:T.NearestFilter});
    // Two pictures of history that take turns, and one to work in.
    this.work=[half(),half(),half()];
    this.tiles=half({minFilter:T.NearestFilter,magFilter:T.NearestFilter});
    this.glow=[half(),half(),half(),half()];
    this.eye=[half(),half()];
    this.shared={steady:{value:this.frame.steady},earlier:{value:this.frame.earlier},
      depths:{value:this.main.depthTexture as unknown},depthTerms:{value:new T.Vector4() as unknown}};
    this.surfaces=new CinemaSurfaces(T,glSurfaces(T,this.shared));
    this.world=new T.Scene();
    this.camera=new T.OrthographicCamera(-1,1,1,-1,0,1);
    this.quad=new T.Mesh(new T.PlaneGeometry(2,2),undefined as unknown as RawShaderMaterial);
    this.quad.frustumCulled=false;
    this.world.add(this.quad);
    this.size=new T.Vector2();
    this.tint=new T.Color();
    const pixel=(...data:number[])=>{
      const texture=new T.DataTexture(new Uint8Array(data),1,1);
      texture.needsUpdate=true;
      return texture;
    };
    this.blank=pixel(0,0,0,0);
    this.lit=pixel(255,255,255,255);
  }

  private material(name:CinemaPassName) {
    let material=this.materials.get(name);
    if(!material) {
      const T=this.three;
      const pass=cinemaPasses.find(p=>p.name===name)!;
      const {vertex,glsl}=cinemaSource(pass,cinemaLibrary,name==='finish' ? encode : undefined);
      material=new T.ShaderMaterial({glslVersion:T.GLSL3,vertexShader:vertex,fragmentShader:glsl,
        depthTest:false,depthWrite:false,blending:T.NoBlending,
        uniforms:{frame:{value:this.frame.values},...Object.fromEntries(pass.textures.map(t=>[t.name+'Map',{value:null}]))}});
      this.materials.set(name,material);
    }
    return material;
  }

  private run(renderer:WebGLRenderer,name:CinemaPassName,target:WebGLRenderTarget|null,textures:Record<string,Texture>) {
    const material=this.material(name);
    for(const [key,texture] of Object.entries(textures))material.uniforms[key+'Map'].value=texture;
    material.uniformsNeedUpdate=true;
    this.quad.material=material as RawShaderMaterial;
    renderer.setRenderTarget(target);
    renderer.render(this.world,this.camera);
  }

  render(renderer:WebGLRenderer,scene:Scene,camera:Camera,viewport:Vector2,lens:GameLens) {
    const {x,y}=renderer.getDrawingBufferSize(this.size);
    if(x<1 || y<1 || !renderer.extensions.has('EXT_color_buffer_float'))return false;
    const fit=cinemaSize(x,y,lens,scene.userData.softnFast===true,this.reserve);
    if(!fit)return false;
    const {w,h}=fit, {frame}=this;
    for(const target of [this.main,this.surface,...this.work])target.setSize(w,h);
    this.tiles.setSize(Math.ceil(w/16),Math.ceil(h/16));
    this.glow.forEach((level,i)=>level.setSize(Math.max(1,w>>i+1),Math.max(1,h>>i+1)));
    const prior=renderer.getRenderTarget(), clear=renderer.autoClear;
    const shadows=renderer.shadowMap.autoUpdate, alpha=renderer.getClearAlpha();
    renderer.getClearColor(this.tint);
    viewport.set(w,h);
    frame.begin(camera,lens,w,h,performance.now());
    try {
      renderer.autoClear=true;
      renderer.setRenderTarget(this.main);
      renderer.render(scene,camera);
      const sun=frame.fill(scene,camera,lens,h);
      const v=frame.values;
      (this.shared.depthTerms.value as import('three').Vector4).fromArray(v,rows.depth*4);
      // The sun's shadow map belongs to the scene. Nothing here may redraw it.
      renderer.shadowMap.autoUpdate=false;
      renderer.setClearColor(0,0);
      const moving=lens.edges==='temporal' || lens.edges==='fine' || !!lens.motionBlur;
      const drawn=this.surfaces.begin(scene,camera,moving,!!lens.reflections,frame.cut);
      renderer.setRenderTarget(this.surface);
      if(drawn)renderer.render(this.surfaces.scene,camera);
      else renderer.clear();

      const depth=this.main.depthTexture!, surface=this.surface.texture;
      let picture=this.main.texture;
      const contact=v[rows.contact*4]>0 || v[rows.contact*4+2]>0;
      if(contact || lens.reflections || lens.mist) {
        this.run(renderer,'lit',this.work[2],{source:picture,depth,surface,shadow:sun?.shadow.map?.texture ?? this.lit});
        picture=this.work[2].texture;
      }
      if(v[rows.state*4]>0) {
        const [now,then]=this.turn ? [this.work[0],this.work[1]] : [this.work[1],this.work[0]];
        this.turn^=1;
        this.run(renderer,'temporal',now,{source:picture,depth,surface,history:then.texture});
        picture=now.texture;
      }
      const smear=v[rows.motion*4]>0;
      if(smear || lens.aperture) {
        if(smear)this.run(renderer,'tiles',this.tiles,{depth,surface});
        // The picture before this pass is in the history or the main target.
        // Without the temporal filter the lit one may be in the way.
        const target=picture===this.work[2].texture ? this.work[0] : this.work[2];
        this.run(renderer,'camera',target,{source:picture,depth,surface,tiles:smear ? this.tiles.texture : this.blank});
        picture=target.texture;
      }
      const bloom=v[rows.detail*4+1]>0;
      if(bloom)this.glow.forEach((level,i)=>this.run(renderer,i ? 'reduce' : 'extract',level,
        {source:i ? this.glow[i-1].texture : picture}));
      if(lens.autoExposure) {
        this.eye.reverse();
        this.run(renderer,'exposure',this.eye[0],{source:picture,history:this.eye[1].texture});
      }
      const glow=(i:number)=>bloom ? this.glow[i].texture : this.blank;
      this.run(renderer,'finish',prior as WebGLRenderTarget|null,{source:picture,nearGlow:glow(0),midGlow:glow(1),
        farGlow:glow(2),halo:glow(3),exposure:this.eye[0].texture});
      this.surfaces.end();
      frame.finish();
    } finally {
      frame.end(camera);
      renderer.shadowMap.autoUpdate=shadows;
      renderer.setClearColor(this.tint,alpha);
      renderer.autoClear=clear;
      if(renderer.getRenderTarget()!==prior)renderer.setRenderTarget(prior);
    }
    return true;
  }

  dispose() {
    for(const target of [this.main,this.surface,this.tiles,...this.work,...this.glow,...this.eye])target.dispose();
    this.main.depthTexture?.dispose();
    for(const material of this.materials.values())material.dispose();
    this.surfaces.dispose();
    this.quad.geometry.dispose();
    this.blank.dispose();
    this.lit.dispose();
    this.reserve?.(0);
  }
}
