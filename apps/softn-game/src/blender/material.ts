import { Color } from 'three';
import { arrangeMaterial, materialNode, materialShader, materialTypes, mathOperations, vectorOperations, waveProfiles,
  type GameNode, type MaterialNode, type MaterialType, type Vec3 } from '@softn/game';
import { readTexture } from '../importShader';
import type { BlendRecord } from './dna';

const unit = (x: number) => Math.min(1, Math.max(0, x));
const id = (socket: BlendRecord) => socket.string('identifier') || socket.string('name');
const sockets = (node: BlendRecord) => Array.from(node.list('inputs'));
const value = (s?: BlendRecord) => s?.ref('default_value');
const enabledScalar = (s?: BlendRecord) => !!s?.ref('link') || (value(s)?.floats('value', 1)?.[0] ?? 0) > 0;
const transmission = (node: BlendRecord) => sockets(node).find(s => ['Transmission Weight','Transmission'].includes(id(s)));

async function packedImage(node: BlendRecord) {
  const image = node.ref('id');
  const packed = image?.ref('packedfile') ?? image?.embedded('packedfiles')?.ref('first')?.ref('packedfile');
  const data = packed?.ref('data')?.data;
  const size = packed?.int('size') ?? 0;
  if (!data || size <= 0 || size > data.byteLength || size > 16 * 1024 * 1024) {
    throw new Error('pack a PNG, JPEG or WebP image in the .blend file');
  }
  const linear = /^(Non-Color|Raw|Linear)/i.test(image?.embedded('colorspace_settings')?.string('name') ?? '');
  return { ...await readTexture(new Blob([new Uint8Array(data.buffer, data.byteOffset, size).slice()])), linear };
}

const kinds = new Map<string, MaterialType>([
  ['NodeReroute','Reroute'], ['ShaderNodeRGB','Color'], ['ShaderNodeValue','Value'],
  ['ShaderNodeTexCoord','Coordinates'], ['ShaderNodeUVMap','Coordinates'], ['ShaderNodeTexImage','Image'],
  ['ShaderNodeTexChecker','Checker'], ['ShaderNodeTexNoise','Noise'], ['ShaderNodeTexGradient','Gradient'],
  ['ShaderNodeTexWave','Wave'], ['ShaderNodeMapping','Mapping'], ['ShaderNodeValToRGB','Color ramp'],
  ['ShaderNodeMath','Math'], ['ShaderNodeCombineXYZ','Combine'], ['ShaderNodeCombineColor','Combine'],
  ['ShaderNodeCombineRGB','Combine'], ['ShaderNodeSeparateXYZ','Separate'], ['ShaderNodeSeparateColor','Separate'],
  ['ShaderNodeSeparateRGB','Separate'], ['ShaderNodeMix','Mix'], ['ShaderNodeMixRGB','Mix'],
  ['ShaderNodeVectorMath','Vector math'], ['ShaderNodeClamp','Clamp'], ['ShaderNodeMapRange','Map range'],
  ['ShaderNodeRGBToBW','RGB to BW'], ['ShaderNodeGamma','Gamma'], ['ShaderNodeInvert','Invert'],
  ['ShaderNodeTexVoronoi','Voronoi'], ['ShaderNodeHueSaturation','Hue saturation'], ['ShaderNodeBrightContrast','Bright contrast'],
  ['ShaderNodeBump','Bump'], ['ShaderNodeNormalMap','Normal map'], ['ShaderNodeFresnel','Fresnel'],
  ['ShaderNodeLayerWeight','Layer weight'], ['ShaderNodeBsdfPrincipled','Principled'], ['ShaderNodeBsdfDiffuse','Diffuse'],
  ['ShaderNodeEmission','Emission'], ['ShaderNodeBsdfTransparent','Transparent'],
  ['ShaderNodeMixShader','Mix shader'], ['ShaderNodeAddShader','Add shader'],
  ['ShaderNodeBsdfGlass','Glass'], ['ShaderNodeBsdfGlossy','Glossy'], ['ShaderNodeBsdfAnisotropic','Glossy'],
  ['ShaderNodeBsdfRefraction','Glass'],
  ['ShaderNodeBsdfToon','Toon'], ['ShaderNodeBsdfVelvet','Velvet'], ['ShaderNodeBsdfSheen','Velvet'],
  ['ShaderNodeNewGeometry','Geometry'], ['ShaderNodeVectorRotate','Vector rotate'], ['ShaderNodeTexBrick','Brick'],
]);

