import { afterEach,describe,expect,it,vi } from 'vitest';
import * as T from 'three';
import * as G from 'three/webgpu';
import { postSettings } from '../src/webgpu-lens';
import { WebGPUPost,composite,compositeFine,reduce } from '../src/webgpu-post';
import { atmosphereShader,atmosphereUniforms,occlusionFade } from '../src/atmosphere';

function postFixture(cached:boolean) {
  vi.stubGlobal('GPUBufferUsage',{UNIFORM:64,COPY_DST:8});
  vi.stubGlobal('GPUTextureUsage',{RENDER_ATTACHMENT:16,TEXTURE_BINDING:4});
  const texture=()=>({width:320,height:160,format:'bgra8unorm',createView:vi.fn(()=>({})),destroy:vi.fn()});
  const colour=texture(),depth=texture(),surface=texture();
  const bind=vi.fn((descriptor:GPUBindGroupDescriptor)=>descriptor);
  const draw=vi.fn();
  const pass={setPipeline:vi.fn(),setBindGroup:vi.fn(),draw,end:vi.fn()};
  const pipeline=()=>({getBindGroupLayout:()=>({})}) as unknown as GPURenderPipeline;
  const cache={render:vi.fn(pipeline)};
  const device={
    createTexture:vi.fn(texture),createBindGroup:bind,createSampler:vi.fn(()=>({})),
    createRenderPipeline:vi.fn(pipeline),createShaderModule:vi.fn(()=>({})),
    createBuffer:vi.fn(()=>({destroy:vi.fn()})),
    createCommandEncoder:()=>({beginRenderPass:()=>pass,finish:vi.fn()}),
    queue:{writeBuffer:vi.fn(),submit:vi.fn()},
  };
  const context={getCurrentTexture:()=>surface} as unknown as GPUCanvasContext;
  const post=new WebGPUPost(G,device as unknown as GPUDevice,context,cached?cache:undefined);
  const renderer={setRenderTarget:vi.fn(),render:vi.fn(),
    backend:{get:(item:unknown)=>({texture:item===post.target.texture?colour:depth})}} as unknown as G.WebGPURenderer;
  const scene=new T.Scene(),camera=new T.PerspectiveCamera();
  const reserve=vi.fn((_slot:string,_bytes:number)=>true);
  const render=()=>post.render(renderer,scene,camera,reserve);
  return {post,surface,scene,device,cache,draw,reserve,render};
}

