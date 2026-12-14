import { expect,it } from 'vitest';
import { Game } from '../src/game';
import { archiveScene,createProject,makeNode,validateProject,type GameProject } from '../src/project';
import { NavigationWorld } from '../src/navigation';
import { bakeNavigationMesh } from '../src/navigation-mesh';
import { primitiveMesh } from '../src/modeling';

function level():GameProject {
  const p=createProject();
  p.navigation={cellSize:.5,radius:.2,show:true};
  p.nodes=[
    makeNode('box','court',{position:[0,-.5,0],scale:[10,1,8],navigation:{type:'surface'}}),
    makeNode('box','screen',{position:[0,.5,0],scale:[1,1,3],navigation:{type:'obstacle'}}),
    makeNode('sphere','guide',{position:[-4,.5,0],navigation:{type:'agent',speed:5,target:'exit',offset:.5}}),
    makeNode('sphere','exit',{position:[4,.5,0]})
  ];
  return p;
}

it('bakes world-space polygon centres once for export and routes around a yawed screen',()=>{
  const p=level();
  p.nodes[1].rotation[1]=20;
  const w=new NavigationWorld(p);
  const path=w.findPath([-4,0,0],[4,0,0]);
  expect(path.length).toBeGreaterThan(2);
  expect(path.some(pt=>Math.abs(pt[2])>=1.75)).toBe(true);
  expect(path[0]).toEqual([-4,0,0]);
  expect(path.at(-1)).toEqual([4,0,0]);
  expect(w.closestPoint([0,0,0],.25)).toBeUndefined();
  expect(w.closestPoint([-7,2,0])?.[0]).toBeCloseTo(-4.75);
  expect(w.findPath([-6,0,0],[3,0,0])).toEqual([]);
  const archive=validateProject(JSON.parse(JSON.stringify(archiveScene(p).scene)));
  expect(archive.navigation?.mesh).toEqual(w.mesh);
  expect(archive.navigation?.show).toBeUndefined();
  expect(p.navigation?.mesh).toBeUndefined();
});

function decks(){
  const p=level();
  p.nodes.push(makeNode('box','deck',{position:[0,2.9,0],scale:[10,.2,8],navigation:{type:'surface'}}));
  return p;
}

it('keeps stacked floors separate, carves only the occupied floor and tests the underside for headroom',()=>{
  const p=decks();
  p.nodes[1].scale[2]=8;
  const w=new NavigationWorld(p);
  expect(w.mesh?.levels).toBe(2);
  expect(w.findPath([-4,0,0],[4,0,0])).toEqual([]);
  expect(w.findPath([-4,3,0],[4,3,0])).toHaveLength(4);
  expect(w.findPath([-4,0,0],[-4,3,0])).toEqual([]);
  expect(w.closestPoint([-4,2.8,0])?.[1]).toBe(3);
  expect(w.closestPoint([-4,.2,0])?.[1]).toBe(0);
  p.navigation!.height=2.9;
  expect(bakeNavigationMesh(p)!.heights.every(h=>h===3)).toBe(true);
});

it('routes across a ramp where the floor index changes',()=>{
  const p=decks();
  p.nodes[4].scale=[4,.2,8];p.nodes[4].position[0]=3;
  p.nodes.push(makeNode('mesh','ramp',{navigation:{type:'surface'},
    mesh:{vertices:[[-5,0,-1],[-5,0,1],[1,3,1],[1,3,-1]],faces:[[0,1,2,3]]},position:[0,0,0]}));
  const path=new NavigationWorld(p).findPath([-4.75,0,0],[4,3,0]);
  expect(path.some(p=>p[1]>1 && p[1]<2)).toBe(true);
  expect(path.at(-1)).toEqual([4,3,0]);
});

it('traverses directional level links at agent speed and validates archived adjacency',()=>{
  const p=decks(),a:[number,number,number]=[-3.75,0,.25],b:[number,number,number]=[-3.75,3,.25];
  p.nodes[2].position=[-3.75,.5,.25];
  p.nodes[3].position=b;
  p.nodes.push(makeNode('box','lift',{position:a,navigation:{type:'link',target:'exit',bidirectional:false}}));
  const g=new Game(p);g.restart();
  expect(g.navigation.findPath(b,a)).toEqual([]);
  g.step(.1);
  expect(g.objects.get('guide')!.position.y).toBeCloseTo(1);
  for(let i=0;i<6;i++)g.step(.1);
  expect(g.navigation.state('guide')?.status).toBe('arrived');
  g.dispose();
  const saved=validateProject(JSON.parse(JSON.stringify(archiveScene(p).scene)));
  saved.navigation!.mesh!.edges![0]=[999999];
  expect(()=>validateProject(saved)).toThrow(/navigation mesh/);
  p.nodes.at(-1)!.navigation={type:'link',target:'exit'};
  expect(new NavigationWorld(p).findPath(b,a)).toEqual([b,a]);
});

