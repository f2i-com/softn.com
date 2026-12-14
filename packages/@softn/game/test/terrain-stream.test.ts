import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { Game, GameScene, TerrainStream, createLandscape, createProject, createRope, landscapeHeight,
  makeNode, validateLandscape, validateProject, type GameNode, type LandscapeSettings, type Vec3 } from '../src';
import { landscapeField } from '../src/terrain-field';

function setup(patch:Partial<LandscapeSettings>={},nodes:GameNode[]=[]) {
  const landscape={...createLandscape(),grass:20,trees:4,...patch};
  const game=new Game({...createProject(),landscape,nodes,radius:500,physics:{floor:null},
    camera:{position:[0,6,9],target:[0,0,0]}});
  const surfaces=()=>game.scene.children.filter(m=>m.name==='Landscape') as THREE.Mesh[];
  const plants=()=>game.scene.children.filter(m=>m instanceof THREE.InstancedMesh) as THREE.InstancedMesh[];
  const at=(x:number,z:number)=>surfaces().find(m=>m.position.x===x && m.position.z===z)!;
  return {game,landscape,surfaces,at,plants};
}

describe('procedural landscape',()=>{
  it('rejects unsafe budgets and malformed generation parameters at project load',()=>{
    const l=createLandscape();
    expect(()=>validateLandscape(l)).not.toThrow();
    for(const invalid of [null,[],{...l,biome:'none'},{...l,seed:1.5},{...l,focus:'node'},
      {...l,resolution:17},{...l,radius:3},{...l,size:0},{...l,wavelength:NaN},{...l,amplitude:-1},
      {...l,trees:49},{...l,grass:1025},{...l,wind:Infinity},{...l,trailWidth:-1}]) {
      expect(()=>validateProject({...createProject(),landscape:invalid})).toThrow();
    }
    expect(()=>landscapeHeight(l,Infinity,0)).toThrow();
  });

  it('repeats seeded variation after cache eviction and preserves a flat spawn clearing',()=>{
    const l={...createLandscape('alpine',553),level:2,clearing:8};
    const original=landscapeHeight(l,-371.35,288.79);
    expect(original).not.toBe(2);
    for(let i=0;i<100;i++) landscapeHeight(l,-371.35+192*i,288.79+192*i);
    expect(landscapeHeight(l,-371.35,288.79)).toBe(original);
    expect(landscapeHeight({...l},-371.35,288.79)).toBe(original);
    for(let angle=0;angle<6.28;angle+=.4) expect(landscapeHeight(l,8*Math.sin(angle),8*Math.cos(angle))).toBe(2);
    l.seed++;
    expect(landscapeHeight(l,-371.35,288.79)).not.toBe(original);
  });

  it('shares positions, normals and colors across every tile seam in both axes',()=>{
    const {game,surfaces,at,landscape:l}=setup({resolution:14,size:23,radius:2,trees:17,biome:'autumn'});
    const n=l.resolution;
    expect(surfaces()).toHaveLength(25);
    for(const a of surfaces()) for(const dx of [0,1]) {
      const b=at(a.position.x+dx*l.size,a.position.z+(1-dx)*l.size);
      if(!b) continue;
      for(let i=0;i<=n;i++) {
        const left=dx ? i*(n+1)+n : n*(n+1)+i;
        const right=dx ? i*(n+1) : i;
        for(const attr of ['position','color','normal']) {
          const x=new THREE.Vector3().fromBufferAttribute(a.geometry.attributes[attr],left);
          const y=new THREE.Vector3().fromBufferAttribute(b.geometry.attributes[attr],right);
          if(attr==='position') { x.add(a.position); y.add(b.position); }
          expect(x.equals(y)).toBe(true);
        }
      }
    }
    game.dispose();
  });

  it('matches actual ground triangles, including slanted rays, negative tiles and unrendered regions',()=>{
    const {game,surfaces,landscape:l}=setup({size:24,resolution:16,biome:'alpine'});
    game.scene.updateMatrixWorld();
    const down=new THREE.Vector3(0,-1,0);
    for(const [x,z] of [[-33.1,18.24],[0,0],[22.23,-14.9],[-12,12]]) {
      const origin=new THREE.Vector3(x,16,z);
      const ref=new THREE.Raycaster(origin,down).intersectObjects(surfaces())[0];
      const hit=game.physics.raycast(origin.toArray(),[0,-1,0])!;
      expect(hit.id).toBeNull();
      expect(hit.point[1]).toBeCloseTo(ref.point.y,5);
      expect(landscapeHeight(l,x,z)).toBeCloseTo(ref.point.y,5);
    }
    for(const dir of [[1,-.64,-.65],[-.76,-.77,.83],[.1,-.6,-1]] as Vec3[]) {
      const origin=new THREE.Vector3(0,11,0);
      const ref=new THREE.Raycaster(origin,new THREE.Vector3(...dir).normalize()).intersectObjects(surfaces())[0];
      const hit=game.physics.raycast(origin.toArray(),dir)!;
      expect(hit.distance).toBeCloseTo(ref.distance,5);
      expect(hit.normal[1]).toBeCloseTo(ref.face!.normal.y,5);
    }
    const remote=game.physics.raycast([-1470,60,981],[0,-1,0]);
    expect(remote?.point[1]).toBeCloseTo(landscapeHeight(l,-1470,981),6);
    expect(game.physics.raycast([-1470,60,981],[0,-1,0],10)).toBeUndefined();
    expect(game.physics.raycast([0,9,0],[0,-1,0],50,{ground:false})).toBeUndefined();
    expect(game.physics.raycast([0,50,0],[1,0,0])).toBeUndefined();
    game.dispose();
  });

  it('reuses a fixed pool, updates only the entering strip and keeps static instance uploads stable',()=>{
    const {game,surfaces,plants,at}=setup({focus:'camera'});
    const stable=at(0,0);
    const initial=new Set(surfaces().map(o=>o.geometry));
    const previous=plants().map(o=>o.instanceMatrix.version);
    const before=stable.geometry.attributes.position.array.slice();
    expect(game.landscapeStats).toMatchObject({chunks:9,generated:9});
    game.step(.1);
    expect(plants().map(o=>o.instanceMatrix.version)).toEqual(previous);
    game.camera.position.x=13;
    game.updateWorld();
    expect(game.landscapeStats.generated).toBe(12);
    expect(at(0,0)).toBe(stable);
    expect(plants().filter((o,i)=>o.instanceMatrix.version!==previous[i])).toHaveLength(6);
    game.camera.position.set(-600,1,240);
    game.updateWorld();
    expect(game.landscapeStats.generated).toBe(21);
    expect(at(-600,240)).toBeDefined();
    expect(surfaces().every(m=>initial.has(m.geometry))).toBe(true);
    game.camera.position.set(0,0,0);
    game.updateWorld();
    expect(at(0,0).geometry.attributes.position.array).toEqual(before);
    const dispose=vi.spyOn(plants()[0].geometry,'dispose');
    game.dispose();
    expect(dispose).toHaveBeenCalledTimes(1);
    expect(game.landscapeStats.chunks).toBe(0);
    expect(surfaces()).toHaveLength(0);
  });

  it('prepares a strip in slices and leaves the live meshes untouched until the crossing',()=>{
    const landscape={...createLandscape('autumn'),size:36,resolution:24,grass:540,trees:21};
    const scene=new THREE.Scene(), camera=new THREE.PerspectiveCamera();
    const stream=new TerrainStream(scene);
    stream.sync({...createProject(),landscape},new Map());
    stream.update(camera,0);
    const live=()=>scene.children.map(m=>m instanceof THREE.InstancedMesh
      ? [m.uuid,m.instanceMatrix.version,m.count]
      : [m.uuid,((m as THREE.Mesh).geometry.attributes.position as THREE.BufferAttribute).version]);
    const initial=live(), stats={...stream.stats};
    const sample=vi.spyOn(landscapeField(landscape),'vertex');
    let active=0;
    for(let i=1;i<=150;i++) {
      camera.position.z=-i*6.55/60;
      stream.update(camera,i/60);
      if(sample.mock.calls.length) active++;
      expect(sample.mock.calls.length).toBeLessThan(1000);
      sample.mockClear();
    }
    expect(active).toBeGreaterThan(3);
    expect(live()).toEqual(initial);
    expect(stream.stats).toEqual(stats);
    camera.position.z=-18.1;
    stream.update(camera,3);
    expect(sample).not.toHaveBeenCalled();
    expect(stream.stats).toMatchObject({generated:12,chunks:9});
    expect(scene.children).toHaveLength(initial.length);
    sample.mockRestore();
    stream.dispose();
  });

  it('matches synchronous generation after partial preparation, turns and teleports',()=>{
    const landscape={...createLandscape('alpine'),radius:2 as const,resolution:8,grass:32};
    const project={...createProject(),landscape};
    const scene=new THREE.Scene(), reference=new THREE.Scene(), camera=new THREE.PerspectiveCamera();
    const stream=new TerrainStream(scene), direct=new TerrainStream(reference);
    const buffers=(s:THREE.Scene)=>s.children.map(m=>[m.position.toArray(),m instanceof THREE.InstancedMesh
      ? m.instanceMatrix.array.subarray(0,m.count*16)
      : Object.values((m as THREE.Mesh).geometry.attributes).map(a=>a.array)]);
    for(const t of [stream,direct]) {
      t.sync(project,new Map());
      t.update(camera,0);
    }
    for(const [approachX,approachZ,x,z] of [[8,0,13,0],[24,8,24,-13],[32,-24,240,-240]]) {
      camera.position.set(approachX,0,approachZ);
      stream.update(camera,1);
      camera.position.set(x,0,z);
      for(const t of [stream,direct]) t.update(camera,2);
      expect(stream.stats).toEqual(direct.stats);
      expect(buffers(scene)).toEqual(buffers(reference));
    }
    stream.dispose();
    direct.dispose();
  });

  it('follows the visible player, uses preview cameras and releases old distributions on edits',()=>{
    const player=makeNode('box','hero',{position:[100,1,0],role:'player'});
    const {game,at}=setup({},[player]);
    expect(at(96,0)).toBeDefined();
    game.player!.visible=false;
    const preview=new THREE.PerspectiveCamera();
    preview.position.set(-42,2,150);
    game.updateEffects(1,preview);
    expect(at(-48,144)).toBeDefined();
    game.dispose();
    const l=createLandscape();
    const project={...createProject(),landscape:l};
    const editor=new GameScene(project);
    expect(editor.animated).toBe(true);
    editor.sync({...project,landscape:{...l,grass:0,trees:0}});
    expect(editor.animated).toBe(false);
    expect(editor.landscapeStats).toMatchObject({grass:0,trees:0});
    editor.sync(createProject());
    expect(editor.landscapeStats.chunks).toBe(0);
    editor.dispose();
  });

  it('keeps vegetation rooted, opens the route, and animates gusts using uniforms only',()=>{
    const l={...createLandscape('autumn'),trailWidth:4};
    const scene=new THREE.Scene(), camera=new THREE.PerspectiveCamera();
    const stream=new TerrainStream(scene);
    stream.sync({...createProject(),landscape:l},new Map());
    stream.update(camera,1,[5,0,0]);
    const plants=scene.children.filter(o=>o instanceof THREE.InstancedMesh);
    const tree=plants.find(m=>m.name==='Trees')!;
    const mat=tree.material as THREE.ShaderMaterial;
    expect(plants.every(m=>m.material===mat)).toBe(true);
    expect(mat.uniforms.breeze.value.x).toBeGreaterThan(0);
    const transform=new THREE.Matrix4(), point=new THREE.Vector3();
    let total=0;
    for(const m of plants) {
      total+=m.count;
      if(m.name!=='Trees') continue;
      for(let i=0;i<m.count;i++) {
        m.getMatrixAt(i,transform);
        point.setFromMatrixPosition(transform).add(m.position);
        expect(Math.abs(point.x)).toBeGreaterThanOrEqual(3.5);
        expect(point.y).toBeCloseTo(landscapeHeight(l,point.x,point.z),5);
      }
    }
    expect(total).toBe(stream.stats.grass+stream.stats.trees);
    const version=tree.instanceMatrix.version;
    stream.update(camera,6.75,[0,0,-3]);
    expect(mat.uniforms.breeze.value.y).toBeLessThan(0);
    expect(mat.uniforms.clockTime.value).toBe(6.75);
    expect(tree.instanceMatrix.version).toBe(version);
    stream.dispose();
  });

  it('uses procedural ground for CCD, soft particles and falling bodies even outside the render pool',()=>{
    const rope=createRope('line',6);
    rope.position=[8,1,0];
    rope.softBody!.pins=[];
    const {game}=setup({level:-1,amplitude:0},[
      rope,makeNode('sphere','probe',{position:[220,-.7,0],scale:[.1,.1,.1],
        body:{type:'dynamic',velocity:[0,-90,0],restitution:.8}}),
      makeNode('box','crate',{position:[-150,1,0],body:{type:'dynamic'}}),
    ]);
    game.step(1/120);
    expect(game.objects.get('probe')!.position.y).toBeGreaterThan(-.95);
    expect(game.physics.velocity('probe')![1]).toBeGreaterThan(0);
    for(let i=0;i<150;i++) game.step(1/120);
    expect(game.objects.get('crate')!.position.y).toBeCloseTo(-.5,2);
    expect(game.physics.softPoint('line',3)![1]).toBeCloseTo(-.96,2);
    expect(game.physics.softState('line')!.contacts).toContain(null);
    game.dispose();
  });

  it('moves a player across three alpine tile boundaries without losing support or requiring a physics block',()=>{
    const landscape={...createLandscape('alpine'),trailWidth:4.5};
    const game=new Game({...createProject(),landscape,radius:300,speed:8,
      nodes:[makeNode('box','hero',{role:'player',position:[0,.5,0]})],
      camera:{position:[0,3,8],target:[0,0,0]}});
    game.keys.add('w');
    for(let i=0;i<480;i++) {
      game.step(1/60);
      const {x,y,z}=game.player!.position;
      expect(y).toBeGreaterThan(landscapeHeight(landscape,x,z)+.495);
    }
    expect(game.player!.position.z).toBeLessThan(-60);
    expect(game.landscapeStats).toMatchObject({chunks:9,generated:18});
    game.dispose();
  });
});