describe('WebGPU post-processing resources',()=>{
  afterEach(()=>vi.unstubAllGlobals());

  it('keeps bloom entirely dormant until enabled and drops its textures on disable',()=>{
    const {scene,render,draw,device,reserve,post}=postFixture(false);
    scene.userData.softnOcclusion=.5;
    render();
    expect(reserve).toHaveBeenLastCalledWith('gpu-post',320*160*12);
    expect(draw).toHaveBeenCalledOnce();
    expect(device.createRenderPipeline).toHaveBeenCalledOnce();
    expect(device.createShaderModule).toHaveBeenCalledWith({code:composite});
    expect(device.createTexture).not.toHaveBeenCalled();
    const bindings=Array.from(device.createBindGroup.mock.calls[0][0].entries);
    for(const entry of bindings.slice(3,7))expect(entry.resource).toBe(bindings[1].resource);
    scene.userData.softnBloom=.5;
    render();
    expect(reserve).toHaveBeenLastCalledWith('gpu-post',320*160*12+8*(160*80+80*40+40*20+20*10));
    expect(device.createShaderModule).toHaveBeenCalledTimes(2);
    expect(device.createRenderPipeline).toHaveBeenCalledTimes(3);
    expect(device.createTexture).toHaveBeenCalledTimes(4);
    render();
    expect(draw).toHaveBeenCalledTimes(11);
    expect(device.createBindGroup).toHaveBeenCalledTimes(6);
    scene.userData.softnBloom=0;
    render();
    expect(draw).toHaveBeenCalledTimes(12);
    expect(reserve).toHaveBeenLastCalledWith('gpu-post',320*160*12);
    post.dispose();
    for(const {value} of device.createTexture.mock.results) {
      expect(value.createView).toHaveBeenCalledOnce();
      expect(value.destroy).toHaveBeenCalledOnce();
    }
  });

  it('uses cached pipelines for active variants only and rebinds a changed surface format',()=>{
    const {scene,surface,render,device,cache,post}=postFixture(true);
    render();
    render();
    expect(cache.render).toHaveBeenCalledOnce();
    expect(cache.render).toHaveBeenCalledWith('present','bgra8unorm',composite);
    scene.userData.softnLens={mist:.1};
    render();
    expect(cache.render).toHaveBeenLastCalledWith('lens','bgra8unorm',composite);
    scene.userData.softnBloom=1;
    render();
    expect(cache.render).toHaveBeenCalledWith('extract','rgba16float',reduce);
    expect(cache.render).toHaveBeenCalledWith('reduce','rgba16float',reduce);
    surface.format='rgba8unorm';
    render();
    expect(cache.render).toHaveBeenCalledTimes(5);
    expect(cache.render).toHaveBeenLastCalledWith('lens','rgba8unorm',composite);
    expect(device.createShaderModule).not.toHaveBeenCalled();
    expect(device.createRenderPipeline).not.toHaveBeenCalled();
    post.dispose();
  });

  it('reads depth from a multisampled target for fine edges and returns to one sample',()=>{
    const {scene,render,cache,reserve,post}=postFixture(true);
    scene.userData.softnLens={filmic:true};
    render();
    const single=post.target,release=vi.fn();
    single.addEventListener('dispose',release);
    scene.userData.softnLens={filmic:true,edges:'fine'};
    render();
    expect(release).toHaveBeenCalledOnce();
    expect(post.target.samples).toBe(4);
    expect(post.target.depthTexture).toBeTruthy();
    // Resolved colour, four colours and four depths.
    expect(reserve).toHaveBeenLastCalledWith('gpu-post',320*160*(8+4*8+4*4));
    expect(cache.render).toHaveBeenLastCalledWith('presentFine','bgra8unorm',compositeFine);
    scene.userData.softnLens.mist=.1;
    render();
    expect(cache.render).toHaveBeenLastCalledWith('lensFine','bgra8unorm',compositeFine);
    expect(compositeFine).toContain('texture_depth_multisampled_2d');
    expect(composite).not.toContain('multisampled');
    reserve.mockImplementation((_slot,bytes)=>bytes<=320*160*12);
    render();
    expect(post.target.samples).toBe(0);
    expect(cache.render).toHaveBeenLastCalledWith('lens','bgra8unorm',composite);
    reserve.mockImplementation(()=>false);
    expect(render).toThrow('Graphics memory limit');
    post.dispose();
  });

  it('releases inactive targets and rebuilds their bindings on a same-size resume',()=>{
    const {scene,render,device,cache,post}=postFixture(true);
    scene.userData.softnBloom=1;
    expect(post.suspend()).toBe(false);
    render();
    const release=vi.fn();
    post.target.addEventListener('dispose',release);
    expect(post.suspend()).toBe(true);
    expect(post.suspend()).toBe(false);
    expect(release).toHaveBeenCalledOnce();
    for(const {value} of device.createTexture.mock.results)expect(value.destroy).toHaveBeenCalledOnce();
    render();
    expect(cache.render).toHaveBeenCalledTimes(3);
    expect(device.createBindGroup).toHaveBeenCalledTimes(10);
    expect(device.createTexture).toHaveBeenCalledTimes(8);
    post.dispose();
    expect(release).toHaveBeenCalledTimes(2);
    for(const {value} of device.createTexture.mock.results)expect(value.destroy).toHaveBeenCalledOnce();
  });
});

