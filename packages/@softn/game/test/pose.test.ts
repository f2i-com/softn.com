import { describe, expect, it } from 'vitest';
import { Matrix4, Object3D, Quaternion, Vector3 } from 'three';
import { Game } from '../src/game';
import { createAnimation, solvePose, validateModel, type ModelAsset } from '../src/model';
import { constraintInfluence, solveConstraints, type PoseConstraint } from '../src/pose';
import { createProject, makeNode, type Vec3 } from '../src/project';

function arm(length = 2): ModelAsset {
  return {
    source: JSON.stringify({ asset: { version: '2.0' }, scenes: [{ nodes: [] }] }),
    bones: Array.from({ length }, (_,i) => 'joint' + i), clips: [], size: [1,length,1],
    joints: Array.from({ length }, (_,i) => ({ parent: i-1, offset: [0,i ? 1 : 0,0], tip: [0,1,0] })),
  };
}
function near(point: Vector3, expected: Vec3, tolerance = 1e-6) {
  expect(point.distanceTo(new Vector3(...expected))).toBeLessThan(tolerance);
}

describe('live inverse kinematics', () => {
  it('points a two-link arm at the target with a selectable elbow side and pole angle', () => {
    const model = arm();
    const ik: PoseConstraint = { type: 'ik', bone: 1, target: [1,1,0], pole: [1,0,0] };
    const right = solveConstraints(model, [], [ik], 0);
    const up = solveConstraints(model, [], [{ ...ik, pole: [0,1,0] }], 0);
    const twisted = solveConstraints(model, [], [{ ...ik, poleAngle: 90 }], 0);
    near(right.heads[1], [1,0,0]);
    near(up.heads[1], [0,1,0]);
    near(twisted.heads[1], [.5,.5,-Math.SQRT1_2]);
    for (const solved of [right, up, twisted]) {
      near(solved.heads[0], [0,0,0]);
      near(solved.tails[1], [1,1,0]);
      // Renderer packets must reproduce the same joint positions.
      const replay = solveConstraints(model, solved.pose, [], 0);
      near(replay.tails[1], [1,1,0]);
      expect(replay.heads[1].distanceTo(solved.heads[1])).toBeLessThan(1e-6);
    }
  });

  it('clamps unreachable goals, keeps the selected chain root and handles a folded singularity', () => {
    const model = arm(3);
    const solve = (target: Vec3) => solveConstraints(model, [], [{ type: 'ik', chain: 2, bone: 2, target }], 0);
    const far = solve([8,1,0]);
    near(far.heads[1], [0,1,0]);
    near(far.tails[2], [2,1,0]);
    const folded = solve([0,1,0]);
    near(folded.tails[2], [0,1,0]);
    expect(folded.heads[2].distanceTo(folded.heads[1])).toBeCloseTo(1);
    expect(folded.pose.flat().every(Number.isFinite)).toBe(true);
  });

  it('bends a straight multi-joint chain without changing segment lengths', () => {
    const solved = solveConstraints(arm(4), [], [
      { type: 'ik', chain: 4, bone: 3, target: [0,2.5,0], pole: [2,0,0], iterations: 32 },
    ], 0);
    near(solved.tails[3], [0,2.5,0], .001);
    expect(solved.heads[2].x).toBeGreaterThan(.25);
    solved.tails.forEach((tip,i) => expect(tip.distanceTo(solved.heads[i])).toBeCloseTo(1, 6));
  });

  it('resolves nested scene targets in world space under a rotated, translated and scaled model', () => {
    const root = new Matrix4().makeRotationZ(Math.PI/2).scale(new Vector3(2,2,2)).setPosition(5,0,1);
    const parent = new Object3D(), target = new Object3D();
    parent.position.set(3,0,1);
    parent.add(target);
    target.position.set(0,2,0);
    const rule: PoseConstraint = { type: 'ik', target: 'goal', bone: 1 };
    const objects = new Map([['goal', target]]);
    const solve = () => solveConstraints(arm(), [], [rule], 0, root, objects);
    near(solve().tails[1], [3,2,1]);
    target.position.set(0,-2,0);
    near(solve().tails[1], [3,-2,1]);
    objects.clear();
    near(solve().tails[1], [1,0,1]);
  });
});

