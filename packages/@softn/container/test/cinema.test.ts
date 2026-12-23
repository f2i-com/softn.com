import * as T from 'three';
import { describe, expect, it, vi } from 'vitest';
import { atmosphereShader } from '../src/atmosphere';
import { CinemaFrame, jitterSteps } from '../src/cinema';
import { cinemaSource, frameRows, toGLSL } from '../src/cinema-dialect';
import { cinematic, settleFrames, toneCurves } from '../src/cinema-settings';
import { cinemaLibrary, cinemaPasses, encode, finishPass, rows } from '../src/cinema-shaders';
import { cinemaSize } from '../src/cinema-surfaces';
import { validLens, type GameLens } from '../src/lens';
import { SceneColorPass } from '../src/scene-color';

describe('the passes that both renderers share', () => {
  it('turn declarations, types and functions into GLSL', () => {
    expect(toGLSL('fn mixed(a:vec3f,b:f32)->vec4f { let c:vec2f=vec2f(b); var i:i32=0; return vec4f(a,c.x); }'))
      .toBe('vec4 mixed(vec3 a,float b) { vec2 c=vec2(b); int i=0; return vec4(a,c.x); }');
    expect(toGLSL('fn none()->f32 {return 1.;}')).toBe('float none() {return 1.;}');
  });

  it('leave nothing of WGSL behind in any pass, and keep to what both languages know', () => {
    for (const pass of cinemaPasses) {
      const { glsl, wgsl } = cinemaSource(pass, cinemaLibrary, encode);
      const own = glsl.replace(/\/\/.*$/gm, '');
      expect(own, pass.name).not.toMatch(/\b(fn|let|var|vec[234]f|vec2i|f32|i32|mat[34]x[34]f)\b|->/);
      // One brace too many would only show on a graphics card.
      for (const [open, close] of ['{}', '()', '[]']) expect(own.split(open).length, pass.name + open).toBe(own.split(close).length);
      const written = cinemaLibrary + pass.code;
      expect(written, pass.name).not.toMatch(/\b(let|var) \w+\s*=/);
      expect(written, pass.name).not.toMatch(/\b(struct|dpdx|dpdy|fwidth|textureSample)\b/);
      for (const { name, kind } of pass.textures) {
        expect(glsl).toContain('uniform highp sampler2D ' + name + 'Map;');
        expect(wgsl).toContain('var ' + name + 'Map:' + (kind ? 'texture_depth_2d' : 'texture_2d<f32>'));
        if (kind) expect(written, name).not.toContain(name + 'At(');
      }
    }
  });

  it('have a curve for every name, and fit their numbers in the block', () => {
    toneCurves.forEach((name, i) => expect(finishPass.code + cinemaLibrary, name).toMatch(new RegExp('\\b' + (i + 1) + '\\.|<' + (i + 1) + '\\.5')));
    expect(Math.max(...Object.values(rows))).toBeLessThan(frameRows);
  });
});

describe('the settings of the lens', () => {
  const values: [keyof GameLens, unknown, unknown][] = [['edges', 'temporal', 'taa'], ['toneMapping', 'agx', 'ACES'], ['sunScattering', 5, 6], ['contactShadows', 1, -1], ['contactDistance', .05, 0],
    ['autoExposure', 1, 2], ['motionBlur', .5, NaN], ['sharpen', 0, '1'], ['grain', 1, 1.1], ['fringe', 1, null]];
  it('are checked one by one', () => {
    for (const [name, good, bad] of values) {
      expect(validLens({ [name]: good }), name).toBe(true);
      expect(validLens({ [name]: bad }), name).toBe(false);
    }
  });
  it('start the larger pipeline only when one of its effects is asked for', () => {
    for (const lens of [undefined, {}, { edges: 'fine' }, { vignette: 1, aperture: 4 }, { motionBlur: 0, grain: 0 }] as (GameLens | undefined)[]) expect(cinematic(lens), JSON.stringify(lens)).toBe(false);
    for (const [name, good] of values) if (name !== 'contactDistance' && good) expect(cinematic({ [name]: good }), name).toBe(true);
  });
  it('say how long a still picture has to be drawn until it stops changing', () => {
    expect(settleFrames()).toBe(0);
    expect(settleFrames({ grain: 1 })).toBe(0);
    expect(settleFrames({ edges: 'temporal' })).toBeGreaterThanOrEqual(jitterSteps.length);
    expect(settleFrames({ edges: 'temporal', autoExposure: .3 })).toBeGreaterThan(settleFrames({ edges: 'temporal' }));
  });
});

