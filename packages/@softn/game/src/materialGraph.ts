import type { Vec3 } from './project';

export type SocketType = 'value' | 'color' | 'vector' | 'shader';
export interface MaterialLink { node: string; port: string }
export interface MaterialStop { at: number; color: Vec3; alpha: number }
export const waveProfiles = ['Sine', 'Saw', 'Triangle'] as const;
export interface MaterialNode {
  id: string;
  type: MaterialType;
  x: number;
  y: number;
  /** Linear RGB, local coordinates or scalar defaults. Retained under connected sockets. */
  values: Record<string, number | Vec3>;
  links: Record<string, MaterialLink>;
  operation?: string;
  profile?: typeof waveProfiles[number];
  invert?: boolean;
  clamp?: boolean;
  stops?: MaterialStop[];
  /** Index into the program's four sampler slots, starting at imageMap. */
  image?: number;
}
export interface MaterialGraph { nodes: MaterialNode[] }

type Input = { type: SocketType; initial: Vec3 | number };
interface Definition {
  inputs: Record<string, Input>;
  outputs: Record<string, SocketType>;
  operations?: string[];
}
const color = (initial: Vec3): Input => ({ type: 'color', initial });
const value = (initial = 0): Input => ({ type: 'value', initial });
const vector = (initial: Vec3 = [0,0,0]): Input => ({ type: 'vector', initial });
const texture = { Vector: vector(), Scale: value(5) };
const waveDetail = { Distortion: value(), Detail: value(2), 'Detail scale': value(1), 'Detail roughness': value(.5) };
const shader: Input = { type: 'shader', initial: 0 };
const lit = {
  'Base color': color([.8,.8,.8]), Metallic: value(), Roughness: value(.5),
  Emission: color([0,0,0]), Strength: value(1), Alpha: value(1), Normal: vector(),
};
const shaderOutput: Definition['outputs'] = { Shader: 'shader' };
const colorOutput: Definition['outputs'] = { Color: 'color' };
const valueOutput: Definition['outputs'] = { Value: 'value' };
const white = color([1,1,1]);
// Thickness is measured along the surface normal, in world units. A glass
// color is the fraction of linear light transmitted over one world unit.
const optics = { IOR: value(1.5), Thickness: value(.5) };

export const mathOperations = new Map([
  [0, 'Add'], [1, 'Subtract'], [2, 'Multiply'], [3, 'Divide'], [4, 'Sine'], [5, 'Cosine'], [6, 'Tangent'],
  [10, 'Power'], [12, 'Minimum'], [13, 'Maximum'], [14, 'Round'], [15, 'Less than'], [16, 'Greater than'],
  [17, 'Modulo'], [18, 'Absolute'], [20, 'Floor'], [21, 'Ceil'], [22, 'Fraction'], [23, 'Square root'],
  [25, 'Sign'], [26, 'Exponent'], [27, 'Radians'], [28, 'Degrees'], [36, 'Multiply add'],
]);

export const vectorOperations = new Map([
  'Add','Subtract','Multiply','Divide','Cross product','Project','Reflect','Dot product','Distance','Length',
  'Scale','Normalize','Snap','Floor','Ceil','Modulo','Fraction','Absolute','Minimum','Maximum','Wrap',
  'Sine','Cosine','Tangent','Refract','Face forward','Multiply add','Power','Sign',
].map((name, i) => [i, name]));

function define(definition: Definition) { return definition; }

