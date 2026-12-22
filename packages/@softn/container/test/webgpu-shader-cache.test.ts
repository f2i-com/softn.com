import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { filterVariants, StudioShaderPlans, type ShaderPlan, type ShaderVariant } from '../src/studio-shader-plans';
import { WebGPUShaderCache } from '../src/webgpu-shader-cache';
import { composite, compositeFine, reduce } from '../src/webgpu-post';

function fixture(known:ShaderVariant[]=[]) {
  const gpu={
    createShaderModule:vi.fn((spec:GPUShaderModuleDescriptor)=>({spec})),
    createBindGroupLayout:vi.fn(()=>({group:true})),
    createPipelineLayout:vi.fn((spec:GPUPipelineLayoutDescriptor)=>spec),
    createRenderPipeline:vi.fn((spec:GPURenderPipelineDescriptor)=>({spec,warm:false})),
    createRenderPipelineAsync:vi.fn(async(spec:GPURenderPipelineDescriptor)=>({spec,warm:true})),
    createComputePipeline:vi.fn((spec:GPUComputePipelineDescriptor)=>({spec,warm:false})),
    createComputePipelineAsync:vi.fn(async(spec:GPUComputePipelineDescriptor)=>({spec,warm:true})),
  };
  const plan={read:vi.fn(async()=>known),write:vi.fn(),close:vi.fn()};
  const start=(store?:ShaderPlan)=>new WebGPUShaderCache(gpu as unknown as GPUDevice,'bgra8unorm',store);
  return {gpu,plan,start};
}