it('waits for a moving obstacle, follows a moving target and resets the route',()=>{
  const p=level();
  p.nodes[1].scale[2]=8;
  const g=new Game(p),nav=g.navigation;
  g.restart();
  g.step(.1);
  expect(nav.state('guide')?.status).toBe('blocked');
  const guide=g.objects.get('guide')!;
  expect(guide.position.x).toBe(-4);
  g.objects.get('screen')!.position.y=3;
  for(let i=0;i<21;i++)g.step(.1);
  expect(nav.state('guide')?.status).toBe('arrived');
  expect(guide.position.toArray()).toEqual([4,.5,0]);
  g.objects.get('exit')!.position.z=2;
  for(let i=0;i<8;i++)g.step(.1);
  expect(guide.position.toArray()).toEqual([4,.5,2]);
  nav.stop('guide');
  expect(nav.state('guide')).toBeUndefined();
  g.restart();
  expect(nav.state('guide')?.status).toBe('blocked');
  expect(guide.position.x).toBe(-4);
  expect(nav.moveTo('guide',[NaN,0,0])).toBe(false);
  g.dispose();
});

it('rejects diagonal squeezes and steps that exceed the height limit',()=>{
  const p=createProject();
  const mesh={cell:1,x:0,z:0,rows:2,cols:2,heights:[0,null,null,0]};
  p.navigation={mesh,maxSlope:0,stepHeight:.4};
  const path=()=>new NavigationWorld(p).findPath([.5,0,.5],[1.5,0,1.5]);
  expect(path()).toEqual([]);
  mesh.heights=[0,1,1,0];
  expect(path()).toEqual([]);
  mesh.heights=[0,.35,.35,0];
  expect(path()).toHaveLength(3);
});

it('uses mesh triangles and transformed terrain, respects slope, radius and the cell cap',()=>{
  const p=level();
  p.nodes=[makeNode('mesh','ramp',{mesh:primitiveMesh('box'),scale:[6,.1,4],
    rotation:[0,25,15],navigation:{type:'surface'}})];
  p.navigation={...p.navigation,maxSlope:10};
  expect(bakeNavigationMesh(p)?.heights.every(h=>h===null)).toBe(true);
  p.navigation.maxSlope=25;
  expect(bakeNavigationMesh(p)?.heights.some(h=>h!==null && h>.3)).toBe(true);
  p.nodes=[makeNode('terrain','lawn',{terrain:{size:4,resolution:1,heights:[0,1,0,1]},
    position:[0,2,0],rotation:[0,90,0],navigation:{type:'surface'}})];
  const w=new NavigationWorld(p);
  expect(w.closestPoint([0,0,-1])![1]).toBeGreaterThan(w.closestPoint([0,0,1])![1]);
  p.navigation.radius=1;
  expect(bakeNavigationMesh(p)?.heights.filter(h=>h!==null)).toHaveLength(16);
  p.nodes[0].scale=[100,1,100];
  p.navigation.cellSize=.05;
  expect(bakeNavigationMesh(p)!.heights.length).toBeLessThanOrEqual(16384);
});

it('distinguishes shallow stairs from a steep ramp even with a high slope allowance',()=>{
  const p=level();
  p.navigation={radius:0,cellSize:1,maxSlope:80,stepHeight:.1};
  p.nodes=[-1,1].map((x,i)=>makeNode('box','step'+i,{scale:[2,1,4],position:[x,i*.5,0],navigation:{type:'surface'}}));
  const path=()=>new NavigationWorld(p).findPath([-1,0,0],[1,0,0]);
  expect(path()).toEqual([]);
  expect(archiveScene(p).scene.navigation?.mesh?.seams).toContain(1);
  p.navigation.stepHeight=.5;
  expect(path().length).toBeGreaterThan(1);
});

it('rejects malformed meshes, references and unbounded camera effects',()=>{
  const p=level();
  expect(()=>validateProject({...p,navigation:{mesh:{cols:100000,rows:1}}})).toThrow(/navigation mesh/);
  expect(()=>validateProject({...p,nodes:p.nodes.slice(0,-1)})).toThrow(/navigation role/);
  expect(()=>validateProject({...p,navigation:{radius:-2}})).toThrow(/navigation mesh/);
  for(const lens of [{mist:-1},{scattering:NaN},{mistColor:'red'},{reflections:2},{occlusionRadius:1000}])
    expect(()=>validateProject({...p,lens})).toThrow(/colour/);
});