describe('WebGPU composite uniforms',()=>{
  it('fades undersampled contact shadows on both backends without fading nearby or orthographic surfaces',()=>{
    const scene=new T.Scene();
    const lens={occlusionRadius:.72};
    scene.userData.softnLens=lens;
    const gl=atmosphereUniforms(T),gpu=postSettings(G);
    for(const shader of [atmosphereShader,composite]){
      expect(shader).toContain('fade='+occlusionFade);
      expect(shader).toContain('return mix(1.');
      expect(shader.indexOf('if(fade<=0.)')).toBeGreaterThan(shader.indexOf(occlusionFade));
    }
    expect(occlusionFade).toBe('smoothstep(3.,6.,projectedRadius)');
    const perspective=new T.PerspectiveCamera(55,16/9,.05,500);
    const ortho=new T.OrthographicCamera(-32,32,18,-18,.05,500);
    for(const camera of [perspective,ortho]){
      gl.update(lens,scene,camera);
      camera.coordinateSystem=T.WebGPUCoordinateSystem;
      camera.updateProjectionMatrix();
      gpu.update(scene,camera,1280,720);
      const m=gpu.values.subarray(48,64);
      const reach=gpu.values[14],height=gpu.values[13];
      for(const z of [10,110,220]){
        const glRadius=.5*720*new T.Vector3(0,gl.uniforms.reach.value,-z)
          .applyMatrix4(gl.uniforms.toClip.value).y;
        const gpuRadius=.5*reach*height*m[5]/(m[15]-z*m[11]);
        expect(gpuRadius).toBeCloseTo(glRadius,4);
        const weight=T.MathUtils.smoothstep(gpuRadius,3,6);
        if(camera===ortho||z===10)expect(weight).toBe(1);
        else if(z===220)expect(weight).toBe(0);
        else expect(weight).toBeCloseTo(.5,1);
      }
    }
  });

  it('reconstructs camera depth for both projections and updates world-space matrices',()=>{
    const scene=new T.Scene();
    const {values,update}=postSettings(G);
    for(const camera of [new T.PerspectiveCamera(64,1.6,.05,100),new T.OrthographicCamera(-3,4,2,-1,.05,100)]){
      camera.coordinateSystem=T.WebGPUCoordinateSystem;
      camera.position.set(4,3,8);
      camera.lookAt(0,.8,1);
      camera.updateProjectionMatrix();
      camera.updateMatrixWorld();
      update(scene,camera,800,500);
      const clip=new T.Matrix4().fromArray(values,48);
      const unproject=new T.Matrix4().fromArray(values,32);
      const world=new T.Matrix4().fromArray(values,64);
      const point=new T.Vector3(.7,-.8,-5);
      const projected=point.clone().applyMatrix4(clip);
      expect(projected.z).toBeGreaterThan(0);
      expect(projected.z).toBeLessThan(1);
      const [a,b,c,d]=values.subarray(8,12);
      expect(-(a*projected.z+b)/(c*projected.z+d)).toBeCloseTo(5,3);
      const reconstructed=projected.applyMatrix4(unproject).applyMatrix4(world);
      expect(reconstructed.distanceTo(point.applyMatrix4(camera.matrixWorld))).toBeLessThan(.0001);
    }
  });

  it('packs floor height zero, aperture, haze and grading, then resets neutral controls on the next frame',()=>{
    const scene=new T.Scene(),camera=new T.PerspectiveCamera();
    const {values,update}=postSettings(G);
    scene.userData.softnFast=true;
    scene.userData.softnLens={
      exposure:2,filmic:true,antialias:true,vignette:.5,occlusionRadius:1.25,
      aperture:16,focusDistance:4,focusRange:.25,reflections:.75,reflectionHeight:0,
      mist:.125,mistHeight:-1,mistColor:'#80ff00',mistFalloff:2,mistDistance:55,
    };
    scene.userData.softnBloom=1.5;
    scene.userData.softnOcclusion=.5;
    update(scene,camera,960,540);
    expect(values.byteLength).toBe(464);
    expect(Array.from(values.slice(0,8))).toEqual([4,1,1,0,1.5,.5,.5,3]);
    expect(Array.from(values.slice(12,28))).toEqual([
      960,540,1.25,camera.far,4,.25,8,1,.75,14,0,1,.125,-1,2,55,
    ]);
    expect(values[28]).toBeCloseTo(.21586,4); // sRGB to linear colour
    expect(Array.from(values.slice(29,32))).toEqual([1,0,0]);
    scene.userData={};
    update(scene,camera,1280,720);
    expect(Array.from(values.slice(0,8))).toEqual([1,1,1,0,0,0,0,0]);
    expect(Array.from(values.slice(16,25))).toEqual([10,.5,0,0,0,14,0,0,0]);
  });

  it('packs one kind of edge smoothing beside the filmic flag',()=>{
    const scene=new T.Scene(),camera=new T.PerspectiveCamera();
    const {values,update}=postSettings(G);
    const flags=(lens:object,samples=0)=>{
      scene.userData.softnLens=lens;
      update(scene,camera,640,360,samples);
      return values[7];
    };
    expect(flags({antialias:true})).toBe(2);
    expect(flags({edges:'fast'})).toBe(4);
    expect(flags({edges:'fast',antialias:true,filmic:true})).toBe(5);
    expect(flags({edges:'fine',filmic:true},4)).toBe(1);
    expect(flags({edges:'fine',filmic:true})).toBe(5);
    // The shader reads the filmic flag this way with every kind.
    for(const n of [1,3,5])expect(n*.5%1).toBeGreaterThan(.25);
    for(const n of [0,2,4])expect(n*.5%1).toBeLessThan(.25);
  });

  it('matches the WebGPU light constructors, visibility, falloff and three-emitter budget',()=>{
    const scene=new T.Scene(),camera=new T.PerspectiveCamera();
    const {values,update}=postSettings(G);
    const spot=new G.SpotLight(0xff0000,20,6,Math.PI/3,.5);
    spot.position.set(0,4,0);
    const hidden=new G.PointLight();
    hidden.visible=false;
    const last=new G.PointLight();
    last.position.set(10,10,10);
    scene.add(hidden,spot,new G.PointLight(),new G.PointLight(),last);
    scene.updateMatrixWorld();
    scene.userData.softnLens={mist:.15,scattering:2};
    update(scene,camera,640,360);
    expect(values[31]).toBe(3);
    expect(Array.from(values.slice(80,84))).toEqual([0,4,0,6]);
    expect(Array.from(values.slice(88,92))).toEqual([0,0,0,1000]);
    expect(values[92]).toBeCloseTo(20*2*.18);
    expect(values[95]).toBeCloseTo(Math.cos(Math.PI/6));
    expect(Array.from(values.slice(104,108))).toEqual([0,-1,0,.5]);
    expect(values[111]).toBe(-2); // point light, no cone
    scene.userData.softnLens.scattering=0;
    update(scene,camera,640,360);
    expect(values[31]).toBe(0);
  });
});