function outputPort(type: MaterialType, key: string) {
  switch (type) {
    case 'Glass': case 'Toon': case 'Glossy': case 'Velvet': return 'Shader';
    case 'Geometry': return key;
    case 'Vector rotate': return 'Vector';
    case 'Diffuse': case 'Principled': case 'Emission': case 'Transparent': case 'Mix shader': case 'Add shader': return 'Shader';
    case 'Bump': case 'Normal map': return 'Normal';
    case 'Fresnel': return 'Factor';
    case 'Layer weight': case 'Vector math': case 'Voronoi': return key;
    case 'Map range': case 'Clamp': case 'RGB to BW': return 'Value';
    case 'Reroute': return 'Out';
    case 'Coordinates': return key;
    case 'Separate': return /^(R|Red|X)$/.test(key) ? 'X' : /^(G|Green|Y)$/.test(key) ? 'Y' : 'Z';
    case 'Combine': case 'Mapping': return 'Vector';
    case 'Value': case 'Math': return 'Value';
    default: return key === 'Alpha' ? 'Alpha' : key === 'Fac' ? 'Factor' : 'Color';
  }
}

interface Scope {
  parent?: Scope;
  instance?: BlendRecord;
  nodes: Map<DataView, MaterialNode>;
  groups: Map<DataView, Scope>;
}

