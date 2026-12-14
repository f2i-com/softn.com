import { describe, expect, it, vi } from 'vitest';
import { DoubleSide, Mesh, MeshStandardMaterial, ShaderMaterial } from 'three';
import { createProject, makeNode, validateProject, type GameNode } from '../src/project';
import { GameScene } from '../src/scene';
import { createShader, fragmentSource, shaderMaterial, shaderStyles, shaderTextureBytes, validateShader } from '../src/shader';

describe('surface shaders', () => {
  it('uses complete programs and typed uniforms, including sampler data', () => {
    const s = createShader('Program');
    const p = s.program!;
    p.uniforms = { amount: 2, enabled: true, tint: '#674abc', pos: [1,2], eye: [3,4,5], rgba: [1,0,0,1] };
    p.texture = { width: 1, height: 1, rgba: '/wAA/w==' };
    const m = shaderMaterial(s, new MeshStandardMaterial());
    expect(m.vertexShader).toEqual(p.vertex);
    expect(m.fragmentShader).toEqual(p.fragment);
    expect(m.uniforms.tint.value.getHexString()).toBe('674abc');
    expect(m.uniforms.eye.value.toArray()).toEqual([3,4,5]);
    expect(Array.from(m.uniforms.imageMap.value.image.data)).toEqual([255,0,0,255]);
    expect(m.glslVersion).toBe('300 es');
    expect(() => validateShader({ ...s, program: { ...p, uniforms: { time: 1 } } })).toThrow();
    expect(() => validateShader({ ...s, program: { ...p, uniforms: { tint: [1] } } })).toThrow();
    expect(() => validateShader({ ...s, program: { ...p, fragment: '' } })).toThrow();
    m.uniforms.imageMap.value.dispose();
    m.dispose();
  });
  it('passes packed pixels to the worker by ID only in a Studio guest', () => {
    const s = createShader('Program');
    const t = { width: 128, height: 64, archiveId: 0, rgba: '' };
    s.program!.texture = t;
    expect(() => validateShader(s)).toThrow(/packed/);
    vi.stubGlobal('__SOFTN_GAME_GUEST__', true);
    vi.stubGlobal('atob', () => { throw new Error('Unexpected guest decode'); });
    const base = new MeshStandardMaterial();
    try {
      const m = shaderMaterial(s, base);
      const map = m.uniforms.imageMap.value;
      expect(map.userData.softnTextureId).toBe(0);
      expect(map.image).toMatchObject({ data: null, width: 128, height: 64 });
      expect(map.colorSpace).toBe('srgb');
      expect(shaderTextureBytes(s.program)).toBe(43692);
      map.dispose();
      m.dispose();
      for (const archiveId of [-1, 0.5, 1536]) {
        t.archiveId = archiveId;
        expect(() => validateShader(s)).toThrow(/packed/);
      }
    } finally {
      base.dispose();
      vi.unstubAllGlobals();
    }
  });

  it.each(shaderStyles)('builds the %s material with its base pigment and editable inputs', style => {
    const base = new MeshStandardMaterial({ color: '#789abc', side: DoubleSide, vertexColors: true });
    const surface = { ...createShader(style), strength: .32, accent: '#28dec0' };
    const material = shaderMaterial(surface, base);
    expect(material.uniforms.pigment.value).toEqual(base.color);
    expect(material.uniforms.pigment.value).not.toBe(base.color);
    expect(material.uniforms.accent.value.getHexString()).toBe('28dec0');
    expect(material.uniforms.strength.value).toBe(.32);
    expect(material.uniforms.time.value).toBe(0);
    expect(material.vertexColors).toBe(true);
    expect(material.side).toBe(DoubleSide);
    expect(Boolean(material.defines.WAVES)).toBe(style === 'Water');
    expect(material.fragmentShader).toContain(style === 'Program' ? 'outputColor' : 'gl_FragColor');
    expect(material.fragmentShader).not.toContain('undefined');
    material.dispose();
    base.dispose();
  });

  it('accepts a single GLSL color expression and rejects invalid settings or statements', () => {
    const expression = 'mix(base, accent, clamp(sin(time + p.y), 0.0, 1.0))';
    const shader = { ...createShader('Custom'), expression };
    expect(fragmentSource(shader)).toContain(expression);
    for (const invalid of [
      { style: 'Unknown' }, { speed: -1 }, { speed: NaN }, { strength: 1.1 }, { accent: 'red' },
      ...[undefined, '', 'x'.repeat(1025), 'base;', '#version 300', 'base /* hi */', 'accent //', 'void main() {}']
        .map(expression => ({ expression })),
    ]) expect(() => validateShader({ ...shader, ...invalid })).toThrow();
    const node = makeNode('box', 'bad', { shader: { ...shader, expression: 'base;' } });
    expect(() => validateProject({ ...createProject(), nodes: [node] })).toThrow();
  });

  it('lets mirrors and constant glow sleep in an idle viewport',()=>{
    const p=createProject();
    const shader={...createShader('Custom'),expression:'base * 3.0'};
    p.nodes=[makeNode('box','mirror',{shader:createShader('Mirror')}),makeNode('sphere','lamp',{shader})];
    const scene=new GameScene(p);
    expect(scene.animated).toBe(false);
    scene.updateEffects(10);
    const lamp=()=>((scene.objects.get('lamp') as Mesh).material as ShaderMaterial).uniforms.time.value;
    expect(lamp()).toBe(0);
    p.nodes[1]={...p.nodes[1],shader:{...shader,expression:'base * sin(time)'}};
    scene.sync(p);
    expect(scene.animated).toBe(true);
    scene.updateEffects(3);
    expect(lamp()).toBe(3);
    scene.dispose();
  });

  it('updates shader time, keeps transforms cheap and disposes replaced materials', () => {
    const project = createProject();
    const water = makeNode('box', 'lake', { shader: { ...createShader('Water'), speed: 2.5 } });
    const scene = new GameScene({ ...project, nodes: [water] });
    const lake = () => scene.objects.get('lake') as Mesh;
    const original = lake();
    const material = original.material as ShaderMaterial;
    const dispose = vi.spyOn(material, 'dispose');
    expect(material).toBeInstanceOf(ShaderMaterial);
    expect(scene.animated).toBe(true);
    scene.updateEffects(2);
    expect(material.uniforms.time.value).toBe(5);
    const moved: GameNode = { ...water, position: [2, 3, 4] };
    scene.sync({ ...project, nodes: [moved] });
    expect(lake()).toBe(original);
    expect(lake().position.toArray()).toEqual(moved.position);
    scene.sync({ ...project, nodes: [{ ...water, hidden: true }] });
    expect(scene.animated).toBe(false);
    expect(dispose).not.toHaveBeenCalled();
    scene.sync({ ...project, nodes: [{ ...water, shader: createShader('Toon') }] });
    expect(lake()).not.toBe(original);
    expect(dispose).toHaveBeenCalledOnce();
    expect(scene.animated).toBe(false);
    scene.sync({ ...project, nodes: [{ ...water, shader: undefined }] });
    expect(lake().material).toBeInstanceOf(MeshStandardMaterial);
    scene.dispose();
  });
});