describe('animation constraint stacks', () => {
  it('interpolates influence on top of authored animation and scrubs deterministically', () => {
    const model = arm();
    const track: PoseConstraint = { type: 'track', bone: 0, target: [1,0,0], influence: .8, weights: [[.5,0],[1.5,1]] };
    const settings = createAnimation(model);
    settings.keys = [{ bone: 0, time: 0, rotation: [0,0,0] }, { bone: 0, time: 2, rotation: [0,0,-30] }];
    settings.constraints = [track];
    const snapshot = structuredClone(settings);
    expect(constraintInfluence(track, 0)).toBe(0);
    expect(constraintInfluence(track, 1)).toBeCloseTo(.4);
    expect(constraintInfluence(track, 2)).toBeCloseTo(.8);
    expect(constraintInfluence({ ...track, enabled: false }, 2)).toBe(0);
    const middle = solvePose(model, settings, 1)!;
    // The authored 15 degree swing moves 40% of the remaining 75 degrees.
    near(middle.tails[0], [Math.SQRT1_2,Math.SQRT1_2,0]);
    near(solvePose(model, settings, 0)!.tails[1], [0,2,0]);
    expect(solvePose(model, settings, 1)).toEqual(middle);
    expect(settings).toEqual(snapshot);
    expect(solvePose(model, { ...settings, clip: 0 })).toBeUndefined();
  });

  it('applies copy and limit rules in order, preserving unselected local channels', () => {
    const model = arm();
    const target = { matrix: new Matrix4().makeRotationZ(Math.PI/2).scale(new Vector3(4,2,3)).setPosition(4,2,3).toArray() };
    const rules: PoseConstraint[] = [
      { type: 'copyLocation', bone: 1, space: 'local', target, axes: 5, invert: 1 },
      { type: 'limitLocation', bone: 1, axes: 1, min: [-2,-2,-2] },
      { type: 'copyScale', bone: 1, target, axes: 3, power: .5 },
      { type: 'limitScale', bone: 1, axes: 1, max: [1.5,1,1] },
      { type: 'copyRotation', bone: 1, target },
      { type: 'limitRotation', bone: 1, axes: 4, max: [0,0,45] },
    ];
    const solved = solveConstraints(model, [], rules, 0);
    near(solved.heads[1], [-2,1,3]);
    near(solved.tails[1], [-3,2,3]);
    expect(solved.pose[1][8]).toBeCloseTo(1.5);
    expect(solved.pose[1][9]).toBeCloseTo(Math.SQRT2);
    expect(solved.pose[1][10]).toBeCloseTo(1);
    const reversed = solveConstraints(model, [], [rules[1],rules[0]], 0);
    near(reversed.heads[1], [-4,1,3]);
  });

  it('can follow a point along an animated bone with its orientation and scale', () => {
    const model = arm();
    const animation = createAnimation(model);
    animation.keys.push({ bone: 0, time: 0, rotation: [0,0,-90], scale: [2,2,2] });
    animation.constraints = [{ type: 'copyTransforms', bone: 1, target: 0, headTail: .25 }];
    const solved = solvePose(model, animation)!;
    near(solved.heads[1], [.5,0,0]);
    near(solved.tails[1], [2.5,0,0]);
  });

  it('uses rest-relative local limits under a rotated bind and a non-bone prefix', () => {
    const model = arm(1);
    const joint = model.joints![0];
    joint.prefix = new Matrix4().makeTranslation(4,5,6).toArray();
    joint.rotation = new Quaternion().setFromAxisAngle(new Vector3(0,0,1), Math.PI/2).toArray();
    const animation = createAnimation(model);
    animation.keys.push({ bone: 0, time: 0, rotation: [0,0,70] });
    animation.constraints = [{ type: 'limitRotation', bone: 0, axes: 4, max: [0,0,0] }];
    const solved = solvePose(model, animation)!;
    near(solved.heads[0], [4,5,6]);
    near(solved.tails[0], [3,5,6]);
  });

  it('rejects bad rest hierarchies, self-targets, invalid influence curves and excessive work', () => {
    const model = arm();
    const animation = createAnimation(model);
    const ik: PoseConstraint = { type: 'ik', bone: 1, target: [1,1,0] };
    const validate = (constraints: PoseConstraint[]) => validateModel(model, { ...animation, constraints });
    expect(() => validate([ik])).not.toThrow();
    for (const patch of [
      { target: 1 }, { target: -1 }, { bone: 2 }, { chain: 33 }, { iterations: 0 },
      { pole: [0,Infinity,0] }, { weights: [[0,1],[0,0]] }, { weights: [[2.1,1]] }, { weights: [[1,-1]] },
    ] satisfies Partial<PoseConstraint>[]) {
      expect(() => validate([{ ...ik, ...patch }])).toThrow(/constraint/i);
    }
    expect(() => validate(Array(65).fill(ik))).toThrow(/64/);
    model.joints![0].parent = 1;
    expect(() => validate([ik])).toThrow(/skeleton/);
  });
});

it('updates paused IK in a game hook and restores saved constraints and scene targets on restart', () => {
  const project = createProject();
  const model = arm();
  const animation = createAnimation(model);
  animation.constraints = [{ type: 'ik', bone: 1, target: 'goal' }];
  project.nodes.push(makeNode('gltf', 'arm', { model, animation }), makeNode('box', 'goal', { position: [1,1,0] }));
  const snapshot = structuredClone(project);
  let duringUpdate: number[] | undefined;
  const game = new Game(project, {
    update(game) {
      game.objects.get('goal')!.position.set(0,1,1);
      duringUpdate = game.bonePosition('arm', 1, true);
    },
  });
  try {
    const tip = () => new Vector3().fromArray(game.bonePosition('arm', 1, true)!);
    game.restart();
    near(tip(), [1,1,0]);
    game.step(.1);
    near(new Vector3().fromArray(duringUpdate!), [0,1,1]);
    near(tip(), [0,1,1]);
    expect(game.setConstraint('arm', 0, { influence: 0 })).toBe(true);
    near(tip(), [0,2,0]);
    expect(game.setConstraint('arm', 0, { target: [-1,1,0], influence: 1 })).toBe(true);
    near(tip(), [-1,1,0]);
    expect(game.setConstraint('goal', 0, { enabled: false })).toBe(false);
    expect(game.setConstraint('arm', 1, { enabled: false })).toBe(false);
    expect(game.bonePosition('arm', 10)).toBeUndefined();
    expect(() => game.setConstraint('arm', 0, { chain: 0 })).toThrow();
    expect(project).toEqual(snapshot);
    game.restart();
    near(tip(), [1,1,0]);
    expect(game.animationState('arm')).toEqual(animation);
  } finally { game.dispose(); }
});