/** The Blender reader, SDK compiler and editor share this socket schema. */
export const materialTypes = {
  Surface: define({ inputs: { Shader: shader, ...lit }, outputs: {} }),
  Principled: define({ inputs: { ...lit, Transmission: value(), ...optics }, outputs: shaderOutput }),
  Diffuse: define({ inputs: { Color: white, Roughness: value(), Normal: vector() }, outputs: shaderOutput }),
  Glossy: define({ inputs: { Color: white, Roughness: value(.2), Normal: vector() }, outputs: shaderOutput }),
  Glass: define({ inputs: { Color: white, Roughness: value(), ...optics, Fresnel: value(1), Normal: vector() },
    outputs: { Shader: 'shader', Reflectance: 'value' } }),
  Velvet: define({ inputs: { Color: white, Roughness: value(.5), Normal: vector() }, outputs: shaderOutput }),
  Toon: define({ inputs: { Color: white, Size: value(.5), Smooth: value(.05), Normal: vector() },
    outputs: shaderOutput, operations: ['Diffuse','Glossy'] }),
  Emission: define({ inputs: { Color: white, Strength: value(1) }, outputs: shaderOutput }),
  Transparent: define({ inputs: { Color: white }, outputs: shaderOutput }),
  'Mix shader': define({ inputs: { Factor: value(.5), A: shader, B: shader }, outputs: shaderOutput }),
  'Add shader': define({ inputs: { A: shader, B: shader }, outputs: shaderOutput }),
  Fresnel: define({ inputs: { IOR: value(1.45), Normal: vector() }, outputs: { Factor: 'value' } }),
  'Layer weight': define({ inputs: { Blend: value(.5), Normal: vector() }, outputs: { Facing: 'value', Fresnel: 'value' } }),
  Bump: define({ inputs: { Strength: value(.35), Distance: value(.1), Height: value(), Normal: vector() },
    outputs: { Normal: 'vector' }, operations: ['Raise', 'Invert'] }),
  'Normal map': define({ inputs: { Strength: value(1), Color: color([.5,.5,1]) }, outputs: { Normal: 'vector' } }),
  Color: define({ inputs: { Color: color([.07,.64,.48]) }, outputs: { Color: 'color' } }),
  Value: define({ inputs: { Value: value(.5) }, outputs: { Value: 'value' } }),
  Time: define({ inputs: { Rate: value(1), Offset: value() }, outputs: { Seconds: 'value' } }),
  Coordinates: define({ inputs: {}, outputs: { Generated: 'vector', Object: 'vector', Normal: 'vector', UV: 'vector' } }),
  Geometry: define({ inputs: {}, outputs: {
    Position: 'vector', Normal: 'vector', 'True Normal': 'vector', Incoming: 'vector', Backfacing: 'value', Tangent: 'vector',
  } }),
  'Vector rotate': define({ inputs: { Vector: vector(), Center: vector(), Axis: vector([0,0,1]), Angle: value(), Rotation: vector() },
    outputs: { Vector: 'vector' }, operations: ['Axis angle','X axis','Y axis','Z axis','Euler XYZ'] }),
  Mapping: define({ inputs: { Vector: vector(), Location: vector(), Rotation: vector(), Scale: vector([1,1,1]) },
    outputs: { Vector: 'vector' } }),
  Checker: define({ inputs: { ...texture, 'Color 1': color([.04,.09,.21]), 'Color 2': color([.28,.95,.83]) },
    outputs: { Color: 'color', Factor: 'value' } }),
  Noise: define({ inputs: texture, outputs: { Factor: 'value', Color: 'color' } }),
  Voronoi: define({ inputs: { ...texture, Randomness: value(1) },
    outputs: { Distance: 'value', Color: 'color', Position: 'vector' }, operations: ['F1', 'F2'] }),
  Brick: define({ inputs: { ...texture, 'Color 1': color([.56,.15,.055]), 'Color 2': color([.25,.035,.016]),
    Mortar: color([.68,.65,.65]), 'Mortar size': value(.02), 'Mortar smooth': value(.15), Bias: value(),
    Width: value(.5), Height: value(.25), Offset: value(.5), 'Offset frequency': value(2), Squash: value(1),
    'Squash frequency': value(2) }, outputs: { Color: 'color', Factor: 'value' } }),
  Gradient: define({ inputs: { Vector: vector() }, outputs: { Factor: 'value', Color: 'color' },
    operations: ['Linear','Quadratic','Easing','Diagonal','Radial','Quadratic sphere','Spherical'] }),
  Wave: define({ inputs: { ...texture, Phase: value(), ...waveDetail }, outputs: { Factor: 'value', Color: 'color' },
    operations: ['Bands X','Bands Y','Bands Z','Diagonal','Rings X','Rings Y','Rings Z','Spherical'] }),
  Image: define({ inputs: { Vector: vector() }, outputs: { Color: 'color', Alpha: 'value' } }),
  'Color ramp': define({ inputs: { Factor: value(.5) }, outputs: { Color: 'color', Alpha: 'value' },
    operations: ['Linear','Ease','B-spline','Cardinal','Constant'] }),
  Mix: define({ inputs: { Factor: value(.5), A: color([.03,.08,.16]), B: color([.32,.88,.63]) },
    outputs: colorOutput, operations: ['Mix','Add','Multiply','Subtract','Screen','Divide','Difference','Darken','Lighten','Overlay','Soft light','Linear light'] }),
  'Vector math': define({ inputs: { A: vector(), B: vector(), C: vector(), Scale: value(1) },
    outputs: { Vector: 'vector', Value: 'value' }, operations: [...vectorOperations.values()] }),
  'Map range': define({ inputs: { Value: value(), 'From min': value(), 'From max': value(1), 'To min': value(),
    'To max': value(1), Steps: value(4) }, outputs: valueOutput, operations: ['Linear','Stepped','Smooth step','Smoother step'] }),
  Clamp: define({ inputs: { Value: value(), Min: value(), Max: value(1) }, outputs: valueOutput }),
  'RGB to BW': define({ inputs: { Color: white }, outputs: valueOutput }),
  Invert: define({ inputs: { Factor: value(1), Color: white }, outputs: colorOutput }),
  Gamma: define({ inputs: { Color: white, Gamma: value(1) }, outputs: colorOutput }),
  'Hue saturation': define({ inputs: { Hue: value(.5), Saturation: value(1), Value: value(1), Factor: value(1), Color: white }, outputs: colorOutput }),
  'Bright contrast': define({ inputs: { Color: white, Bright: value(), Contrast: value() }, outputs: colorOutput }),
  Math: define({ inputs: { A: value(), B: value(1), C: value() }, outputs: { Value: 'value' },
    operations: [...mathOperations.values()] }),
  Combine: define({ inputs: { X: value(), Y: value(), Z: value() }, outputs: { Vector: 'vector' } }),
  Separate: define({ inputs: { Vector: vector() }, outputs: { X: 'value', Y: 'value', Z: 'value' } }),
  Reroute: define({ inputs: { In: vector() }, outputs: { Out: 'vector' } }),
};
export type MaterialType = keyof typeof materialTypes;