async function network(root: BlendRecord, outputSocket: BlendRecord, vertices: Vec3[], warnings: Set<string>, thickness?: BlendRecord) {
  // Each group instance owns an independent set of nodes, while two links
  // to the same instance share the results and the same socket defaults.
  const surface = materialNode('Surface', 'surface');
  const nodes = [surface];
  const top: Scope = { nodes: new Map(), groups: new Map() };
  const images: BlendRecord[] = [];
  let remaining = 2048;
  function assign(target: MaterialNode, key: string, socket?: BlendRecord, depth = 0, scope = top): void {
    if (!socket) return;
    if (depth > 64 || --remaining < 0) throw new Error('oversized or recursive material group');
    const v = value(socket);
    if (v) {
      const data = v.floats('value', /RGBA|Vector/.test(v.type) ? 3 : 1);
      if (data) target.values[key] = typeof target.values[key] === 'number' ? data[0] :
        [data[0], data[1] ?? data[0], data[2] ?? data[0]];
    }
    const link = socket.ref('link');
    if (!link) return;
    const node = link.ref('fromnode'), out = link.ref('fromsock');
    if (!node || !out) throw new Error('missing material link');
    const kind = node.string('idname');
    const output = id(out);
    if (kind === 'ShaderNodeGroup') {
      const tree = node.ref('id');
      if (tree?.type !== 'bNodeTree') throw new Error('missing shader group');
      const outputs = Array.from(tree.list('nodes')).filter(n => n.string('idname') === 'NodeGroupOutput');
      const active = outputs.find(n => n.int('flag') & 64) ?? outputs[0];
      const inlet = active && sockets(active).find(s => id(s) === output);
      if (!inlet) throw new Error('missing group output ' + output);
      const child = scope.groups.get(node.data) ?? { parent: scope, instance: node, nodes: new Map(), groups: new Map() };
      scope.groups.set(node.data, child);
      warnings.add('Shader groups were expanded into editable nodes for each instance.');
      return assign(target, key, inlet, depth + 1, child);
    }
    if (kind === 'NodeGroupInput') {
      const inlet = scope.instance && sockets(scope.instance).find(s => id(s) === output);
      if (!scope.parent || !inlet) throw new Error('missing group input ' + output);
      return assign(target, key, inlet, depth + 1, scope.parent);
    }
    if (kind === 'NodeReroute' && materialTypes[target.type].inputs[key].type === 'shader') {
      return assign(target, key, sockets(node)[0], depth + 1, scope);
    }
    const type = kinds.get(kind);
    if (!type) throw new Error('unsupported node ' + kind);
    const prior = scope.nodes.get(node.data);
    const source = prior ?? materialNode(type, 'n' + nodes.length);
    target.links[key] = { node: source.id, port: outputPort(type, output) };
    if (prior) return;
    if (nodes.length >= 128) throw new Error('oversized material graph');
    scope.nodes.set(node.data, source);
    nodes.push(source);
    const inputs = sockets(node);
    const read = (key: string, name: string | number = key) =>
      assign(source, key, typeof name === 'number' ? inputs[name] : inputs.find(s => id(s) === name), depth + 1, scope);
    const storage = node.ref('storage');
    function readOptics() {
      read('IOR');
      // Thickness is on the material output, including for glass inside a group.
      if (enabledScalar(thickness)) assign(source, 'Thickness', thickness, depth + 1, top);
      else warnings.add('Glass thickness defaults to 0.5 world units and is editable in the node graph.');
      warnings.add('Glass refracts the visible opaque scene using a single layer. Reflections use studio lighting.');
    }
    switch (type) {
      case 'Principled':
        read('Base color','Base Color'); read('Roughness'); read('Metallic'); read('Alpha'); read('Normal');
        if (enabledScalar(transmission(node))) {
          assign(source, 'Transmission', transmission(node), depth + 1, scope);
          readOptics();
        }
        read('Emission', inputs.some(s => id(s) === 'Emission Color') ? 'Emission Color' : 'Emission');
        read('Strength','Emission Strength');
        break;
      case 'Diffuse': read('Color'); read('Roughness'); read('Normal'); break;
      case 'Glass':
        if (kind === 'ShaderNodeBsdfRefraction') source.values.Fresnel = 0;
        read('Color'); read('Roughness'); read('Normal'); readOptics(); break;
      case 'Velvet':
        warnings.add('Sheen and Velvet use view-dependent rim lighting.');
        read('Color'); read('Roughness', inputs.some(s => id(s) === 'Sigma') ? 'Sigma' : 'Roughness'); read('Normal'); break;
      case 'Glossy':
        warnings.add('Glossy uses isotropic studio reflections.');
        read('Color'); read('Roughness'); read('Normal'); break;
      case 'Toon':
        source.operation = node.int('custom1') === 1 ? 'Glossy' : 'Diffuse';
        read('Color'); read('Size'); read('Smooth'); read('Normal'); break;
      case 'Geometry':
        warnings.add('Geometry uses world positions and view-space normals, tangents and incoming vectors.');
        break;
      case 'Vector rotate':
        source.operation = materialTypes[type].operations![node.int('custom1')];
        source.invert = !!node.int('custom2');
        read('Vector'); read('Center'); read('Axis'); read('Angle'); read('Rotation');
        break;
      case 'Transparent': read('Color'); break;
      case 'Emission': read('Color'); read('Strength'); break;
      case 'Mix shader': read('Factor',0); read('A',1); read('B',2); break;
      case 'Add shader': read('A',0); read('B',1); break;
      case 'Layer weight': read('Blend'); read('Normal'); break;
      case 'Fresnel': read('IOR'); read('Normal'); break;
      case 'Bump':
        source.operation = node.int('custom1') & 1 ? 'Invert' : 'Raise';
        read('Strength'); read('Distance'); read('Height'); read('Normal');
        break;
      case 'Normal map':
        if (storage?.int('space')) warnings.add('Normal maps use tangent space and projected UVs.');
        read('Color'); read('Strength'); break;
      case 'Vector math':
        source.operation = vectorOperations.get(node.int('custom1'));
        read('A',0); read('B',1); read('C',2); read('Scale'); break;
      case 'Map range':
        if (output === 'Vector') throw new Error('vector Map Range');
        source.operation = materialTypes[type].operations![storage?.int('interpolation_type') ?? 0];
        source.clamp = !!(storage?.int('clamp') ?? node.int('custom1'));
        read('Value'); read('From min',1); read('From max',2); read('To min',3); read('To max',4); read('Steps');
        break;
      case 'Clamp': read('Value'); read('Min'); read('Max'); break;
      case 'RGB to BW': read('Color'); break;
      case 'Invert': read('Color'); read('Factor','Fac'); break;
      case 'Gamma': read('Color'); read('Gamma'); break;
      case 'Bright contrast': read('Color'); read('Bright'); read('Contrast'); break;
      case 'Hue saturation': read('Hue'); read('Saturation'); read('Value'); read('Factor','Fac'); read('Color'); break;
      case 'Voronoi':
        source.operation = storage?.int('feature') === 1 ? 'F2' : 'F1';
        warnings.add('Voronoi uses approximate 3D Euclidean F1 or F2 cells without fractal detail.');
        read('Vector'); read('Scale'); read('Randomness'); break;
      case 'Reroute': read('In',0); break;
      case 'Color':
      case 'Value': {
        const data = value(out)?.floats('value', type === 'Color' ? 3 : 1);
        if (data) source.values[type] = type === 'Color' ? data as Vec3 : data[0];
        break;
      }
      case 'Coordinates':
        if (output === 'UV') warnings.add('Image and UV coordinates use the editable mesh’s projected UVs.');
        break;
      case 'Image': {
        let index = images.findIndex(item => item.ref('id')?.data === node.ref('id')?.data);
        if (index < 0) index = images.push(node) - 1;
        if (index >= 4) throw new Error('up to four packed textures per material are supported');
        source.image = index;
        warnings.add('Image and UV coordinates use the editable mesh’s projected UVs.');
        read('Vector');
        break;
      }
      case 'Checker': read('Vector'); read('Scale'); read('Color 1','Color1'); read('Color 2','Color2'); break;
      case 'Brick':
        read('Vector'); read('Scale'); read('Color 1','Color1'); read('Color 2','Color2'); read('Mortar');
        read('Mortar size','Mortar Size'); read('Mortar smooth','Mortar Smooth'); read('Bias');
        read('Width','Brick Width'); read('Height','Row Height');
        source.values.Offset = storage?.floats('offset',1)?.[0] ?? .5;
        source.values['Offset frequency'] = storage?.int('offset_freq') ?? 2;
        source.values.Squash = storage?.floats('squash',1)?.[0] ?? 1;
        source.values['Squash frequency'] = storage?.int('squash_freq') ?? 2;
        warnings.add('Brick uses approximate tile tint and filtered mortar edges.');
        break;
      case 'Noise':
        warnings.add('Noise uses an approximation with three octaves.');
        read('Vector'); read('Scale');
        break;
      case 'Gradient':
        source.operation = materialTypes[type].operations![storage?.int('gradient_type') ?? 0];
        read('Vector');
        break;
      case 'Wave':
        source.operation = materialTypes[type].operations![storage?.int('wave_type') === 1 ?
          4 + storage.int('rings_direction') : storage?.int('bands_direction') ?? 0];
        source.profile = waveProfiles[storage?.int('wave_profile') ?? 0];
        read('Vector'); read('Scale'); read('Phase', 'Phase Offset');
        read('Distortion'); read('Detail'); read('Detail scale','Detail Scale'); read('Detail roughness','Detail Roughness');
        if (source.links.Distortion || source.values.Distortion) warnings.add('Wave distortion uses approximate noise with up to eight octaves.');
        break;
      case 'Mapping': read('Vector'); read('Rotation'); read('Scale'); read('Location'); break;
      case 'Color ramp': {
        const count = storage?.int('tot') ?? 0;
        if (!storage || count < 1 || count > 32) throw new Error('invalid color ramp');
        source.operation = materialTypes[type].operations![storage.int('ipotype')];
        if (storage.int('color_mode')) warnings.add('Color ramps interpolate in RGB.');
        read('Factor', 0);
        source.stops = Array.from({ length: count }, (_,i) => {
          const stop = storage.embedded('data', i);
          if (!stop) throw new Error('missing color stop');
          return { color: ['r','g','b'].map(k => stop.floats(k, 1)?.[0] ?? 0) as Vec3,
            at: stop.floats('pos', 1)?.[0] ?? 0, alpha: stop.floats('a', 1)?.[0] ?? 1 };
        });
        break;
      }
      case 'Math':
        source.operation = mathOperations.get(node.int('custom1'));
        source.clamp = !!(node.int('custom2') & 1);
        read('A',0); read('B',1); read('C',2);
        break;
      case 'Combine': read('X',0); read('Y',1); read('Z',2); break;
      case 'Separate': read('Vector',0); break;
      case 'Mix': {
        const modern = kind === 'ShaderNodeMix';
        const suffix = output.split('_')[1] ?? 'Color';
        const blend = modern ? storage?.int('blend_type') ?? 0 : node.int('custom1');
        source.operation = materialTypes.Mix.operations![blend < 10 ? blend : blend === 16 || blend === 17 ? blend - 6 : -1];
        source.clamp = modern ? !!storage?.int('clamp_result') : !!(node.int('custom2') & 1);
        read('Factor',0); read('A',modern ? 'A_' + suffix : 1); read('B',modern ? 'B_' + suffix : 2);
        break;
      }
    }
  }
  const finish = async () => {
    const graph = arrangeMaterial({ nodes });
    const [first, ...maps] = await Promise.all(images.map(packedImage));
    return materialShader(graph, vertices, first, 1, maps);
  };
  if (!['ShaderNodeBsdfPrincipled','ShaderNodeBsdfDiffuse','ShaderNodeEmission'].includes(root.string('idname')) ||
      (root.string('idname') === 'ShaderNodeBsdfPrincipled' && enabledScalar(transmission(root)))) {
    assign(surface, 'Shader', outputSocket);
    return finish();
  }
  top.nodes.set(root.data, surface);
  const inputs = sockets(root);
  const get = (...names: string[]) => inputs.find(s => names.includes(id(s)));
  const emission = root.string('idname') === 'ShaderNodeEmission';
  if (emission) surface.values['Base color'] = [0,0,0];
  else assign(surface, 'Base color', get('Base Color', 'Color'));
  assign(surface,'Metallic',get('Metallic'));
  assign(surface,'Roughness',get('Roughness'));
  assign(surface,'Emission',emission ? get('Color') : get('Emission','Emission Color'));
  assign(surface,'Strength',get('Emission Strength','Strength'));
  assign(surface,'Alpha',get('Alpha'));
  assign(surface,'Normal',get('Normal'));
  return finish();
}