it('takes a smaller picture when memory is short, and none when there is not enough', () => {
  const lens: GameLens = { edges: 'temporal' }, asked: number[] = [];
  expect(cinemaSize(1920, 1080, lens, false)).toEqual({ w: 1920, h: 1080 });
  const full = 1920 * 1080 * 60;
  const size = cinemaSize(1920, 1080, lens, false, bytes => { asked.push(bytes); return bytes < full * .6; });
  expect(size).toEqual({ w: 1440, h: 810 });
  expect(asked).toEqual([full, 1440 * 810 * 60]);
  expect(cinemaSize(1920, 1080, lens, false, () => false)).toBeUndefined();
});

describe('the camera between two pictures', () => {
  const start = (webgpu = false) => {
    const camera = new T.PerspectiveCamera(50, 16 / 9, .1, 100);
    camera.position.set(0, 2, 8);
    return { camera, frame: new CinemaFrame(T, webgpu), lens: { edges: 'temporal', motionBlur: .5 } as GameLens };
  };
  /** Where a point falls on the picture, in pixels. */
  const seen = (camera: T.Camera, point = new T.Vector3(1, 1, 0)) => {
    const p = point.clone().applyMatrix4(camera.matrixWorldInverse).applyMatrix4(camera.projectionMatrix);
    return [(p.x * .5 + .5) * 1600, (p.y * .5 + .5) * 900];
  };

  it('is moved by part of a pixel and gets its own projection back', () => {
    for (const camera of [start().camera, new T.OrthographicCamera(-8, 8, 4.5, -4.5, .1, 100)]) {
      const { frame, lens } = start();
      camera.position.z = 8;
      camera.updateMatrixWorld();
      const before = camera.projectionMatrix.clone(), still = seen(camera), places = new Set<string>();
      for (let i = 0; i < jitterSteps.length; i++) {
        frame.begin(camera, lens, 1600, 900, i * 16);
        const [x, y] = seen(camera), [dx, dy] = jitterSteps[i];
        expect(x - still[0]).toBeCloseTo(dx, 4);
        expect(y - still[1]).toBeCloseTo(dy, 4);
        expect(Math.max(Math.abs(dx), Math.abs(dy))).toBeLessThanOrEqual(.5);
        places.add(dx + '/' + dy);
        frame.end(camera);
        frame.finish();
      }
      expect(places.size).toBe(jitterSteps.length);
      expect(camera.projectionMatrix).toEqual(before);
    }
  });

  it('stands still without temporal edges', () => {
    const { camera, frame } = start();
    camera.updateMatrixWorld();
    const before = camera.projectionMatrix.clone();
    frame.begin(camera, { motionBlur: .5 }, 1600, 900, 0);
    expect(camera.projectionMatrix).toEqual(before);
  });

  it('blurs from the second picture on, but never across a cut or a pause', () => {
    const { camera, frame, lens } = start();
    const blur = (now: number, w = 1600) => { frame.begin(camera, lens, w, 900, now); frame.end(camera); frame.finish(); return frame.values[rows.motion * 4]; };
    expect(blur(0)).toBe(0);
    expect(blur(16)).toBe(.5);
    camera.position.x += .2;
    expect(blur(32)).toBe(.5);
    // The camera jumps to another place, turns round, or the window has another size.
    camera.position.x += 20;
    expect(blur(48)).toBe(0);
    expect(blur(64)).toBe(.5);
    camera.rotation.y = Math.PI;
    expect(blur(80)).toBe(0);
    expect(blur(96, 800)).toBe(0);
    expect(blur(112, 800)).toBe(.5);
    expect(blur(5000, 800)).toBe(0);
    expect(frame.cut).toBe(false);
  });

  it('finds the sun with a shadow before a brighter one without', () => {
    const { camera, frame } = start(), scene = new T.Scene(), lens: GameLens = { contactShadows: .8 };
    const bright = new T.DirectionalLight('#ffffff', 5), key = new T.DirectionalLight('#ffffff', 2);
    key.castShadow = true;
    scene.add(bright, key);
    const fill = () => { frame.begin(camera, lens, 1600, 900, 0); const sun = frame.fill(scene, camera, lens, 900); frame.end(camera); return sun; };
    fill();
    expect(frame.values[rows.sunlight * 4]).toBeCloseTo(2);
    expect(frame.values[rows.contact * 4 + 2]).toBeCloseTo(.8);
    scene.clear();
    fill();
    // Without a sun there is nothing to cast them.
    expect(frame.values[rows.contact * 4 + 2]).toBe(0);
  });
});

