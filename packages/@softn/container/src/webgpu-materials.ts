import type * as Three from 'three';
import { basicVertex,basicFragment,foliageVertex,foliageFragment,programExpression,surfaceExpression } from './webgpu-material-surfaces';
import { particleVertex,particleFragment } from './webgpu-material-particles';
import { graphVariant,applyGraph,type GraphVariant } from './webgpu-material-graphs';

type GPU=typeof import('three/webgpu');
type Shader=Three.ShaderMaterial;
type Draw=Three.Mesh & {isPoints?:boolean};
type PBR={type:'principled';values:number[]};
type Variant={type:'surface'|'program';expr:string}|{type:'foliage'}|{type:'particles'}|{type:'weather'}|{type:'planar'}|PBR|GraphVariant;
export interface WebGPUMaterialHooks {
  screen?:Three.Texture;
  planar?:(obj:Three.Mesh,source:Shader,target:InstanceType<GPU['NodeMaterial']>,
    uniform:(name:string,type:string)=>ReturnType<GPU['uniform']>)=>void;
}

function hash(code:string) {
  let n=2166136261;
  for(const c of code.replace(/\s+/g,''))n=Math.imul(16777619,n^c.charCodeAt(0));
  return n>>>0;
}
const cached=new WeakMap<Shader,{version:number;variant?:Variant}>();
// The Studio compiler emits these two forms for a constant Principled
// graph. Match every operation before mapping the parameters to Three's
// native PBR shader. Graphs with other operations use graphVariant.
function principled(fragment:string):PBR|undefined {
  const [library,body,...rest]=fragment.split(/void main\(\)\s*\{/);
  if(!body || rest.length || ![1237266343,3734742823].includes(hash(library)))return;
  const values:number[]=[];
  const signature=body.replace(/^\s*vec3 generated = [^;]+;/,'').replace(/\s+/g,'')
    .replace(/-?\d+\.\d+(?:e[+-]?\d+)?/gi,v=>{values.push(+v);return '@';});
  if(values.some(v=>!Number.isFinite(v) || Math.abs(v)>1e5))return;
  const rgb='vec3(@,@,@)';
  const light=(c:string,e:string)=>'vec4(studioLight('+c+',normalize(surfaceNormal),normalize(eye),vec3(@).x,vec3(@).x)+'+
    e+'*vec3(@).x,clamp(vec3(@).x,@,@))';
  const output=(color:string)=>'finalColor=linearToOutputTexel(studioFog('+color+',eye.z));}';
  if(signature==='vec3node0='+rgb+';vec3node1='+rgb+';vec4node2='+light('node0','node1')+';'+output('node2')){
    if(values[10]===0 && values[11]===1)return {type:'principled',values};
  } else if(signature===output(light(rgb,rgb)) && values[10]===0 && values[11]===1){
    return {type:'principled',values:[...values.slice(0,3),...values.slice(5,8),...values.slice(3,5),...values.slice(8)]};
  }
}
function recognize(m:Shader):Variant|undefined {
  if(!m.vertexShader || !m.fragmentShader)return;
  // Match the complete known GLSL templates (ignoring whitespace). A change
  // to a built-in surface must explicitly opt in here before using its port.
  const v=hash(m.vertexShader),f=hash(m.fragmentShader);
  const d=m.defines ?? {};
  if((v===2231686884 && f===872157326 && d.SOFTN_WATER===1) ||
     (v===3599740062 && f===426408867 && d.SOFTN_MIRROR_AXIS))return {type:'planar'};
  if(v===3054288092) {
    const pbr=principled(m.fragmentShader);
    if(pbr)return pbr;
  }
  if(m.defines?.SOFTN_SCENE_LIGHTS || v===804501365 || v===3054288092 || v===1839095023){
    const graph=graphVariant(m,v,f,hash);
    if(graph)return graph;
  }
  const range=(x:number,max:number)=>Number.isInteger(x) && x>=0 && x<=max;
  const has=(...names:string[])=>names.every(k=>m.uniforms?.[k]?.value!=null);
  if(v===3741283926 && f===3093147267 && has('clockTime','breeze','sunlight','daylight','ambientTint','density','mist'))
    return {type:'foliage'};
  if(v===341355370 && f===1103932365 && range(d.SNOW,1) && has('clock','weatherSeed','amount','wind','translation'))
    return {type:'weather'};
  if(v===3193826521 && f===1681571055 && range(d.KIND,7) && range(d.SHAPE,3) && range(d.BURST,1) && range(d.COLLIDERS,4) &&
     has('clock','emitterSeed','tint','endTint','motion','sizes','wind','dynamics') &&
     (!d.COLLIDERS || m.uniforms.contacts?.value?.length===d.COLLIDERS))return {type:'particles'};
  if(!has('strength','time','pigment','accent'))return;
  if(v===119797141 && f===1693917254 && has('bands'))return {type:'program',expr:programExpression};
  if(v!==1021284641 || m.fragmentShader.length>4096)return;
  const body=/vec3 result = \(([\s\S]+)\);\s*gl_FragColor/;
  if(hash(m.fragmentShader.replace(body,'gl_FragColor'))!==2780019270)return;
  const expr=surfaceExpression(body.exec(m.fragmentShader)?.[1] ?? '');
  if(expr)return {type:'surface',expr};
}
function classify(m:Shader) {
  let known=cached.get(m);
  if(!known || known.version!==m.version){
    known={version:m.version,variant:recognize(m)};
    cached.set(m,known);
  }
  return known.variant;
}
export function supportsWebGPUMaterial(m:Three.Material,hooks?:WebGPUMaterialHooks) {
  if(!(m as Shader).isShaderMaterial)return true;
  const kind=classify(m as Shader);
  return kind?.type==='planar' ? !!hooks?.planar : !!kind;
}

interface Binding {name:string;index?:number;node:{value:unknown}}
interface Adapted {
  source:Shader;
  version:number;
  material:InstanceType<GPU['NodeMaterial']>;
  bindings:Binding[];
  quad?:Three.InstancedBufferGeometry;
  instance?:Three.InstancedInterleavedBuffer;
  screen?:Three.Texture;
  refresh?:()=>void;
  release:()=>void;
}
interface Active {obj:Draw;source:Shader;geometry?:Three.BufferGeometry}

function make(g:GPU,obj:Draw,m:Shader,variant:Variant,hooks?:WebGPUMaterialHooks):Adapted {
  const mat=variant.type==='principled' || (variant.type==='graph' && variant.pbr)?new g.MeshStandardNodeMaterial():new g.NodeMaterial();
  const bindings:Binding[]=[];
  const uniform=(name:string,type:string,index?:number)=>{
    const value=m.uniforms[name].value;
    const node=g.uniform(index===undefined ? value : value[index],value?.isColor?'color':type);
    bindings.push({node,name,index});
    return node;
  };
  const f=(name:string)=>uniform(name,'float'),v3=(name:string)=>uniform(name,'vec3');
  // TSL's native function signature is inferred by parsing WGSL at runtime.
  const kernel=(src:string)=>g.wgslFn(src) as unknown as (...args:unknown[])=>ReturnType<GPU['mat4']>;
  const pos=g.positionGeometry,proj=g.cameraProjectionMatrix,mv=g.modelViewMatrix;
  const entry:Adapted={source:m,version:m.version,material:mat,bindings,release(){}};
  mat.transparent=m.transparent;
  mat.opacity=m.opacity;
  mat.blending=m.blending;
  mat.depthTest=m.depthTest;
  mat.depthWrite=m.depthWrite;
  mat.side=m.side;
  mat.fog=false;
  mat.toneMapped=m.toneMapped;
  if(variant.type==='planar'){
    hooks!.planar!(obj,m,mat,uniform);
  } else if(variant.type==='graph'){
    if(variant.screen)entry.screen=hooks?.screen;
    entry.refresh=applyGraph(g,m,mat,variant,uniform,entry.screen);
  } else if(variant.type==='principled'){
    const [r,green,b,er,eg,eb,roughness,metalness,intensity,alpha]=variant.values;
    const pbr=mat as InstanceType<GPU['MeshStandardNodeMaterial']>;
    pbr.color.setRGB(r,green,b);
    pbr.emissive.setRGB(er,eg,eb);
    pbr.emissiveIntensity=intensity;
    pbr.metalness=metalness;
    pbr.roughness=roughness;
    pbr.opacity=Math.min(1,Math.max(0,alpha));
    pbr.fog=true;
  } else if(variant.type==='particles' || variant.type==='weather'){
    // WebGPU points are always one pixel. Expand four vertices per instance
    // in clip space and use instance_index as the deterministic particle ID.
    const quad=entry.quad=new g.InstancedBufferGeometry();
    quad.setAttribute('position',new g.Float32BufferAttribute([-1,-1,0,1,-1,0,1,1,0,-1,1,0],3));
    quad.setIndex([0,1,2,0,2,3]);
    const weather=variant.type==='weather';
    const d=m.defines;
    const common=[g.instanceIndex,pos,proj,g.screenSize,f('clock'),v3('wind')];
    const args=weather ? [g.cameraViewMatrix,g.cameraPosition,uniform('weatherSeed','uint'),f('amount'),v3('translation')]
      : [mv,uniform('emitterSeed','uint'),v3('tint'),v3('endTint'),v3('sizes'),uniform('motion','vec4'),
        uniform('dynamics','vec4'),...Array.from({length:d.COLLIDERS},(_,i)=>uniform('contacts','mat4',i))];
    const packet=kernel(particleVertex(weather,d))(...common,...args).toVar();
    mat.vertexNode=packet.element(g.uint(0));
    mat.fragmentNode=kernel(particleFragment(weather,d))(g.varying(packet.element(g.uint(1))),g.varying(packet.element(g.uint(2))));
  } else if(variant.type==='foliage'){
    const src=(obj as Three.InstancedMesh).instanceMatrix;
    const buffer=entry.instance=new g.InstancedInterleavedBuffer(src.array,16,1);
    const column=(n:number)=>g.instancedBufferAttribute(buffer,'vec4',16,4*n);
    const instance=g.mat4(column(0),column(1),column(2),column(3));
    const packet=kernel(foliageVertex)(pos,g.normalGeometry,g.attribute('color','vec3'),instance,g.modelWorldMatrix,
      g.cameraViewMatrix,proj,f('clockTime'),uniform('breeze','vec2'),v3('sunlight'),v3('daylight'),v3('ambientTint')).toVar();
    mat.vertexNode=packet.element(g.uint(0));
    mat.fragmentNode=kernel(foliageFragment)(g.varying(packet.element(g.uint(1))),v3('mist'),f('density'));
  } else {
    const color=m.vertexColors && obj.geometry.attributes.color ? g.attribute('color','vec3'):g.vec3(1);
    const time=f('time'),strength=f('strength');
    const packet=kernel(basicVertex(variant.type==='program',m.defines?.WAVES!==undefined))(pos,g.normalGeometry,color,mv,proj,time,strength).toVar();
    mat.vertexNode=packet.element(g.uint(0));
    mat.fragmentNode=kernel(basicFragment(variant.expr))(g.varying(packet.element(g.uint(1))),
      g.varying(packet.element(g.uint(2))),g.varying(packet.element(g.uint(3))),v3('pigment'),v3('accent'),
      time,strength,variant.type==='program'?f('bands'):g.float(0));
  }
  return entry;
}

/** Install temporary native node materials only for a single WebGPU draw.
 * The worker keeps the canonical WebGL objects for scene ops and picking. */
export class WebGPUMaterials {
  private entries=new Map<Draw,Adapted>();
  private active:Active[]=[];
  constructor(private g:GPU) {}
  begin(scene:Three.Object3D,hooks?:WebGPUMaterialHooks) {
    let ok=true;
    try {
      // A streamed cell can leave the scene while the other cells still
      // own its foliage material. Release that object's instance buffers.
      for(const [obj,entry] of this.entries)if(!obj.parent || obj.material!==entry.source)entry.release();
      scene.traverseVisible(child=>{
        if(!ok)return;
        const obj=child as Draw;
        if(!obj.material)return;
        if(Array.isArray(obj.material)){
          if(obj.material.some(m=>(m as Shader).isShaderMaterial))ok=false;
          return;
        }
        const m=obj.material as Shader;
        if(!m.isShaderMaterial)return;
        const variant=classify(m);
        if(!variant){ok=false;return;}
        if((variant.type==='planar' && !hooks?.planar) ||
           (variant.type==='graph' && variant.screen && !hooks?.screen)){ok=false;return;}
        if(variant.type==='foliage' && !(obj as Three.InstancedMesh).instanceMatrix){ok=false;return;}
        if((variant.type==='particles'||variant.type==='weather') &&
           (!obj.isPoints || !Number.isSafeInteger(obj.geometry.drawRange.count) || obj.geometry.drawRange.count<0 ||
             obj.geometry.drawRange.count>131072 || obj.geometry.drawRange.start!==0)){
          ok=false;return;
        }
        let entry=this.entries.get(obj);
        if(!entry || entry.source!==m || entry.version!==m.version ||
           (entry.screen && entry.screen!==hooks?.screen) ||
           (entry.instance && entry.instance.array!==(obj as Three.InstancedMesh).instanceMatrix.array)){
          entry?.release();
          const created=make(this.g,obj,m,variant,hooks);
          created.release=()=>{
            m.removeEventListener('dispose',created.release);
            created.material.dispose();
            created.quad?.dispose();
            this.entries.delete(obj);
          };
          m.addEventListener('dispose',created.release);
          this.entries.set(obj,created);
          entry=created;
        }
        for(const {node,name,index} of entry.bindings) {
          const value=m.uniforms[name].value;
          node.value=index===undefined?value:value[index];
        }
        if(entry.instance) {
          entry.instance.version=(obj as Three.InstancedMesh).instanceMatrix.version;
          entry.material.userData.softnFoliageBreeze=m.uniforms.breeze.value;
        }
        entry.refresh?.();
        this.active.push({obj,source:m,geometry:entry.quad?obj.geometry:undefined});
        entry.material.visible=m.visible;
        obj.material=entry.material;
        if(entry.quad){
          entry.quad.instanceCount=obj.geometry.drawRange.count;
          entry.quad.boundingSphere=obj.geometry.boundingSphere;
          obj.geometry=entry.quad;
          Object.assign(obj,{isMesh:true,isPoints:false});
        }
      });
    } catch {ok=false;}
    if(!ok)this.end();
    return ok;
  }
  end() {
    for(const {obj,source,geometry} of this.active){
      obj.material=source;
      if(geometry) {
        obj.geometry=geometry;
        Object.assign(obj,{isMesh:undefined,isPoints:true});
      }
    }
    this.active.length=0;
  }
  dispose(){
    this.end();
    for(const entry of this.entries.values())entry.release();
  }
}