export async function surface(object: BlendRecord, mesh: BlendRecord, slot: number, warnings: Set<string>, vertices: Vec3[] = []): Promise<Partial<GameNode>> {
  const mat = object.ref('mat')?.slot(slot) ?? mesh.ref('mat')?.slot(slot);
  if (mat?.type !== 'Material') return {};
  let rgb = ['r', 'g', 'b'].map(ch => mat.floats(ch, 1)?.[0] ?? .8);
  let metalness = mat.floats('metallic', 1)?.[0] ?? 0, roughness = mat.floats('roughness', 1)?.[0] ?? .5;
  const tree = mat.ref('nodetree');
  let shader: GameNode['shader'];
  if (tree && mat.int('use_nodes', 1)) {
    const outputs = Array.from(tree.list('nodes')).filter(n => n.string('idname') === 'ShaderNodeOutputMaterial');
    const output = outputs.find(n => n.int('flag') & 64) ?? outputs[0];
    const outputSocket = output && sockets(output).find(s => id(s) === 'Surface');
    const root = outputSocket?.ref('link')?.ref('fromnode');
    const kind = root?.string('idname');
    if (!root || !outputSocket) {
      warnings.add('Unsupported surface outputs use their viewport colors.');
    } else {
      const layered = (kind !== 'ShaderNodeBsdfDiffuse' && kind !== 'ShaderNodeBsdfPrincipled' && kind !== 'ShaderNodeEmission') ||
        (kind === 'ShaderNodeBsdfPrincipled' && enabledScalar(transmission(root)));
      let procedural = layered || kind === 'ShaderNodeEmission';
      for (const socket of layered ? [] : sockets(root)) {
        const key = id(socket);
        if (socket.ref('link')) {
          if (['Color','Base Color','Roughness','Metallic','Emission','Emission Color','Emission Strength','Alpha','Strength','Normal'].includes(key)) procedural = true;
          else warnings.add('Unsupported linked material input ' + key + ' was skipped.');
        }
        const v = value(socket);
        if (!v) continue;
        if (key === 'Base Color' || key === 'Color') rgb = v.floats('value', 3) ?? rgb;
        if (key === 'Roughness') roughness = v.floats('value', 1)?.[0] ?? roughness;
        if (key === 'Metallic') metalness = v.floats('value', 1)?.[0] ?? metalness;
        if (key === 'Alpha' && (v.floats('value', 1)?.[0] ?? 1) < 1) procedural = true;
        if (key === 'Emission Strength' && (v.floats('value', 1)?.[0] ?? 0) > 0 &&
          sockets(root).some(s => /^(Emission|Emission Color)$/.test(id(s)) && value(s)?.floats('value', 3)?.some(n => n > 0))) procedural = true;
      }
      if (procedural) {
        try {
          shader = await network(root, outputSocket, vertices, warnings, sockets(output!).find(s => id(s) === 'Thickness'));
          warnings.add('Linked materials become editable node graphs with approximate lighting and coordinates.');
        } catch (error) {
          warnings.add('Material uses a plain fallback. ' + String(error).slice(0, 160));
        }
      }
    }
  }
  return { color: '#' + new Color(unit(rgb[0]), unit(rgb[1]), unit(rgb[2])).getHexString(),
    metalness: unit(metalness), roughness: unit(roughness), ...(shader && { shader }) };
}
