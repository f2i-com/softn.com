import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { Game } from '../src/game';
import { createProject, makeNode, validateProject } from '../src/project';
import { GameScene, renderGameFrame } from '../src/scene';

const level = (count=6) => ({
  ...createProject(), nodes:Array.from({length:count},(_,i)=>makeNode('box','b'+i,{
    position:[i*2,0,0], color:i%2?'#f67832':'#325cef',
  })),
});

function draw(game:GameScene,softnBackend?:string,prepareStreamed=true) {
  let children:THREE.Object3D[]=[];
  const renderer={softnBackend, render(scene:THREE.Scene){ children=scene.children.slice(); }} as unknown as THREE.WebGLRenderer;
  renderGameFrame(renderer,game.scene,game.camera,prepareStreamed);
  return children.filter((o):o is THREE.Mesh=>o instanceof THREE.Mesh);
}

describe('automatic GPU instancing',()=>{
  it('chooses batch detail without writing the scripted geometry and checks shared buffers once per pass',()=>{
    const project=level(30);
    for(const node of project.nodes)node.kind='sphere';
    const game=new Game({...project,sharePrimitives:true,autoLOD:true});
    game.camera.position.set(0,0,200);
    game.camera.lookAt(0,0,0);
    const mesh=game.objects.get('b0') as THREE.Mesh;
    const original=mesh.geometry,position=original.getAttribute('position');
    const proxy=Object.getOwnPropertyDescriptor(position,'version')!;
    const version=vi.fn(()=>proxy.value);
    Object.defineProperty(position,'version',{get:version,configurable:true});
    try {
      const geometry=vi.fn(()=>original);
      Object.defineProperty(mesh,'geometry',{get:geometry,configurable:true});
      const [batch]=draw(game,'webgpu');
      expect(batch.geometry).not.toBe(original);
      expect(game.worldStats.far).toBe(30);
      expect(version).toHaveBeenCalledOnce();
      expect(draw(game,'webgpu')).toEqual([batch]);
      expect(version).toHaveBeenCalledTimes(2);
    } finally {
      Object.defineProperty(position,'version',proxy);
      game.dispose();
    }
  });

  it.each(['attribute','array','index'] as const)('honours a version-zero %s replacement through LOD and resync',kind=>{
    const project={...level(),sharePrimitives:false,autoLOD:true};
    for(const node of project.nodes)node.kind='sphere';
    const game=new Game(project);
    game.camera.position.z=200;
    game.camera.lookAt(0,0,0);
    const mesh=game.objects.get('b2') as THREE.Mesh;
    const source=mesh.geometry,pos=source.attributes.position as THREE.BufferAttribute;
    try {
      expect(draw(game)).not.toContain(mesh);
      if(kind==='attribute')source.setAttribute('position',pos.clone());
      else if(kind==='array')pos.array=pos.array.slice();
      else source.setIndex(source.index!.clone());
      for(const resync of [false,true]) {
        if(resync)game.sync(project);
        const renderer={render(scene:THREE.Scene) {
          expect(scene.children).toContain(mesh);
          expect(mesh.geometry).toBe(source);
        }} as unknown as THREE.WebGLRenderer;
        renderGameFrame(renderer,game.scene,game.camera);
        expect(game.instanceStats.instances).toBe(5);
      }
    }finally{game.dispose();}
  });

  it('coalesces consecutive guest matrix and tint uploads without sending unchanged slots',()=>{
    vi.stubGlobal('__SOFTN_GAME_GUEST__',true);
    const game=new Game(level());
    try {
      const [batch]=draw(game,'webgpu') as THREE.InstancedMesh[];
      for(const i of [1,2,3,5])game.objects.get('b'+i)!.position.y++;
      for(const i of [0,3,4]) {
        const box=game.objects.get('b'+i) as THREE.Mesh<THREE.BufferGeometry,THREE.MeshStandardMaterial>;
        box.material.color.set('#e451ba');
      }
      draw(game,'webgpu');
      expect(batch.instanceMatrix.updateRanges).toEqual([{start:16,count:48},{start:80,count:16}]);
      expect(batch.instanceColor!.updateRanges).toEqual([{start:0,count:3},{start:9,count:6}]);
    } finally {
      game.dispose();
      vi.unstubAllGlobals();
    }
  });

  it('shares private geometry across guest cells while retaining independent matrices, colours and bounds',()=>{
    vi.stubGlobal('__SOFTN_GAME_GUEST__',true);
    const project=level(10);
    project.nodes.forEach((node,i)=>{
      node.position=[i<5 ? i : 12+i,0,-1];
      node.roughness=i<5 ? .25 : .75;
    });
    const game=new Game({...project,sharePrimitives:false,autoLOD:false,occlusionCulling:false,
      streaming:{cellSize:12,radius:1},camera:{position:[0,0,0],target:[0,0,-1],fov:48}});
    try {
      const [a,b]=draw(game,'webgpu') as THREE.InstancedMesh[];
      expect(a.count).toBe(5);
      expect(b.count).toBe(5);
      expect(a.geometry).toBe(b.geometry);
      expect(a.material).not.toBe(b.material);
      expect(a.instanceMatrix.array).not.toBe(b.instanceMatrix.array);
      expect(a.instanceColor!.array).not.toBe(b.instanceColor!.array);
      a.computeBoundingBox();
      b.computeBoundingBox();
      expect(a.boundingBox!.max.x).toBeLessThan(b.boundingBox!.min.x);
      const source=game.objects.get('b0') as THREE.Mesh;
      const pos=a.geometry.getAttribute('position');
      const before=pos.getX(0);
      source.geometry.scale(7,1,1);
      expect(draw(game,'webgpu')).toContain(source);
      expect(pos.getX(0)).toBe(before);
      expect(game.instanceStats.instances).toBe(9);
      const released=vi.spyOn(a.geometry,'dispose');
      const unload=vi.spyOn(a,'dispose');
      game.camera.position.x=72;
      game.updateWorld();
      expect(draw(game,'webgpu')).toHaveLength(0);
      expect(unload).toHaveBeenCalledOnce();
      expect(a.userData.softnInstanceSources).toHaveLength(0);
      expect(released).not.toHaveBeenCalled();
      game.camera.position.x=0;
      game.updateWorld();
      const [returned]=draw(game,'webgpu');
      expect(returned).not.toBe(a);
      expect(returned.geometry).toBe(a.geometry);
      expect(game.instanceStats.instances).toBe(10);
      game.dispose();
      expect(released).toHaveBeenCalledOnce();
    } finally {
      game.dispose();
      vi.unstubAllGlobals();
    }
  });

  it('keeps one guest buffer per unit primitive and detail variant until scene teardown',()=>{
    vi.stubGlobal('__SOFTN_GAME_GUEST__',true);
    const project={...level(32),autoLOD:true,sharePrimitives:true};
    const kinds=['box','sphere','cone','cylinder'] as const;
    project.nodes.forEach((node,i)=>{
      node.kind=kinds[Math.floor(i/8)];
      node.roughness=i%8<4 ? .25 : .75;
      node.position=[0,0,0];
    });
    const game=new Game(project);
    try {
      const buffers=new Set<THREE.BufferGeometry>();
      for (const z of [4,20,200,4]) {
        game.camera.position.set(0,0,z);
        game.camera.lookAt(0,0,0);
        const meshes=draw(game,'webgpu').filter(obj=>obj.visible);
        expect(meshes).toHaveLength(8);
        expect(new Set(meshes.map(mesh=>mesh.geometry)).size).toBe(4);
        for(const mesh of meshes)buffers.add(mesh.geometry);
      }
      expect(buffers.size).toBe(10);
      const released=[...buffers].map(geo=>vi.spyOn(geo,'dispose'));
      game.sync(project);
      for(const mesh of draw(game,'webgpu'))expect(buffers.has(mesh.geometry)).toBe(false);
      game.dispose();
      for(const spy of released)expect(spy).toHaveBeenCalledOnce();
    } finally {
      game.dispose();
      vi.unstubAllGlobals();
    }
  });

  it('keeps scripted replacement and deformed geometry out of the guest pool after sync',()=>{
    vi.stubGlobal('__SOFTN_GAME_GUEST__',true);
    const project={...level(8),sharePrimitives:false};
    const game=new Game(project);
    try {
      const a=game.objects.get('b0') as THREE.Mesh, b=game.objects.get('b1') as THREE.Mesh;
      a.geometry.scale(7,1,1);
      b.geometry.dispose();
      b.geometry=new THREE.BoxGeometry(4,1,1);
      game.sync(project);
      const meshes=draw(game,'webgpu');
      expect(meshes).toContain(a);
      expect(meshes).toContain(b);
      expect(game.instanceStats.instances).toBe(6);
      const batch=meshes.find(mesh=>(mesh as THREE.InstancedMesh).isInstancedMesh)!;
      batch.geometry.computeBoundingBox();
      expect(batch.geometry.boundingBox!.max.x).toBe(.5);
    } finally {
      game.dispose();
      vi.unstubAllGlobals();
    }
  });

  it('prepares one culled cell batch per guest draw and reuses its buffers at the real count',()=>{
    vi.stubGlobal('__SOFTN_GAME_GUEST__',true);
    const project=level(12);
    project.nodes.forEach((node,i)=>{node.position=[i<5 ? 12+i : 19+i,0,-9];});
    const game=new Game({...project,sun:0,autoLOD:false,streaming:{cellSize:12,radius:2},
      camera:{position:[0,0,0],target:[0,0,-1],fov:48}});
    const pass=()=>draw(game,'webgpu') as THREE.InstancedMesh[];
    try {
      expect(draw(game,'webgl')).toHaveLength(0);
      const [warm,...others]=pass();
      expect(others).toHaveLength(0);
      expect(warm.visible).toBe(false);
      expect(warm.count).toBe(0);
      expect(warm.userData.softnInstanceSources).toHaveLength(0);
      const matrix=warm.instanceMatrix, colour=warm.instanceColor!;
      expect(matrix.count).toBe(8);
      expect(colour.count).toBe(8);
      const versions=[matrix.version,colour.version];
      const [,next]=pass();
      expect(next.instanceMatrix.count).toBe(8);
      expect(next.visible).toBe(false);
      expect(pass()).toEqual([warm,next]);
      expect([matrix.version,colour.version]).toEqual(versions);
      expect(game.instanceStats).toEqual({instances:0,batches:0});

      const source=project.nodes.slice(0,5).map(n=>game.objects.get(n.id)!);
      game.camera.position.x=14;
      expect(pass()).toEqual([warm,next]);
      expect(game.instanceStats).toEqual({instances:5,batches:1});
      expect(warm.instanceMatrix).toBe(matrix);
      expect(warm.instanceColor).toBe(colour);
      expect(warm.visible).toBe(true);
      expect(warm.count).toBe(5);
      expect(warm.userData.softnInstanceSources).toEqual(source);
      expect(warm.geometry.getAttribute('position').array).not.toBe((source[0] as THREE.Mesh).geometry.attributes.position.array);
      const rgb=new THREE.Color(), pose=new THREE.Matrix4();
      warm.getColorAt(1,rgb);
      warm.getMatrixAt(4,pose);
      expect(rgb.getHexString()).toBe('f67832');
      expect(pose.elements[12]).toBe(16);
      const dispose=vi.spyOn(next,'dispose');
      game.camera.position.x=-24;
      game.updateWorld();
      expect(dispose).toHaveBeenCalledOnce();
      expect(pass()).toEqual([warm]);
    } finally {
      game.dispose();
      vi.unstubAllGlobals();
    }
  });

  it('warms only the predicted streamed detail levels without changing first-visible hysteresis',()=>{
    vi.stubGlobal('__SOFTN_GAME_GUEST__',true);
    const project=level(6);
    project.nodes.forEach((node,i)=>{
      node.kind='sphere';
      node.position=[24+i,0,-20];
      const size=i<3 ? .55 : 1.6;
      node.scale=[size,size,size];
    });
    const game=new Game({...project,sun:0,autoLOD:true,lodBias:1,occlusionCulling:true,
      streaming:{cellSize:24,radius:2},camera:{position:[0,0,0],target:[0,0,-1],fov:48}});
    const pass=()=>draw(game,'webgpu') as THREE.InstancedMesh[];
    try {
      expect(draw(game,'webgl2')).toHaveLength(0);
      expect(draw(game,'webgpu',false)).toHaveLength(0);
      const [far,...rest]=pass();
      expect(rest).toHaveLength(0);
      const [,medium]=pass();
      expect(pass()).toEqual([far,medium]);
      expect(far.geometry.index!.count).toBeLessThan(medium.geometry.index!.count);
      for(const batch of [far,medium])expect(batch).toMatchObject({count:0,visible:false});
      expect(game.worldStats).toMatchObject({near:0,medium:0,far:0,trianglesSaved:0});
      // This sphere now projects between the far enter and exit thresholds.
      // A speculative selection must not cause it to stay in the far band.
      game.objects.get('b0')!.scale.setScalar(.7);
      game.camera.position.x=27;
      expect(pass()).toEqual([far,medium]);
      expect(game.worldStats).toMatchObject({near:0,medium:4,far:2});
      expect(far.count).toBe(2);
      expect(medium.count).toBe(4);
      expect(game.instanceStats).toMatchObject({instances:6,batches:2});
    } finally {
      game.dispose();
      vi.unstubAllGlobals();
    }
  });

  it('retains uploaded detail batches without drawing them until a guest returns to that band',()=>{
    vi.stubGlobal('__SOFTN_GAME_GUEST__',true);
    const project=level();
    const game=new Game({...project,autoLOD:true,
      nodes:project.nodes.map(n=>({...n,kind:'sphere' as const}))});
    try {
      game.camera.position.set(0,0,4);
      game.camera.lookAt(0,0,0);
      const [near]=draw(game) as THREE.InstancedMesh[];
      expect(near.count).toBe(6);
      expect(near.instanceMatrix.count).toBe(6);
      const dispose=vi.spyOn(near,'dispose');
      game.camera.position.z=200;
      const away=draw(game);
      expect(away).toContain(near);
      expect(near.visible).toBe(false);
      expect(near.count).toBe(0);
      expect(game.instanceStats).toEqual({instances:6,batches:1});
      expect(near.userData.softnInstanceSources).toHaveLength(0);
      game.camera.position.z=4;
      expect(draw(game).filter(mesh=>mesh.visible)).toEqual([near]);
      expect(near.count).toBe(6);
      game.dispose();
      expect(dispose).toHaveBeenCalledOnce();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('keeps identities, materials and simulation separate and skips unchanged uploads',()=>{
    const project=level(), game=new Game(project);
    const logical=game.scene.children;
    const first=game.objects.get('b0') as THREE.Mesh<THREE.BufferGeometry,THREE.MeshStandardMaterial>;
    const [batch]=draw(game) as THREE.InstancedMesh[];
    expect(game.instanceStats).toEqual({instances:6,batches:1});
    expect(batch.isInstancedMesh).toBe(true);
    expect(game.scene.children).toBe(logical);
    expect(logical).toContain(first);
    expect(logical).not.toContain(batch);
    expect(first.parent).toBe(game.scene);
    expect(batch.castShadow && batch.receiveShadow).toBe(true);
    const color=new THREE.Color();
    batch.getColorAt(1,color);
    expect(color.getHexString()).toBe('f67832');
    const versions=()=>[batch.instanceMatrix.version,batch.instanceColor!.version];
    expect(versions()).toEqual([1,1]);
    draw(game);
    expect(versions()).toEqual([1,1]);
    first.material.color.set('#0ba121');
    draw(game);
    expect(versions()).toEqual([1,2]);
    batch.computeBoundingSphere();
    first.position.set(2,7,8);
    first.rotation.y=.1;
    first.scale.set(3,4,5);
    draw(game);
    expect(versions()).toEqual([2,2]);
    expect(batch.boundingSphere).toBeNull();
    const transform=new THREE.Matrix4();
    batch.getMatrixAt(0,transform);
    expect(transform.elements).toEqual(Array.from(new Float32Array(first.matrix.elements)));
    first.visible=false;
    draw(game);
    expect(batch.count).toBe(5);
    batch.getColorAt(0,color);
    expect(color.getHexString()).toBe('f67832');
    game.restart();
    draw(game);
    expect(batch.count).toBe(6);
    expect(project.nodes[0].position).toEqual([0,0,0]);
    const dispose=[batch,batch.geometry,batch.material as THREE.Material].map(o=>vi.spyOn(o,'dispose'));
    game.dispose();
    for(const spy of dispose)expect(spy).toHaveBeenCalledOnce();
  });

  it('handles script changes, enclosing surfaces, removal and hidden batches',()=>{
    const project=level(10);
    project.nodes[9].position=[0,0,0];
    project.nodes[9].scale=[80,80,80];
    const game=new Game(project);
    game.setPlayQuality('performance');
    const objects=[...game.objects.values()] as THREE.Mesh<THREE.BufferGeometry,THREE.MeshStandardMaterial>[];
    objects[0].material.metalness=.6;
    objects[1].material.transparent=true;
    objects[2].add(new THREE.Group());
    objects[3].geometry.getAttribute('position').needsUpdate=true;
    objects[4].removeFromParent();
    objects[5].scale.x=-1;
    const meshes=draw(game);
    expect(game.instanceStats.instances).toBe(3);
    for(const index of [0,1,2,3,5,9])expect(meshes).toContain(objects[index]);
    expect(meshes).not.toContain(objects[4]);
    for(const i of [6,7,8])objects[i].visible=false;
    draw(game);
    expect(game.instanceStats).toEqual({instances:0,batches:0});
    game.dispose();
  });

  it('restores the logical scene on errors and partitions long courses into bounded draws',()=>{
    const project=level(250), game=new Game({...project,sharePrimitives:true});
    const children=game.scene.children;
    const renderer={render(){throw new Error('interrupted');}} as unknown as THREE.WebGLRenderer;
    expect(()=>renderGameFrame(renderer,game.scene,game.camera)).toThrow('interrupted');
    expect(game.scene.children).toBe(children);
    expect(draw(game)).toHaveLength(4);
    expect(game.instanceStats).toEqual({instances:250,batches:4});
    for(const mesh of draw(game) as THREE.InstancedMesh[]) {
      expect(mesh.count).toBeLessThanOrEqual(64);
      mesh.computeBoundingBox();
      expect(mesh.boundingBox!.getSize(new THREE.Vector3()).x).toBeLessThan(128);
    }
    game.dispose();
  });

  it('respects opt-out, editor draws, incompatible materials and project validation',()=>{
    const project=level();
    expect(()=>validateProject({...project,instancing:'false'})).toThrow();
    const editor=new GameScene(project);
    expect(draw(editor)).toHaveLength(6);
    editor.dispose();
    const game=new Game({...project,instancing:false});
    expect(draw(game)).toHaveLength(6);
    game.dispose();
    project.nodes[0].roughness=.1;
    project.nodes[1].roughness=.1;
    project.nodes[2].metalness=.1;
    const mixed=new Game(project);
    expect(draw(mixed)).toHaveLength(6);
    mixed.dispose();
  });
});
