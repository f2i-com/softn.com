import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import * as THREE from 'three';
import {Game} from '../src/game';
import {archiveScene,createProject,makeNode,type GameNode,type GameProject} from '../src/project';
import {renderGameFrame} from '../src/scene';

type Batch=THREE.InstancedMesh<THREE.BufferGeometry,THREE.MeshStandardMaterial>;
const nodes=(kind:'sphere'|'cylinder'|'cone'|'box'='sphere',x=0,count=8)=>
  Array.from({length:count},(_,i)=>makeNode(kind,kind+x+'-'+i,{position:[x+i,0,1]}));
const project=(items:GameNode[]=nodes()):GameProject=>({
  ...createProject(),nodes:items,autoLOD:true,lodBias:.8,sharePrimitives:true,
  camera:{position:[0,0,150],target:[0,0,0],fov:48},
});

function draw(game:Game,softnBackend='webgpu',softnGPULOD=true) {
  let children:THREE.Object3D[]=[];
  const renderer={softnBackend,softnGPULOD,render(scene:THREE.Scene){children=scene.children.slice();}};
  renderGameFrame(renderer as unknown as THREE.WebGLRenderer,game.scene,game.camera);
  const batches=children.filter((item):item is Batch=>item.visible && item instanceof THREE.InstancedMesh);
  return {children,batches,atlases:batches.filter(b=>b.userData.softnLOD)};
}

beforeEach(()=>vi.stubGlobal('__SOFTN_GAME_GUEST__',true));
afterEach(()=>{vi.unstubAllGlobals();vi.restoreAllMocks();});