it('measures ambient shade with the true size of things on the picture, for both projections', () => {
  const below = atmosphereShader.match(/float projected=\.5\*toClip\[1\]\[1\]\/max\(\.001,(.+)\);/)![1];
  const depth = new Function('m', 'z', 'return ' + below.replace(/toClip\[(\d)\]\[(\d)\]/g, (_, c, r) => 'm[' + (c * 4 + +r) + ']').replace(/p\.z/g, 'z'));
  const near = new T.PerspectiveCamera(50, 1, .1, 100), flat = new T.OrthographicCamera(-1, 1, 1, -1, .1, 100);
  // What stands ahead has a negative z.
  expect(depth(near.projectionMatrix.elements, -7)).toBeCloseTo(7);
  expect(depth(flat.projectionMatrix.elements, -7)).toBeCloseTo(1);
});

describe('the choice of a pipeline', () => {
  function setup(limit = Infinity) {
    const reserve = vi.fn((bytes: number) => bytes <= limit), pass = new SceneColorPass(T, undefined, reserve);
    const scene = new T.Scene(), camera = new T.PerspectiveCamera(), prior = new T.WebGLRenderTarget();
    scene.add(new T.Mesh(new T.BoxGeometry(), new T.MeshStandardMaterial()));
    let current: T.WebGLRenderTarget | null = prior;
    const renderer = {
      autoClear: false, shadowMap: { autoUpdate: true }, extensions: { has: () => true }, capabilities: { maxSamples: 4 }, properties: { get: () => ({}) },
      getDrawingBufferSize: (v: T.Vector2) => v.set(640, 360), getRenderTarget: () => current, getClearColor: (c: T.Color) => c, getClearAlpha: () => 1,
      setClearColor: vi.fn(), clear: vi.fn(), setRenderTarget: vi.fn((t: T.WebGLRenderTarget | null) => { current = t; }), render: vi.fn(),
    };
    return { pass, scene, camera, renderer, reserve, prior, draw: () => pass.render(renderer as unknown as T.WebGLRenderer, scene, camera), current: () => current };
  }

  it('draws the plain picture in one go, and the large pipeline only while it is wanted', () => {
    const { scene, renderer, draw, reserve, prior, current } = setup();
    draw();
    expect(renderer.render).toHaveBeenCalledOnce();
    scene.userData.softnLens = { edges: 'temporal', toneMapping: 'agx' };
    renderer.render.mockClear();
    draw();
    // The scene, the average of the last pictures and the finish. Nothing for effects that are off.
    expect(renderer.render).toHaveBeenCalledTimes(3);
    expect(renderer.render.mock.calls[0][0]).toBe(scene);
    expect(current()).toBe(prior);
    delete scene.userData.softnLens;
    renderer.render.mockClear();
    draw();
    expect(renderer.render).toHaveBeenCalledOnce();
    expect(reserve).toHaveBeenLastCalledWith(0);
  });

  it('still shows the scene when there is no memory for it', () => {
    const { scene, renderer, draw } = setup(0);
    scene.userData.softnLens = { edges: 'temporal', motionBlur: .5 };
    draw();
    expect(renderer.render).toHaveBeenCalledOnce();
    expect(renderer.render.mock.calls[0][0]).toBe(scene);
  });
});
