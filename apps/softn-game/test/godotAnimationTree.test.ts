import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { Game, validateProject } from '@softn/game';
import { importGodot } from '../src/godot';

// Packed and saved in Godot 4.5.1. At one second the three clips place
// Skiff at (0,0), (4,0), (0,2). Native weights at (.25,.5) yield (1,1).
const fixture = (ext:string) => readFileSync(new URL('./fixtures/Drift-Bay.' + ext,import.meta.url));
const scene = fixture('tscn').toString('utf8');
const convert = (source:string) => importGodot(new Map([['test.tscn',new TextEncoder().encode(source)]]));

describe('Godot 4 AnimationTree import', () => {
  it.each(['tscn','scn'])('reproduces the native %s player and responds to live plane parameters', async ext => {
    const { project,warnings } = await importGodot(new Map([['drift.' + ext,new Uint8Array(fixture(ext))]]));
    expect(warnings.join(' ')).not.toMatch(/skipped|missing|unsupported/i);
    const graph = project.motion!;
    expect(graph).toMatchObject({ current:'Steering',playing:true,parameters:{ Thrust:.25,Lift:.5 } });
    expect(graph.states![0]).toEqual({ name:'Steering',clip:'Idle',blend2D:{
      x:'Thrust',y:'Lift',points:[
        { x:0,y:0,clip:'Idle' },{ x:1,y:0,clip:'Drive' },{ x:0,y:1,clip:'Rise' },
      ],
    } });
    const game = new Game(validateProject(JSON.parse(JSON.stringify(project))));
    try {
      const skiff = game.objects.get(project.nodes[0].id)!;
      game.seekMotion(1);
      expect(skiff.position.toArray()).toEqual([1,1,0]);
      game.setMotionParameter('Lift',0);
      game.setMotionParameter('Thrust',1);
      game.seekMotion(1);
      expect(skiff.position.toArray()).toEqual([4,0,0]);
      game.restart();
      game.seekMotion(1);
      expect(skiff.position.toArray()).toEqual([1,1,0]);
    } finally { game.dispose(); }
  });

  it.each([[1,'reset'],[2,'carry']])('selects the nearest discrete point in blend mode %i',async(mode,discrete)=>{
    const {project}=await convert(scene.replace('x_label = "Thrust"','blend_mode = '+mode+'\nx_label = "Thrust"'));
    expect(project.motion?.states?.[0].discrete).toBe(discrete);
    const game=new Game(project);
    try {
      game.setMotionParameter('Lift',1);
      game.step(.1);
      expect(game.motionState()?.inputs.Steering.name).toBe('Rise');
    } finally {game.dispose();}
  });

  it('keeps an inactive tree editable on the correct layer without activating that player', async () => {
    const extra = '[node name="Other" type="AnimationPlayer" parent="."]\nlibraries = {&"":SubResource("lib")}\n';
    const { project } = await convert(scene.replace('[node name="AnimationPlayer"',extra + '[node name="AnimationPlayer"')
      .replace('active = true','active = false'));
    expect(project.motion?.states).toBeUndefined();
    const layer = project.motionLayers![0];
    expect(layer.name).toBe('AnimationPlayer');
    expect(layer.graph.playing).toBe(false);
    expect(layer.graph.current).not.toBe('Steering');
    expect(layer.graph.states?.[0].name).toBe('Steering');
    const game = new Game(project);
    try {
      expect(game.playMotion('Steering',0,layer.id)).toBe(true);
      game.seekMotion(1,layer.id);
      expect(game.objects.get(project.nodes[0].id)!.position.toArray()).toEqual([1,1,0]);
    } finally { game.dispose(); }
  });

  it('rebuilds manual triangles and avoids collisions with clips and duplicate axis labels', async () => {
    const { project,warnings } = await convert(scene.replace('y_label = "Lift"','y_label = "Thrust"\nauto_triangles = false')
      .replace('name="Steering"','name="Drive"'));
    expect(warnings.join(' ')).toContain('Custom AnimationTree triangles');
    expect(project.motion?.current).toBe('Drive 2');
    expect(project.motion?.parameters).toEqual({ Thrust:.25, 'Thrust 2':.5 });
  });

  it.each([
    ['x_label = "Thrust"','blend_mode = 9','Invalid blend mode'],
    ['AnimationNodeBlendSpace2D','AnimationNodeStateMachine','direct AnimationNodeBlendSpace2D'],
    ['AnimationNodeAnimation','AnimationNodeBlendTree','Every point'],
    ['Vector2(1, 0)','Vector2(0, 0)','distinct'],
    ['../AnimationPlayer','../Missing','Missing AnimationPlayer'],
  ])('skips unsupported %s without discarding the underlying clips', async (key,value,warning) => {
    const { project,warnings } = await convert(scene.replace(key,value));
    expect(project.motion?.clips).toHaveLength(3);
    expect(project.motion?.states).toBeUndefined();
    expect(warnings.join(' ')).toContain(warning);
  });
});