/** Evaluate a color ramp in linear space for stop editing and UI previews. */
export function sampleMaterialRamp(node: MaterialNode, at: number): MaterialStop {
  const stops = node.stops;
  if (!stops?.length) throw new Error('Select a color ramp.');
  let i = 0;
  while (i + 2 < stops.length && at >= stops[i+1].at) i++;
  const left = stops[i], right = stops[i+1] ?? left;
  const prev = stops[i-1] ?? left, next = stops[i+2] ?? right;
  const unit = (n: number) => Math.max(0, Math.min(1, n));
  let x = at < right.at ? unit((at - left.at) / Math.max(1e-8, right.at - left.at)) : 1;
  if (node.operation === 'Ease') x = x * x * (3 - 2 * x);
  if (node.operation === 'Constant') x = Number(at >= right.at);
  const blend = (a: number, b: number, c: number, d: number) => {
    if (node.operation === 'B-spline') {
      return (a*(1-x)**3 + b*(4-6*x*x+3*x**3) + c*(1+3*x+3*x*x-3*x**3) + d*x**3) / 6;
    }
    if (node.operation === 'Cardinal') {
      const m = .71 * (c-a), n = .71 * (d-b);
      return unit(b + m*x + (3*(c-b)-2*m-n)*x*x + (2*(b-c)+m+n)*x**3);
    }
    return b + (c-b)*x;
  };
  const color = left.color.map((b,j) => blend(prev.color[j], b, right.color[j], next.color[j])) as Vec3;
  return { at, color, alpha: blend(prev.alpha, left.alpha, right.alpha, next.alpha) };
}

