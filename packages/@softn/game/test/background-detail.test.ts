import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DetailLevels } from '../src/detail';
import { makeNode } from '../src/project';

function grid(n:number) {
  const data:number[]=[];
  for(let i=0;i<n;i++)for(let j=0;j<n;j++) {
    const a=i/n,b=j/n,c=(i+1)/n,d=(j+1)/n;
    data.push(a,b,0,c,b,0,c,d,0,a,b,0,c,d,0,a,d,0);
  }
  return new THREE.BufferGeometry().setAttribute('position',new THREE.Float32BufferAttribute(data,3));
}

function fixture(n=30, count=1) {
  const scene=new THREE.Scene();
  const camera=new THREE.PerspectiveCamera(90,1,.1,500);
  const meshes=Array.from({length:count},()=>{
    const mesh=new THREE.Mesh(grid(n),new THREE.MeshStandardMaterial());
    mesh.position.set(-.5,-.5,-32);
    scene.add(mesh);
    return mesh;
  });
  const nodes=meshes.map((_,i)=>makeNode('mesh','grid'+i));
  const objects=new Map(nodes.map((node,i)=>[node.id,meshes[i]]));
  const levels=new DetailLevels(1);
  levels.add(nodes,objects);
  const mesh=meshes[0],source=mesh.geometry;
  const draw=()=>{
    levels.begin(scene,camera);
    const result=mesh.geometry;
    levels.end();
    return result;
  };
  return {levels,mesh,source,draw,nodes,objects};
}

describe('background mesh simplification in the ZIPP guest',()=>{
  beforeEach(()=>{
    vi.useFakeTimers();
    vi.stubGlobal('__SOFTN_GAME_GUEST__',true);
  });
  afterEach(()=>{
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('renders the source between slices and publishes normals and positions together',()=>{
    const {levels,mesh,source,draw}=fixture();
    const clock=vi.spyOn(performance,'now').mockReturnValue(0);
    const original=source.attributes.position.array.slice();
    const clustering=vi.spyOn(THREE.BufferGeometry.prototype,'setAttribute');
    expect(draw()).toBe(source);
    expect(draw()).toBe(source);
    expect(levels.pending).toBe(1);
    expect(vi.getTimerCount()).toBe(1);
    expect(levels.stats.trianglesSaved).toBe(0);
    expect(clustering).not.toHaveBeenCalled();
    // The first slice expires well before it can finish this grid.
    let now=0;
    clock.mockImplementation(()=>now+=3);
    vi.advanceTimersToNextTimer();
    expect(draw()).toBe(source);
    expect(levels.pending).toBe(1);
    vi.runAllTimers();
    expect(levels.pending).toBe(0);
    const simplified=draw();
    expect(mesh.geometry).toBe(source);
    expect(source.attributes.position.array).toEqual(original);
    expect(simplified.attributes.position.count).toBe(162*3);
    expect(simplified.attributes.normal.count).toBe(162*3);
    expect(simplified.attributes.normal.getZ(0)).toBeCloseTo(1);
    expect(simplified.boundingSphere!.radius).toBeCloseTo(Math.SQRT1_2);
    expect(levels.stats).toMatchObject({far:1,near:0,trianglesSaved:1638});
    expect(draw()).toBe(simplified);
    expect(vi.getTimerCount()).toBe(0);
    const release=vi.spyOn(simplified,'dispose');
    levels.dispose();
    expect(release).toHaveBeenCalledOnce();
  });

  it('cancels the previous distance band and restores full detail at close range',()=>{
    const {levels,mesh,source,draw}=fixture(64);
    vi.spyOn(performance,'now').mockReturnValue(0);
    draw();
    vi.advanceTimersToNextTimer();
    expect(levels.pending).toBe(1);
    mesh.position.z=-8;
    expect(draw()).toBe(source);
    vi.runAllTimers();
    expect(draw().attributes.position.count).toBe(800*3);
    expect(levels.stats.medium).toBe(1);
    mesh.position.z=-32;
    expect(draw()).toBe(source);
    expect(levels.pending).toBe(1);
    mesh.position.z=-2;
    expect(draw()).toBe(source);
    expect(levels.pending).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    levels.dispose();
  });

  it.each(['edited','replaced','removed','hidden','disposed'])('drops unfinished data for a mesh that is %s',mode=>{
    const {levels,mesh,source,draw,nodes,objects}=fixture(64);
    vi.spyOn(performance,'now').mockReturnValue(0);
    draw();
    vi.advanceTimersToNextTimer();
    expect(levels.pending).toBe(1);
    if(mode==='edited')source.attributes.position.needsUpdate=true;
    if(mode==='replaced')source.setAttribute('position',source.attributes.position.clone());
    if(mode==='removed')levels.remove(nodes,objects);
    if(mode==='hidden')mesh.visible=false;
    if(mode==='disposed')levels.dispose();
    const publish=vi.spyOn(THREE.BufferGeometry.prototype,'setAttribute');
    vi.runAllTimers();
    expect(publish).not.toHaveBeenCalled();
    expect(draw()).toBe(source);
    expect(levels.pending).toBe(0);
    levels.dispose();
  });

  it('bounds the queue, drains serially and skips ineffective reductions',()=>{
    const {levels,draw,source}=fixture(8,35);
    draw();
    expect(levels.pending).toBe(32);
    expect(vi.getTimerCount()).toBe(1);
    vi.runAllTimers();
    expect(draw()).toBe(source);
    expect(levels.pending).toBe(3);
    vi.runAllTimers();
    expect(draw()).toBe(source);
    expect(levels.pending).toBe(0);
    levels.dispose();
  });

  it('keeps deterministic headless drawings without timers',()=>{
    vi.stubGlobal('__SOFTN_GAME_GUEST__',false);
    const {levels,draw}=fixture();
    expect(draw().attributes.position.count).toBe(162*3);
    expect(levels.pending).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
    levels.dispose();
  });
});
