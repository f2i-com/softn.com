import {afterEach,describe,expect,it,vi} from 'vitest';
import {FrameBudget} from '../src/frame-budget';
import {createProject,validateProject} from '../src/project';

afterEach(()=>vi.restoreAllMocks());

describe('adaptive scene work',()=>{
  it('backs off quickly, recovers gradually and forgets a suspended tab',()=>{
    const b=new FrameBudget();
    const sample=(interval:number,submit=5)=>{
      b.begin(0,interval);
      b.finish(1,1+submit);
      return b.milliseconds;
    };
    expect(sample(0)).toBe(2);
    expect(sample(34)).toBe(1);
    expect(sample(34)).toBe(.5);
    expect(sample(34)).toBe(.35);
    for(let i=0;i<3;i++)expect(sample(16)).toBe(.35);
    expect(sample(16)).toBe(.6);
    for(let i=0;i<30;i++)sample(16);
    expect(b.milliseconds).toBe(2);
    sample(16,16);
    expect(sample(16)).toBe(1);
    expect(sample(1500)).toBe(2);
  });

  it('reserves time for rendering and never renews the allowance mid-frame',()=>{
    const b=new FrameBudget();
    const now=vi.spyOn(performance,'now').mockReturnValue(106);
    b.begin(0,0);
    b.finish(1,11);
    b.begin(100,16);
    b.openWorld(105);
    expect(b.deadline).toBeCloseTo(105.667);
    expect(b.predict).toBe(false);
    b.openWorld(108);
    expect(b.deadline).toBeCloseTo(105.667);
    now.mockReturnValue(130);
    b.finish(107,117);
    let opportunities=0;
    for(let i=0;i<16;i++) {
      b.begin(110,35);
      b.openWorld(129);
      if(b.predict)opportunities++;
      b.finish(130,136);
    }
    expect(opportunities).toBe(4);
  });

  it('keeps required opening work moving despite a long previous submission',()=>{
    const b=new FrameBudget();
    b.begin(0,0);
    b.finish(1,37);
    b.begin(40,40);
    b.openWorld(41,true);
    expect(b.deadline).toBeCloseTo(42.35);
    b.openWorld(42,true);
    expect(b.deadline).toBeCloseTo(42.35);
  });

  it('limits sustained-load relief to required cell work and shares it across updates',()=>{
    const b=new FrameBudget();
    for(let t=0;t<120;t+=40) {
      b.begin(t,40);
      b.finish(t+4,t+31);
    }
    b.begin(120,40);
    b.openWorld(124);
    expect(b.deadline).toBe(124);
    expect(b.requiredDeadline).toBe(125);
    b.openWorld(127);
    expect(b.requiredDeadline).toBe(125);
    b.finish(128,140);
    b.begin(1000,880);
    b.openWorld(1002);
    expect(b.requiredDeadline).toBe(b.deadline);
    expect(b.deadline).toBe(1004);
  });

  it('accepts only boolean overrides',()=>{
    for(const key of ['adaptiveBudget','asyncPhysics']){
      expect(()=>validateProject({...createProject(),[key]:'auto'})).toThrow();
      expect(()=>validateProject({...createProject(),[key]:false})).not.toThrow();
    }
  });
});
