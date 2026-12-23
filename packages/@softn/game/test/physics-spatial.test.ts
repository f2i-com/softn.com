import { describe, expect, it } from 'vitest';
import { Raycaster, Vector3 } from 'three';
import { Game, createProject, makeNode, validateProject, createCloth, createRope, createVehicleSettings,
  spatialTreeThreshold, type GameNode, type PhysicsContact, type PhysicsSettings } from '../src';

const dt=1/120;
const town=(n:number) => Array.from({length:n},(_,i)=>makeNode('box','block'+i,{
  position:[80,3,3*i],body:{type:'static'},
}));
const world=(nodes:GameNode[],broadPhase:PhysicsSettings['broadPhase']='auto',physics:PhysicsSettings={})=>{
  const events:PhysicsContact[]=[];
  const game=new Game({...createProject(),nodes,sharePrimitives:true,physics:{gravity:0,floor:null,...physics,broadPhase}},
    {contact:(_,e)=>events.push(e)});
  const tick=(n=1)=>{ for(let i=0;i<n;i++) game.step(dt); };
  return {game,events,tick,physics:game.physics,object:(id:string)=>game.objects.get(id)!};
};
type World=ReturnType<typeof world>;
function sameState(a:World,b:World,ids:string[]) {
  for(const id of ids) {
    expect(a.object(id).position.toArray()).toEqual(b.object(id).position.toArray());
    expect(a.object(id).quaternion.toArray()).toEqual(b.object(id).quaternion.toArray());
    expect(a.physics.velocity(id)).toEqual(b.physics.velocity(id));
    expect(a.physics.angularVelocity(id)).toEqual(b.physics.angularVelocity(id));
    expect(a.physics.contactsFor(id)).toEqual(b.physics.contactsFor(id));
  }
  expect(a.events).toEqual(b.events);
  a.events.length=b.events.length=0;
}

