import {describe,expect,it,vi} from 'vitest';
import * as G from 'three/webgpu';
import * as T from 'three';
import { createParticles,ParticleSystem } from '../../game/src/particles';
import { createShader,shaderMaterial } from '../../game/src/shader';
import { foliageMaterial } from '../../game/src/terrain-foliage';
import { WeatherClouds } from '../../game/src/weatherClouds';
import { makeNode } from '../../game/src/project';
import { materialNode } from '../../game/src/materialGraph';
import { materialShader } from '../../game/src/materialProgram';
import { surfaceExpression } from '../src/webgpu-material-surfaces';
import { WebGPUMaterials,supportsWebGPUMaterial } from '../src/webgpu-materials';

const surface=(style:Parameters<typeof createShader>[0],expression?:string)=>
  shaderMaterial({...createShader(style),...(expression!==undefined?{expression}:{})},new T.MeshStandardMaterial());

describe('WebGPU shader preflight',()=>{
  it('transfers constant graph channels to linear PBR parameters without dropping emission or roughness',()=>{
    const surface=materialNode('Surface','surface');
    const a=materialNode('Color','base'),e=materialNode('Color','glow');
    a.values.Color=[.2,.4,.6];
    e.values.Color=[.7,.5,.3];
    const p=materialNode('Principled','material');
    p.links['Base color']={node:a.id,port:'Color'};
    p.links.Emission={node:e.id,port:'Color'};
    p.values.Metallic=.45;p.values.Roughness=.64;p.values.Strength=1.8;
    surface.links.Shader={node:p.id,port:'Shader'};
    const mat=shaderMaterial(materialShader({nodes:[surface,a,e,p]}),new T.MeshStandardMaterial());
    const mesh=new T.Mesh(new T.BoxGeometry(),mat);
    const scene=new T.Scene(),bridge=new WebGPUMaterials(G);
    scene.add(mesh);
    expect(bridge.begin(scene)).toBe(true);
    const native=mesh.material as unknown as G.MeshStandardNodeMaterial;
    expect(native.color.toArray()).toEqual([.2,.4,.6]);
    expect(native.emissive.toArray()).toEqual([.7,.5,.3]);
    expect(native.emissiveIntensity).toBe(1.8);
    expect(native.metalness).toBe(.45);
    expect(native.roughness).toBe(.64);
    bridge.end();
    bridge.dispose();
  });
  it('supports legacy wave displacement in games saved before planar water',()=>{
    const shader=createShader('Water');
    delete shader.water;
    const mat=shaderMaterial(shader,new T.MeshStandardMaterial());
    expect(mat.defines.WAVES).toBe(1);
    expect(supportsWebGPUMaterial(mat)).toBe(true);
    mat.dispose();
  });
  it('reuses a planar material when the draw supplies a reflection pass and restores the original',()=>{
    for(const style of ['Water','Mirror'] as const){
      const scene=new T.Scene(),bridge=new WebGPUMaterials(G);
      const original=surface(style),mesh=new T.Mesh(new T.BoxGeometry(),original);
      const planar=vi.fn();
      scene.add(mesh);
      expect(bridge.begin(scene)).toBe(false);
      expect(bridge.begin(scene,{planar})).toBe(true);
      expect(planar).toHaveBeenCalledWith(mesh,original,mesh.material,expect.any(Function));
      bridge.end();
      expect(mesh.material).toBe(original);
      expect(bridge.begin(scene,{planar})).toBe(true);
      expect(planar).toHaveBeenCalledOnce();
      bridge.dispose();
    }
  });
  it('tracks the current capture for a Glass graph, including re-creation after resize',()=>{
    const out=materialNode('Surface','output'),glass=materialNode('Glass','glass');
    out.links.Shader={node:glass.id,port:'Shader'};
    glass.values.IOR=1.39;
    glass.values.Thickness=.36;
    const scene=new T.Scene(),bridge=new WebGPUMaterials(G);
    const original=shaderMaterial(materialShader({nodes:[out,glass]}),new T.MeshStandardMaterial());
    const mesh=new T.Mesh(new T.BoxGeometry(),original);
    scene.add(mesh);
    expect(bridge.begin(scene)).toBe(false);
    const screen=new T.Texture();
    expect(bridge.begin(scene,{screen})).toBe(true);
    const first=mesh.material,release=vi.spyOn(first,'dispose');
    bridge.end();
    expect(bridge.begin(scene,{screen})).toBe(true);
    expect(mesh.material).toBe(first);
    bridge.end();
    expect(bridge.begin(scene,{screen:new T.Texture()})).toBe(true);
    expect(mesh.material).not.toBe(first);
    expect(release).toHaveBeenCalledOnce();
    bridge.end();
    expect(mesh.material).toBe(original);
    bridge.dispose();
  });
  it('accepts bounded and unbounded authored graphs and requires an image binding for texture reads',()=>{
    for(const type of ['Checker','Noise','Image','Voronoi','Brick','Velvet','Glossy','Toon','Diffuse','Emission','Transparent','Principled'] as const){
      const out=materialNode('Surface','out'),n=materialNode(type,'input');
      const direct=['Checker','Noise','Image','Voronoi','Brick'].includes(type);
      out.links[direct?'Base color':'Shader']={node:n.id,port:direct?(type==='Voronoi'?'Distance':'Color'):'Shader'};
      for(const bounded of [true,false]){
        const shader=materialShader({nodes:[out,n]},bounded?[[-1,-1,-1],[1,1,1]]:[],
          type==='Image'?{width:1,height:1,rgba:'/////w=='}:undefined);
        const mat=shaderMaterial(shader,new T.MeshStandardMaterial());
        expect(supportsWebGPUMaterial(mat),type).toBe(true);
        if(type==='Image')mat.uniforms.imageMap.value=null;
        else mat.fragmentShader=mat.fragmentShader.replace('studioFog(', 'otherFunction(');
        mat.needsUpdate=true;
        expect(supportsWebGPUMaterial(mat),type).toBe(false);
      }
    }
  });
  it('recognizes actual Studio built-ins and leaves unsupported scene captures to WebGL',()=>{
    for(const style of ['Custom','Toon','Hologram','Program'] as const)
      expect(supportsWebGPUMaterial(surface(style)),style).toBe(true);
    for(const style of ['Water','Mirror'] as const)expect(supportsWebGPUMaterial(surface(style))).toBe(false);
    const material=surface('Toon');
    expect(supportsWebGPUMaterial(material)).toBe(true);
    material.vertexShader+='\n// new shader';
    material.needsUpdate=true;
    expect(supportsWebGPUMaterial(material)).toBe(false);
    expect(supportsWebGPUMaterial(new T.RawShaderMaterial())).toBe(false);
  });
  it('supports checked scalar/vector math and refuses unknown identifiers, malformed expressions or new statements',()=>{
    for(const text of ['base * 3.4','accent * 2.65','base * (.75 + .5*sin(p.x+time))',
      'mix(base,vec3(1.,.39,.23),smoothstep(.02,.46,-p.z)) + vec3(.03,.12,.13)*smoothstep(.86,1.,sin(p.z*498.+sin(102.*p.x+time))*.7+.39*cos(p.x*123.+time*2.+sin(177.*p.z)))'])
      expect(supportsWebGPUMaterial(surface('Custom',text)),text).toBe(true);
    for(const bad of ['base + nonexistent','time','base.xz','base; return;','fn()','vec3(1.,accent,2.)',
      'fract(', 'sin(base,accent)','dot(base,base)','base | vec3(1.)','base / vec3()','vec3(time,0.0)'])
      expect(surfaceExpression(bad),bad).toBeUndefined();
  });
  it('restores all materials after fallback and keeps per-instance foliage attributes',()=>{
    const scene=new T.Scene(),bridge=new WebGPUMaterials(G);
    const mat=foliageMaterial(),foliage=new T.InstancedMesh(new T.BoxGeometry(),mat,4);
    const bad=new T.Mesh(new T.BoxGeometry(),surface('Custom','base + missing'));
    scene.add(foliage,bad);
    expect(bridge.begin(scene)).toBe(false);
    expect(foliage.material).toBe(mat);
    bad.visible=false;
    expect(bridge.begin(scene)).toBe(true);
    expect(foliage.material).toBeInstanceOf(G.NodeMaterial);
    const release=vi.spyOn(foliage.material,'dispose');
    bridge.end();
    expect(foliage.material).toBe(mat);
    scene.remove(foliage);
    expect(bridge.begin(scene)).toBe(true);
    expect(release).toHaveBeenCalledOnce();
    bridge.end();
    bridge.dispose();
  });
});