export function materialNode(type: MaterialType, id: string, x = 0, y = 0): MaterialNode {
  const spec = materialTypes[type];
  const values = Object.fromEntries(Object.entries(spec.inputs).map(([name,{ initial }]) =>
    [name, Array.isArray(initial) ? [...initial] as Vec3 : initial]));
  return { type, id, x, y, values, links: {},
    ...spec.operations && { operation: spec.operations[0] },
    ...type === 'Color ramp' && { stops: [
      { at: 0, color: [.015,.015,.13] as Vec3, alpha: 1 },
      { at: 1, color: [.25,1,.71] as Vec3, alpha: 1 },
    ] },
  };
}

export function createMaterialGraph(base: Vec3 = [.18,.55,.82], roughness = .5, metallic = 0): MaterialGraph {
  const source = materialNode('Color', 'color', 0, 0);
  source.values.Color = [...base];
  const surface = materialNode('Surface', 'surface', 250, 0);
  surface.values.Roughness = roughness;
  surface.values.Metallic = metallic;
  surface.links['Base color'] = { node: source.id, port: 'Color' };
  return { nodes: [source, surface] };
}

const finite = (n: number) => Number.isFinite(n) && Math.abs(n) <= 1e6;
const isVector = (v: unknown) => Array.isArray(v) && v.length === 3 && v.every(finite);
const record = (v: unknown) => !!v && typeof v === 'object' && !Array.isArray(v);

export function validateMaterialGraph(graph: MaterialGraph) {
  if (!graph || !Array.isArray(graph.nodes) || graph.nodes.length > 128) throw new Error('Use up to 128 material nodes.');
  const nodes = new Map<string, MaterialNode>();
  for (const node of graph.nodes) {
    if (!node || typeof node.id !== 'string' || !/^[\w-]{1,64}$/.test(node.id) || nodes.has(node.id) ||
      typeof node.type !== 'string' || !Object.hasOwn(materialTypes, node.type) ||
      !finite(node.x) || !finite(node.y) || !record(node.values) || !record(node.links)) throw new Error('Invalid material node.');
    const { inputs, operations } = materialTypes[node.type];
    const legacy = node.operation === undefined && ['Color ramp','Gradient','Wave'].includes(node.type);
    if (!legacy && (operations ? !operations.includes(node.operation!) : node.operation !== undefined)) throw new Error('Invalid node operation.');
    if (node.invert !== undefined && (node.type !== 'Vector rotate' || typeof node.invert !== 'boolean')) throw new Error('Invalid rotate setting.');
    if (node.profile !== undefined && (node.type !== 'Wave' || !waveProfiles.includes(node.profile))) throw new Error('Invalid wave profile.');
    if (node.clamp !== undefined && typeof node.clamp !== 'boolean') throw new Error('Invalid clamp setting.');
    if (node.image !== undefined && (node.type !== 'Image' || !Number.isInteger(node.image) || node.image < 0 || node.image > 3)) {
      throw new Error('Invalid material image slot.');
    }
    if (Object.keys(node.values).some(key => !Object.hasOwn(inputs, key))) throw new Error('Check the material inputs.');
    for (const [key, spec] of Object.entries(inputs)) {
      const v = node.values[key];
      // Projects saved before shader layers have neither socket on the output.
      if (node.type === 'Surface' && v === undefined && (key === 'Shader' || key === 'Normal')) continue;
      if (node.type === 'Wave' && v === undefined && Object.hasOwn(waveDetail, key)) continue;
      // Earlier glass and principled graphs predate scene color capture.
      if (node.type === 'Glass' && v === undefined && (key === 'Thickness' || key === 'Fresnel')) continue;
      if (node.type === 'Principled' && v === undefined && (key === 'Transmission' || Object.hasOwn(optics, key))) continue;
      if (spec.type === 'value' || spec.type === 'shader' ? typeof v !== 'number' || !finite(v) : !isVector(v)) {
        throw new Error('Invalid ' + node.type + ' input ' + key);
      }
    }
    if (node.type === 'Color ramp') {
      const stops = node.stops;
      if (!Array.isArray(stops) || !stops.length || stops.length > 32 || stops.some((s,i) => !s ||
        !finite(s.at) || s.at < 0 || s.at > 1 || (i > 0 && s.at < stops[i-1].at) ||
        !isVector(s.color) || !finite(s.alpha) || s.alpha < 0 || s.alpha > 1)) throw new Error('Check the color ramp stops.');
    } else if (node.stops !== undefined) throw new Error('Unexpected color stops.');
    nodes.set(node.id, node);
  }
  if (graph.nodes.filter(n => n.type === 'Surface').length !== 1) throw new Error('A material needs exactly one surface.');
  const active = new Set<string>(), depths = new Map<string, number>();
  const visit = (node: MaterialNode): number => {
    if (active.has(node.id)) throw new Error('A material cannot contain a loop. Choose a different socket.');
    if (depths.has(node.id)) return depths.get(node.id)!;
    active.add(node.id);
    let depth = 0;
    for (const [key, link] of Object.entries(node.links)) {
      const src = link && nodes.get(link.node);
      if (!src || !Object.hasOwn(materialTypes[node.type].inputs, key) || typeof link.port !== 'string' ||
          !Object.hasOwn(materialTypes[src.type].outputs, link.port)) throw new Error('Missing material socket.');
      if ((materialTypes[src.type].outputs[link.port] === 'shader') !== (materialTypes[node.type].inputs[key].type === 'shader')) {
        throw new Error('Connect green shader sockets to other shader sockets.');
      }
      depth = Math.max(depth, visit(src) + 1);
      if (depth > 32) throw new Error('Limit material chains to 32 links.');
    }
    depths.set(node.id, depth);
    active.delete(node.id);
    return depth;
  };
  graph.nodes.forEach(visit);
  return graph;
}