describe('WebGPU automatic detail selection in the ZIPP guest',()=>{
  it('shares an atlas per primitive across materials without changing scripted meshes or CPU detail counts',()=>{
    const second=nodes('sphere',10);
    for(const node of second)node.roughness=.17;
    const game=new Game(project([...nodes(),...second,...nodes('cylinder'),...nodes('cone'),...nodes('box')]));
    const children=game.scene.children;
    const original=(game.objects.get('sphere0-0') as THREE.Mesh).geometry;
    const {batches,atlases}=draw(game);
    expect(game.scene.children).toBe(children);
    expect((game.objects.get('sphere0-0') as THREE.Mesh).geometry).toBe(original);
    expect(batches).toHaveLength(5);
    expect(atlases).toHaveLength(4);
    const geometries=new Set(atlases.map(b=>b.geometry));
    expect(geometries.size).toBe(3);
    expect(geometries.has(original)).toBe(false);
    expect(new Set(atlases.map(b=>b.userData.softnLOD.owner)).size).toBe(4);
    for(const batch of atlases) {
      expect(batch.count).toBe(8);
      expect(batch.geometry.groups).toHaveLength(3);
      expect(batch.geometry.drawRange.count).toBe(batch.geometry.groups[0].count);
      expect(batch.userData.softnLOD.bias).toBe(.8);
    }
    expect(game.worldStats).toMatchObject({near:0,medium:0,far:0,trianglesSaved:0});
    expect(game.instanceStats).toMatchObject({instances:40,batches:5});
    const released=[...geometries].map(g=>vi.spyOn(g,'dispose'));
    game.camera.position.z=4;
    expect(draw(game).atlases).toEqual(atlases);
    game.dispose();
    for(const spy of released)expect(spy).toHaveBeenCalledOnce();
  });

  it('preserves source IDs through motion, compaction, empty batches and restoration',()=>{
    const game=new Game(project());
    try {
      const [batch]=draw(game).atlases;
      const lod=batch.userData.softnLOD;
      const owner=lod.owner,initial=lod.version;
      const ids=[0,1,2,3,4,5,6,7];
      const source=ids.map(i=>game.objects.get('sphere0-'+i)!);
      const check=(expected:number[])=>{
        expect(draw(game).children).toContain(batch);
        expect(batch.visible).toBe(!!expected.length);
        expect(batch.count).toBe(expected.length);
        expect(batch.userData.softnLOD).toBe(lod);
        expect(lod.owner).toBe(owner);
        expect(lod.ids).toEqual(expected);
        expect(batch.userData.softnInstanceSources).toEqual(expected.map(i=>source[i]));
      };
      const matrixVersion=batch.instanceMatrix.version;
      source[1].position.z+=120;
      (source[2] as THREE.Mesh<THREE.BufferGeometry,THREE.MeshStandardMaterial>).material.color.set(0x0000ff);
      check(ids);
      expect(batch.instanceMatrix.version).toBeGreaterThan(matrixVersion);
      expect(lod.version).toBe(initial);
      source[1].visible=false;
      check([0,2,3,4,5,6,7]);
      expect(lod.version).toBeGreaterThan(initial);
      const compacted=lod.version;
      check([0,2,3,4,5,6,7]);
      expect(lod.version).toBe(compacted);
      source[7].visible=false;
      check([0,2,3,4,5,6]);
      expect(lod.version).toBeGreaterThan(compacted);
      for(const o of source)o.visible=false;
      check([]);
      for(const o of source)o.visible=true;
      check(ids);
    } finally {game.dispose();}
  });

  it('keeps fixed detail, unsupported edits and small groups out of indirect detail draws',()=>{
    const items=nodes();
    items[1].fixedDetail=true;
    const game=new Game(project([...items,...nodes('cone',0,3)]));
    try {
      const fixed=game.objects.get('sphere0-1')!;
      const edited=game.objects.get('sphere0-2') as THREE.Mesh<THREE.BufferGeometry,THREE.MeshStandardMaterial>;
      edited.material.transparent=true;
      const {atlases,batches,children}=draw(game);
      expect(atlases).toHaveLength(1);
      expect(atlases[0].userData.softnLOD.ids).toEqual([0,3,4,5,6,7]);
      expect(batches.find(b=>!b.userData.softnLOD)?.userData.softnInstanceSources).toEqual([fixed]);
      expect(children).toContain(edited);
      expect(children).toContain(game.objects.get('cone0-0'));
      expect(game.worldStats.far).toBe(3);
      edited.material.transparent=false;
      expect(draw(game).atlases[0].userData.softnLOD.ids).toEqual([0,2,3,4,5,6,7]);
    } finally {game.dispose();}
  });

  it('falls back to CPU detail on WebGL, opt-out and older hosts without drawing both levels',()=>{
    const game=new Game(project());
    try {
      const [atlas]=draw(game).atlases;
      const cpu=draw(game,'webgl2');
      expect(cpu.batches).toHaveLength(1);
      expect(cpu.atlases).toHaveLength(0);
      expect(atlas.visible).toBe(false);
      expect(game.worldStats.far).toBe(8);
      expect(draw(game,'webgpu',false).batches).toEqual(cpu.batches);
      expect(draw(game).batches).toEqual([atlas]);
      game.sync({...project(),gpuCulling:false});
      expect(draw(game).atlases).toHaveLength(0);
      expect(game.worldStats.far).toBe(8);
      game.sync({...project(),autoLOD:false});
      expect(draw(game).atlases).toHaveLength(0);
      expect(game.worldStats.far).toBe(0);
    } finally {game.dispose();}
  });

  it('warms an offscreen atlas without assigning source IDs until its first visible draw',()=>{
    const game=new Game({...project(nodes('sphere',24)),sun:0,occlusionCulling:true,
      camera:{position:[0,0,12],target:[0,0,1],fov:48},streaming:{cellSize:24,radius:2}});
    try {
      const {children,batches}=draw(game);
      expect(batches).toHaveLength(0);
      const warm=children.find((item):item is Batch=>item instanceof THREE.InstancedMesh)!;
      expect(warm.visible).toBe(false);
      expect(warm.count).toBe(0);
      expect(warm.userData.softnLOD.ids).toEqual([]);
      const {owner}=warm.userData.softnLOD;
      game.camera.position.x=27;
      expect(draw(game).atlases[0]).toBe(warm);
      expect(warm.userData.softnLOD.owner).toBe(owner);
      expect(warm.userData.softnLOD.ids).toEqual([0,1,2,3,4,5,6,7]);
    } finally {game.dispose();}
  });

  it('assigns a fresh history owner when a streamed atlas batch is reused in another cell',async()=>{
    const {scene,assets}=archiveScene({...project([...nodes(),...nodes('sphere',40)]),
      camera:{position:[1,1,7],target:[1,1,1]},occlusionCulling:false,streaming:{cellSize:10,radius:1}});
    const game=new Game(scene,{loadWorldCell:async path=>JSON.parse(assets[path])});
    try {
      await game.worldReady();
      const [batch]=draw(game).atlases;
      const {owner}=batch.userData.softnLOD;
      const geometry=batch.geometry,matrices=batch.instanceMatrix;
      game.camera.position.x=41;
      game.updateWorld();
      await game.worldReady();
      const [reused]=draw(game).atlases;
      expect(reused).toBe(batch);
      expect(reused.geometry).toBe(geometry);
      expect(reused.instanceMatrix).toBe(matrices);
      expect(reused.userData.softnLOD.owner).not.toBe(owner);
      expect(reused.userData.softnLOD.ids).toEqual([0,1,2,3,4,5,6,7]);
      expect(reused.userData.softnInstanceSources[0]).toBe(game.objects.get('sphere40-0'));
      expect(game.objects.has('sphere0-0')).toBe(false);
    } finally {game.dispose();}
  });
});
