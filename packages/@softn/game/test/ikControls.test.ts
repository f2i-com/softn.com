import { describe, expect, it } from 'vitest';
import { Matrix4, Object3D, Quaternion, Vector3 } from 'three';
import type { ModelAsset } from '../src/model';
import { solveConstraints, validateConstraints, type PoseConstraint } from '../src/pose';
import type { Vec3 } from '../src/project';

const arm: ModelAsset = {
  bones: ['Root','End'], size:[1,2,1], clips:[], source:'',
  joints:[
    { parent:-1, offset:[0,0,0], tip:[0,1,0] },
    { parent:0, offset:[0,1,0], tip:[0,1,0] },
  ],
};

const near = (p: Vector3, expected: Vec3) =>
  expect(p.distanceTo(new Vector3(...expected))).toBeLessThan(1e-6);

describe('IK joint controls', () => {
  const ik: PoseConstraint = { type:'ik', bone:1, target:[0,4,0], maxStretch:3,
    ikJoints:[{ bone:0,stretch:1 },{ bone:1,stretch:.5 }] };

  it('weights additional reach and compensates for inherited scale in a replayed pose', () => {
    const result = solveConstraints(arm,[],[ik],0);
    near(result.heads[1],[0,1+16/9,0]);
    near(result.tails[1],[0,4,0]);
    const replay = solveConstraints(arm,result.pose,[],0);
    near(replay.tails[1],[0,4,0]);
    expect(result.pose[1][9]).toBeCloseTo(.44);
    const half = solveConstraints(arm,[],[{ ...ik,influence:.5 }],0);
    near(half.tails[0],[0,1+8/9,0]);
    near(half.tails[1],[0,3,0]);
  });

  it('saturates links independently, honors zero weight and preserves rest lengths for close goals', () => {
    const solve = (patch: Partial<PoseConstraint>) => solveConstraints(arm,[],[{ ...ik,...patch }],0);
    near(solve({ maxStretch:1.4 }).tails[1],[0,2.8,0]);
    near(solve({ maxStretch:2.2 }).heads[1],[0,2.2,0]);
    near(solve({ maxStretch:2.2 }).tails[1],[0,4,0]);
    near(solve({ maxStretch:1.8, ikJoints:[{ bone:0,stretch:0 }] }).tails[1],[0,2.8,0]);
    const close = solve({ target:[1,1,0] });
    near(close.tails[1],[1,1,0]);
    expect(close.tails[0].length()).toBeCloseTo(1);
    expect(close.tails[1].distanceTo(close.heads[1])).toBeCloseTo(1);
  });

  it('recovers the closest point with a locked elbow and applies influence once to the solved rotations', () => {
    const rule: PoseConstraint = { type:'ik',bone:1,target:[1,1,0],pole:[1,0,0],
      ikJoints:[{ bone:1,lock:7 }],weights:[[0,0],[1,1]] };
    near(solveConstraints(arm,[],[rule],1).tails[1],[Math.SQRT2,Math.SQRT2,0]);
    near(solveConstraints(arm,[],[rule],.5).tails[1],[2*Math.sin(Math.PI/8),2*Math.cos(Math.PI/8),0]);
    near(solveConstraints(arm,[],[rule],0).tails[1],[0,2,0]);
  });

  it('keeps authored angles locked and clamps free angles in the rest frame', () => {
    const turn = new Quaternion().setFromAxisAngle(new Vector3(0,0,1),Math.PI/4);
    const key = [0,...turn.toArray()];
    const rule: PoseConstraint = { type:'ik',bone:0,target:[1,0,0],ikJoints:[{bone:0,lock:4}] };
    near(solveConstraints(arm,[key],[rule],0).tails[0],[-Math.SQRT1_2,Math.SQRT1_2,0]);
    const limited: PoseConstraint = { ...rule,ikJoints:[{ bone:0,limits:4,min:[0,0,-30] }] };
    near(solveConstraints(arm,[],[limited],0).tails[0],[.5,Math.sqrt(.75),0]);
  });

  it('supports a hinge through more than 90 degrees, ignoring off-plane components', () => {
    const joint = { parent:-1, offset:[0,0,0] as Vec3, tip:[1,0,0] as Vec3 };
    const model = { ...arm,joints:[joint],bones:['Hinge'] };
    const rule: PoseConstraint = { type:'ik',bone:0,target:[-1,3,-1],ikJoints:[{bone:0,lock:5}] };
    near(solveConstraints(model,[],[rule],0).tails[0],[-Math.SQRT1_2,0,-Math.SQRT1_2]);
  });

  it('constrains a tracked object to the rotation plane and preserves roll on a singular target', () => {
    const target = new Object3D();
    const scene = new Map([['cursor',target]]);
    const root = new Matrix4().makeTranslation(5,6,7);
    const track: PoseConstraint = { type:'lockedTrack',bone:0,target:'cursor',lockAxis:[0,0,1] };
    const solve = () => solveConstraints(arm,[],[track],0,root,scene);
    target.position.set(7,6,11);
    near(solve().tails[0],[6,6,7]);
    target.position.set(5,6,11);
    near(solve().tails[0],[5,7,7]);
    target.position.set(3,6,11);
    near(solve().tails[0],[4,6,7]);
  });

  it('validates stretch caps, joint indices, angle ranges and locked tracking axes', () => {
    expect(() => validateConstraints(arm,[ik])).not.toThrow();
    for (const patch of [
      { maxStretch:.9 }, { maxStretch:11 }, { lockAxis:[0,0,0] },
      { ikJoints:[{ bone:2 }] }, { ikJoints:[{ bone:1 },{ bone:1 }] },
      { ikJoints:[{ bone:0,stretch:-.1 }] }, { ikJoints:[{ bone:1,lock:8 }] },
      { ikJoints:[{ bone:0,min:[-181,0,0] }] }, { ikJoints:[{ bone:0,min:[20,0,0],max:[10,0,0] }] },
    ] satisfies Partial<PoseConstraint>[]) {
      expect(() => validateConstraints(arm,[{ ...ik,...patch }])).toThrow(/constraint/i);
    }
  });
});