export function setMaterialLink(graph: MaterialGraph, target: string, socket: string, source?: MaterialLink) {
  const node = graph.nodes.find(n => n.id === target);
  if (!node || !Object.hasOwn(materialTypes[node.type].inputs, socket)) throw new Error('Unknown destination socket.');
  const links = { ...node.links };
  if (source) links[socket] = source;
  else delete links[socket];
  return validateMaterialGraph({ nodes: graph.nodes.map(n => n === node ? { ...n, links } : n) });
}

export function removeMaterialNode(graph: MaterialGraph, id: string) {
  return validateMaterialGraph({ nodes: graph.nodes.filter(n => n.id !== id).map(n => ({
    ...n, links: Object.fromEntries(Object.entries(n.links).filter(([,link]) => link.node !== id)),
  })) });
}

/** Place dependencies to the left of their consumers, sharing reused nodes. */
export function arrangeMaterial(graph: MaterialGraph): MaterialGraph {
  validateMaterialGraph(graph);
  const levels = new Map<string, number>();
  const nodes = new Map(graph.nodes.map(n => [n.id, n]));
  function place(id: string, depth: number) {
    if ((levels.get(id) ?? -1) >= depth) return;
    levels.set(id, depth);
    for (const { node } of Object.values(nodes.get(id)!.links)) place(node, depth + 1);
  }
  place(graph.nodes.find(n => n.type === 'Surface')!.id, 0);
  for (const node of graph.nodes) if (!levels.has(node.id)) place(node.id, 1);
  const heights = new Map<number, number>();
  const max = Math.max(...levels.values());
  return { nodes: graph.nodes.map(n => {
    const level = levels.get(n.id)!;
    const y = heights.get(level) ?? 0;
    const spec = materialTypes[n.type];
    heights.set(level, y + 96 + 27 * (Object.keys(spec.inputs).length + Object.keys(spec.outputs).length));
    return { ...n, x: (max - level) * 258, y };
  }) };
}