describe('spatial broad phase',()=>{
  it('keeps small worlds on the sweep, counts hidden registrations, validates overrides and resets diagnostics',()=>{
    const nodes=town(spatialTreeThreshold);
    nodes[0].hidden=true;
    expect(world(nodes.slice(1)).physics.spatialStats().mode).toBe('sweep');
    expect(world(nodes,'sweep').physics.spatialStats().nodes).toBe(0);
    expect(world([],'tree').physics.spatialStats()).toMatchObject({mode:'tree',nodes:0});
    const {physics,tick,game}=world(nodes);
    expect(physics.spatialStats()).toMatchObject({mode:'tree',nodes:2*nodes.length-1,bodies:nodes.length,rebuilds:1});
    physics.overlapSphere([80,3,4],3);
    const stats=physics.spatialStats();
    expect(stats.queryChecks).toBeGreaterThan(0);
    stats.queryChecks=10000;
    expect(physics.spatialStats().queryChecks).toBeLessThan(nodes.length);
    tick();
    expect(physics.spatialStats().queryChecks).toBe(0);
    game.restart();
    expect(physics.spatialStats()).toMatchObject({refits:0,rebuilds:1});
    game.dispose();
    expect(physics.spatialStats()).toMatchObject({nodes:0,bodies:0});
    expect(()=>validateProject({...createProject(),physics:{broadPhase:'partition'}})).toThrow(/broad phase/);
  });

  it('prunes a 512-body corridor with a single shared X projection without changing any contacts',()=>{
    const nodes=town(512);
    for(let i=0;i<nodes.length;i+=8) nodes[i].body={type:'dynamic',velocity:[.1,0,0]};
    const a=world(nodes), b=world(nodes,'sweep');
    a.tick(2); b.tick(2);
    const tree=a.physics.spatialStats(), sweep=b.physics.spatialStats();
    expect(tree.nodes).toBeLessThan(2*nodes.length);
    expect(sweep.pairChecks).toBeGreaterThan(120000);
    expect(tree.pairChecks).toBeLessThan(sweep.pairChecks/100);
    expect(tree.pairs).toBe(sweep.pairs);
    sameState(a,b,['block0','block504']);
  });

  it('observes static pose edits and visibility immediately, preserves tie order, query masks and infinite rays',()=>{
    const nodes=[
      ...town(100),
      makeNode('box','first',{position:[0,2,0],body:{type:'static',layer:3}}),
      makeNode('box','second',{position:[0,2,0],body:{type:'dynamic'}}),
      makeNode('box','trigger',{hidden:true,position:[0,4,0],body:{type:'static',sensor:true}}),
    ];
    const {physics,object,tick}=world(nodes);
    expect(physics.raycast([0,6,0],[0,-1,0])?.id).toBe('first');
    expect(physics.raycast([0,6,0],[0,-1,0],Infinity,{mask:1})?.id).toBe('second');
    expect(physics.overlapSphere([0,2,0],.2)).toEqual(['first','second']);
    object('first').position.x=15;
    physics.surfaceVelocity('first',[16,0,0]);
    object('first').position.x=0;
    expect(physics.overlapSphere([0,2,0],.2)).toEqual(['first','second']);
    object('trigger').visible=true;
    expect(physics.raycast([0,6,0],[0,-1,0],2,{sensors:true})?.id).toBe('trigger');
    object('first').position.x=9;
    object('first').rotation.z=Math.PI/4;
    expect(physics.raycast([9,6,0],[0,-1,0])?.distance).toBeCloseTo(4-Math.SQRT1_2);
    expect(physics.overlapSphere([0,2,0],.3)).toEqual(['second']);
    object('second').position.x=9;
    expect(physics.overlapSphere([9,2,0],.1)).toEqual(['first','second']);
    tick();
    expect(physics.contactsFor('second')[0].b).toBe('first');
    object('first').visible=false;
    tick();
    expect(physics.contactsFor('second')).toEqual([]);
  });

  it('matches the sweep during rotating compound CCD, moving sensor crossings and a second impact in one tick',()=>{
    const nodes=[
      ...town(72),
      makeNode('box','spin',{position:[0,0,0],body:{type:'dynamic',angularVelocity:[0,0,40],
        colliders:[{shape:'sphere',radius:.06,offset:[2,0,0]},{shape:'sphere',radius:.06,offset:[-2,0,0]}]}}),
      makeNode('box','pole',{position:[1.97,.32,0],scale:[.1,.04,.2],body:{type:'static',sensor:true}}),
      makeNode('sphere','ball',{position:[0,4,0],scale:[.1,.1,.1],body:{type:'dynamic',velocity:[90,0,0],restitution:1}}),
      makeNode('box','gate',{position:[.23,4,0],scale:[.02,1,1],body:{type:'kinematic',sensor:true,velocity:[-30,0,0]}}),
      ...[-1,1].map(i=>makeNode('box','wall'+i,{position:[i*.24,4,0],scale:[.04,1,1],body:{type:'static'}})),
    ];
    const a=world(nodes), b=world(nodes,'sweep');
    a.tick(); b.tick();
    expect(a.events.some(e=>e.b==='pole')).toBe(true);
    expect(a.events.some(e=>e.b==='gate')).toBe(true);
    expect(a.events.filter(e=>e.b?.startsWith('wall')).length).toBe(2);
    expect(a.physics.spatialStats().sweepChecks).toBeLessThan(b.physics.spatialStats().sweepChecks/3);
    sameState(a,b,['ball','spin','gate']);
    a.tick(20); b.tick(20);
    sameState(a,b,['ball','spin','gate']);
  });

  it('resumes in rank order if a correction reaches a sensor outside the initial moving bounds',()=>{
    // The lid's left edge is between the deck's and the ball's. The
    // correction from the deck lifts the ball through the lid's sensor
    // before the ball itself starts its turn and tests the right sensor.
    const nodes=[
      ...town(100),
      makeNode('box','deck',{position:[0,0,0],scale:[8,1,4],body:{type:'static'}}),
      makeNode('box','lid',{position:[0,1.32,0],scale:[2,.1,2],body:{type:'static',sensor:true}}),
      makeNode('sphere','ball',{position:[0,.15,0],scale:[1,1,1],body:{type:'dynamic'}}),
      makeNode('box','right',{position:[.1,1.3,0],scale:[.2,.1,1],body:{type:'static',sensor:true}}),
    ];
    const a=world(nodes,'tree'), b=world(nodes,'sweep');
    a.tick(); b.tick();
    expect(a.events.map(e=>e.b)).toEqual(['deck','lid','right']);
    sameState(a,b,['ball']);
  });

  it.each([6,3.1])('keeps sensors at y=%s ordered after a penetration displaces a body past its neighbor',y=>{
    // Initial left edges: wall -2.8, entry -.8, ball -.3, rider -.2,
    // exit .3. Resolving the wall shifts the ball beyond entry's right edge.
    // Entry must still test the rider, even though it follows the ball.
    // At y=3.1 the padded tree leaf includes the ball too, so both broad
    // phases encounter the displaced edge. At y=6 only the sweep sees it.
    const nodes=[
      ...town(90),
      makeNode('box','wall',{position:[-1.35,2,0],scale:[2.9,2,2],body:{type:'static'}}),
      makeNode('box','entry',{position:[-.4,y,0],scale:[.8,1,1],body:{type:'static',sensor:true}}),
      makeNode('sphere','ball',{position:[.2,2,0],scale:[1,1,1],body:{type:'dynamic'}}),
      makeNode('box','rider',{position:[.3,y,0],scale:[1,1,1],body:{type:'kinematic'}}),
      makeNode('box','exit',{position:[.5,y,0],scale:[.4,1,1],body:{type:'static',sensor:true}}),
    ];
    const a=world(nodes,'tree'), b=world(nodes,'sweep');
    a.tick(); b.tick();
    for(const w of [a,b]) expect(w.events.filter(e=>e.sensor).map(e=>e.a)).toEqual(['entry','exit']);
    sameState(a,b,['ball','rider']);
  });

  it('retains sweep order when callbacks hide and relocate static sensors between substeps',()=>{
    const nodes=[
      ...town(150),
      makeNode('box','left',{position:[-2,0,0],body:{type:'static',sensor:true}}),
      makeNode('box','first',{position:[0,0,0],body:{type:'kinematic',sensor:true}}),
      makeNode('box','middle',{position:[0,0,0],body:{type:'static',sensor:true}}),
      makeNode('box','second',{position:[0,0,0],body:{type:'dynamic',sensor:true}}),
      makeNode('box','right',{position:[2,0,0],body:{type:'static',sensor:true}}),
    ];
    const a=world(nodes,'tree'), b=world(nodes,'sweep');
    for (const w of [a,b]) {
      let stage=0;
      w.physics.step(dt*4,0,0,()=>{
        if (++stage===1) {
          w.object('middle').visible=false;
          w.object('left').position.x=w.object('right').position.x=0;
        } else if (stage===2) {
          w.object('middle').visible=true;
          w.object('first').visible=false;
        } else if (stage===3) {
          w.object('first').visible=true;
          w.object('left').position.x=-2;
        }
      });
    }
    expect(a.events.length).toBeGreaterThan(12);
    sameState(a,b,['first','second']);
  });

  it('refits after constraint corrections and external teleports, then rebalances without losing sleeping contacts',()=>{
    const nodes=[
      ...town(68),
      makeNode('box','deck',{position:[0,0,0],scale:[12,1,10],body:{type:'static'}}),
      ...Array.from({length:5},(_,i)=>makeNode('box','cube'+i,{position:[0,i+.9,0],body:{type:'dynamic'}})),
      makeNode('box','shuttle',{position:[-4,12,4],body:{type:'kinematic',velocity:[7,0,0]}}),
    ];
    const a=world(nodes,'tree',{gravity:12}), b=world(nodes,'sweep',{gravity:12});
    for(let j=0;j<6;j++) {
      for(const w of [a,b]) {
        for(let i=0;i<30;i++) w.object('block'+i).position.x=80+j*5;
        w.tick(45);
      }
      sameState(a,b,['cube0','cube2','cube4','shuttle']);
    }
    expect(a.physics.spatialStats().rebuilds).toBeGreaterThan(1);
    for(const w of [a,b]) { w.object('deck').position.y=-4; w.tick(3); }
    sameState(a,b,['cube0','cube4']);
  });

  it('filters soft collision regions and vehicle suspension casts while preserving reaction and wheel order',()=>{
    const rope=createRope('line',1,2,.1);
    rope.position=[-1.6,3,0];
    rope.softBody={mode:'rope',twoWay:true,stiffness:0,bend:0,radius:.1,mass:2,damping:0,pins:[{index:0}]};
    const cloth=createCloth('flag',5,5);
    cloth.position=[10,3,0];
    const nodes=[...town(75),rope,cloth,
      makeNode('box','crate',{position:[0,3,0],body:{type:'dynamic'}}),
      makeNode('box','deck',{position:[-5,-.5,0],scale:[8,1,20],body:{type:'static'}}),
      makeNode('box','car',{position:[-5,.84,0],scale:[1.8,.6,3],body:{type:'dynamic',vehicle:createVehicleSettings()}}),
    ];
    const a=world(nodes,'tree',{gravity:12}), b=world(nodes,'sweep',{gravity:12});
    for(const w of [a,b]) { w.physics.softImpulse('line',[6,0,0],1); w.tick(); }
    expect(a.physics.softState('line')!.reactions[0].body).toBe('crate');
    expect(a.physics.softState('line')).toEqual(b.physics.softState('line'));
    expect(a.physics.spatialStats().queryChecks).toBeLessThan(b.physics.spatialStats().queryChecks/10);
    a.tick(70); b.tick(70);
    expect(a.physics.vehicleState('car')!.wheels[0].support).toBe('deck');
    expect(a.physics.vehicleState('car')).toEqual(b.physics.vehicleState('car'));
    expect(a.physics.softState('flag')).toEqual(b.physics.softState('flag'));
    sameState(a,b,['car','crate']);
  });

  it('prunes tiled water volumes and refits moving tanks before buoyancy calculations',()=>{
    const nodes=[...Array.from({length:72},(_,i)=>makeNode('box','tank'+i,{
      position:[(i-1)*4,-2,0],scale:[4,4,4],
      body:{type:i===0?'kinematic':'static',sensor:true,shape:'box',fluid:{}},
    })),makeNode('box','raft',{position:[-2,0,0],body:{type:'dynamic'}})];
    const a=world(nodes,'tree',{gravity:10}), b=world(nodes,'sweep',{gravity:10});
    for(const w of [a,b]) { w.object('tank0').position.x=-100; w.tick(); }
    expect(a.physics.fluidState('raft')?.fraction).toBeCloseTo(.25);
    expect(a.physics.spatialStats().queryChecks).toBeLessThan(b.physics.spatialStats().queryChecks/10);
    for(const w of [a,b]) { w.object('tank0').position.x=-4; w.tick(20); }
    expect(a.physics.fluidState('raft')).toEqual(b.physics.fluidState('raft'));
    sameState(a,b,['raft']);
  });

  it('keeps dense sensor encounters unique and reports each leave when visibility changes',()=>{
    const nodes=Array.from({length:70},(_,i)=>makeNode('box','s'+i,{body:{type:'dynamic',sensor:true}}));
    const w=world(nodes);
    w.tick();
    expect(w.events.length).toBe(70*69/2);
    expect(new Set(w.events.map(e=>e.a+':'+e.b)).size).toBe(w.events.length);
    w.events.length=0;
    w.object('s0').visible=false;
    w.tick();
    expect(w.events.length).toBe(69);
    expect(w.events.every(e=>e.phase==='end')).toBe(true);
  });

  it('finds what the drawn surfaces say for rays at turned boxes and at the corners of turned land',()=>{
    let seed=7;
    const random=(a:number,b:number)=>{ seed=(seed*16807)%2147483647; return a+(b-a)*seed/2147483647; };
    const nodes:GameNode[]=Array.from({length:20},(_,i)=>makeNode('box','crate'+i,{
      position:[random(-30,30),random(4,12),random(-30,30)],rotation:[random(0,360),random(0,360),random(0,360)],
      scale:[random(.4,9),random(.4,2),random(.4,9)],body:{type:'static'},
    }));
    const heights=Array.from({length:25},()=>random(0,2));
    [[-20,-20,40],[20,-20,0],[-20,20,115]].forEach(([x,z,turn],i)=>nodes.push(makeNode('terrain','land'+i,{
      terrain:{size:10,resolution:4,heights},position:[x,0,z],rotation:[0,turn,0],scale:[3,1,1+i],
    })));
    const {game,physics,object}=world(nodes,'sweep');
    const drawn=nodes.map(n=>object(n.id));
    drawn.forEach(o=>o.updateMatrixWorld());
    let hits=0, corners=0;
    for(let k=0;k<1200;k++) {
      const n=nodes[k%nodes.length], corner=n.terrain && k%2;
      const near=()=>corner ? Math.sign(random(-1,1))*random(.97,1.01) : random(-1,1);
      const aim=n.terrain ? new Vector3(near()*5,1,near()*5) : new Vector3(random(-.6,.6),random(-.6,.6),random(-.6,.6));
      object(n.id).localToWorld(aim);
      const from=new Vector3(random(-50,50),corner ? 40 : random(20,40),random(-50,50));
      if(corner) from.set(aim.x+random(-1,1),40,aim.z+random(-1,1));
      const way=aim.clone().sub(from).normalize(), far=k%3 ? Infinity : aim.distanceTo(from)*random(.8,1.2);
      const [seen]=new Raycaster(from,way,0,far).intersectObjects(drawn,false);
      const hit=physics.raycast(from.toArray(),way.toArray(),far);
      expect(hit?.id,'ray '+k).toBe(seen?.object.userData.nodeId ?? nodes[drawn.indexOf(seen?.object)]?.id);
      if(!seen) continue;
      expect(hit!.distance).toBeCloseTo(seen.distance,4);
      hits++;
      if(corner && hit!.id===n.id) corners++;
    }
    expect(hits).toBeGreaterThan(600);
    expect(corners).toBeGreaterThan(20);
    game.dispose();
  });
});