describe('WebGPU shader plans',()=>{
  beforeEach(()=>{
    vi.useFakeTimers();
    vi.stubGlobal('GPUShaderStage',{COMPUTE:4});
  });
  afterEach(()=>{vi.useRealTimers();vi.unstubAllGlobals();});

  it('records only variants actually used and batches the persistence writes',async()=>{
    const {plan,start}=fixture(['lens']);
    const cache=start(plan);
    await vi.runAllTimersAsync();
    expect(plan.write).not.toHaveBeenCalled();
    cache.render('present','bgra8unorm',composite);
    cache.render('extract','rgba16float',reduce);
    cache.render('reduce','rgba16float',reduce);
    await vi.runAllTimersAsync();
    expect(plan.write.mock.calls).toEqual([[['present','extract','reduce']]]);
    cache.cloth();
    cache.dispose();
    expect(plan.write).toHaveBeenLastCalledWith(['present','extract','reduce','cloth']);
    expect(plan.close).toHaveBeenCalledOnce();
  });

  it('uses asynchronously compiled variants with their correct formats, overrides and cloth layout',async()=>{
    const {gpu,plan,start}=fixture(['extract','reduce','present','lens','visibility','cloth']);
    const cache=start(plan);
    await vi.runAllTimersAsync();
    expect(gpu.createRenderPipelineAsync).toHaveBeenCalledTimes(4);
    expect(gpu.createComputePipelineAsync).toHaveBeenCalledTimes(3);
    expect(cache.stats.warmPipelines).toBe(0);
    for(const key of ['extract','reduce','present','lens'] as const) {
      const bloom=key==='extract'||key==='reduce';
      const format=bloom?'rgba16float':'bgra8unorm';
      const pipeline=cache.render(key,format,bloom?reduce:composite);
      const constants=bloom ? {extract:Number(key==='extract')} : {useLens:Number(key==='lens')};
      expect(pipeline).toMatchObject({warm:true,spec:{fragment:{targets:[{format}],constants}}});
    }
    const cloth=cache.cloth();
    expect(cloth.simulate).toMatchObject({warm:true,spec:{layout:{bindGroupLayouts:[cloth.layout]},compute:{entryPoint:'simulate'}}});
    expect(cloth.publish).toMatchObject({warm:true,spec:{compute:{entryPoint:'publish'}}});
    expect(await cache.visibility()).toMatchObject({warm:true,spec:{compute:{entryPoint:'visible'}}});
    expect(cache.stats.warmPipelines).toBe(7);
    expect(gpu.createComputePipeline).not.toHaveBeenCalled();
    expect(gpu.createRenderPipeline).not.toHaveBeenCalled();
    cache.dispose();
  });

  it('compiles the four-sample presentations from their own source',async()=>{
    const {gpu,plan,start}=fixture(['presentFine','lensFine']);
    const cache=start(plan);
    await vi.runAllTimersAsync();
    expect(gpu.createShaderModule.mock.calls.map(([m])=>m.code)).toEqual([compositeFine]);
    for(const [key,useLens] of [['presentFine',0],['lensFine',1]] as const)
      expect(cache.render(key,'bgra8unorm',compositeFine)).toMatchObject({warm:true,spec:{fragment:{constants:{useLens}}}});
    expect(cache.render('lensFine','bgra8unorm',composite)).toMatchObject({warm:false});
    cache.dispose();
  });

  it('rejects arbitrary stored code, malformed plans and mismatched output formats',async()=>{
    expect(filterVariants(['lens','lens','wgsl','https://example.org'])).toEqual(['lens']);
    expect(filterVariants(new Array(100).fill('cloth'))).toEqual([]);
    expect(filterVariants({code:'test'})).toEqual([]);
    const {gpu,plan,start}=fixture(['lens','untrusted code' as ShaderVariant]);
    const cache=start(plan);
    await vi.runAllTimersAsync();
    expect(gpu.createShaderModule.mock.calls.map(([m])=>m.code)).toEqual([composite]);
    expect(cache.render('lens','rgba8unorm',composite)).toMatchObject({warm:false});
    expect(cache.stats.warmPipelines).toBe(0);
    cache.dispose();
  });

  it('does not block a real draw on late storage or use a late result after disposal',async()=>{
    const {gpu,plan,start}=fixture();
    let finish!:(keys:ShaderVariant[])=>void;
    plan.read.mockImplementation(()=>new Promise(resolve=>{finish=resolve;}));
    const cache=start(plan);
    expect(cache.render('present','bgra8unorm',composite)).toMatchObject({warm:false});
    finish(['present','lens']);
    await vi.runAllTimersAsync();
    expect(gpu.createRenderPipelineAsync).toHaveBeenCalledTimes(1);
    expect(plan.write).toHaveBeenCalledWith(['present']);
    cache.dispose();
    const other=start(plan);
    other.dispose();
    finish(['cloth']);
    await vi.runAllTimersAsync();
    expect(gpu.createComputePipelineAsync).not.toHaveBeenCalled();
  });

  it('handles a first draw winning the compilation race and speculative rejection',async()=>{
    const {gpu,plan,start}=fixture(['present','cloth','visibility']);
    let resolve!:()=>void;
    gpu.createRenderPipelineAsync.mockImplementationOnce(spec=>new Promise(done=>{
      resolve=()=>done({spec,warm:true});
    }));
    gpu.createComputePipelineAsync.mockRejectedValue(Error('not ready'));
    const cache=start(plan);
    await vi.runAllTimersAsync();
    expect(cache.render('present','bgra8unorm',composite)).toMatchObject({warm:false});
    expect(cache.cloth().simulate).toMatchObject({warm:false});
    gpu.createComputePipelineAsync.mockResolvedValueOnce({warm:false,spec:{} as GPUComputePipelineDescriptor});
    expect(await cache.visibility()).toMatchObject({warm:false});
    resolve();
    await vi.runAllTimersAsync();
    expect(cache.render('present','bgra8unorm',composite)).toMatchObject({warm:false});
    expect(cache.stats.warmPipelines).toBe(0);
    cache.dispose();
  });

  it('only reuses identical programs on one device and bounds retained shader sources',async()=>{
    const {gpu,start}=fixture();
    const a=start(), b=start();
    const first=a.module('program','vertex');
    expect(a.module('program','vertex')).toBe(first);
    expect(a.module('other','vertex')).not.toBe(first);
    expect(b.module('program','vertex')).not.toBe(first);
    for(let i=0;i<48;i++)a.module('stage'+i,'fragment');
    expect(a.module('program','vertex')).not.toBe(first);
    const large='x'.repeat(524289);
    expect(a.module(large,'vertex')).not.toBe(a.module(large,'vertex'));
    expect(a.stats.moduleHits).toBe(1);
    expect(gpu.createRenderPipelineAsync).not.toHaveBeenCalled();
    a.dispose();
    b.dispose();
  });

  it('supports sessions with denied or missing storage',async()=>{
    vi.stubGlobal('indexedDB',undefined);
    const store=new StudioShaderPlans('test','vendor.js',false);
    expect(await store.read()).toEqual([]);
    const {plan,start}=fixture();
    plan.read.mockRejectedValue(Error('access denied'));
    const cache=start(plan);
    await vi.runAllTimersAsync();
    expect(cache.render('present','bgra8unorm',composite)).toMatchObject({warm:false});
    cache.dispose();
    expect(plan.write).not.toHaveBeenCalled();
  });
});
