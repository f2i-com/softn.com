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

function draw(game:GameScene) {
  let children:THREE.Object3D[]=[];
  const renderer={render(scene:THREE.Scene){ children=scene.children.slice(); }} as unknown as THREE.WebGLRenderer;
  renderGameFrame(renderer,game.scene,game.camera);
  return children.filter((o):o is THREE.Mesh=>o instanceof THREE.Mesh);
}

describe('automatic GPU instancing',()=>{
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