describe('native particle billboards',()=>{
  it('expands rain and snow on the GPU while retaining the canonical point objects',()=>{
    const scene=new T.Scene(),weather=new WeatherClouds(scene),bridge=new WebGPUMaterials(G);
    weather.update(1,.8,.25,[1,0,1],[0,0,0],[0,0,0],0,123);
    const points=scene.children as T.Points[];
    const geometries=points.map(n=>n.geometry);
    expect(bridge.begin(scene)).toBe(true);
    for(const [i,point] of points.entries()){
      expect(point.isPoints).toBe(false);
      expect(point.geometry.index!.count).toBe(6);
      expect((point.geometry as T.InstancedBufferGeometry).instanceCount).toBe(geometries[i].drawRange.count);
    }
    bridge.end();
    expect(points.every((n,i)=>n.isPoints && n.geometry===geometries[i])).toBe(true);
    weather.dispose();
    bridge.dispose();
  });
  it('reuses a collision program, updates the requested count, and retires it when a variant changes',()=>{
    const scene=new T.Scene(),system=new ParticleSystem(scene),bridge=new WebGPUMaterials(G);
    const source=new Map([['spray',new T.Object3D()]]);
    const draw=(count:number,style:'Spray'|'Rain')=>{
      system.sync([makeNode('box','spray',{particles:{...createParticles(style),count,collisions:[{type:'plane'}]}})]);
      system.update(.45,source);
      expect(bridge.begin(scene)).toBe(true);
      return scene.children[0] as T.Mesh<T.InstancedBufferGeometry,G.NodeMaterial>;
    };
    const initial=draw(200,'Spray'),mat=initial.material,geo=initial.geometry;
    const release=vi.spyOn(mat,'dispose'),releaseGeometry=vi.spyOn(geo,'dispose');
    bridge.end();
    const edited=draw(5200,'Spray');
    expect(edited.material).toBe(mat);
    expect(edited.geometry.instanceCount).toBe(5200);
    bridge.end();
    const rain=draw(131072,'Rain');
    expect(rain.material).not.toBe(mat);
    expect(release).toHaveBeenCalledOnce();
    expect(releaseGeometry).toHaveBeenCalledOnce();
    const cleanup=vi.spyOn(rain.geometry,'dispose');
    bridge.end();
    system.sync([]);
    bridge.dispose();
    expect(cleanup).toHaveBeenCalledOnce();
  });
});
