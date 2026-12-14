import { createShader, shaderSamplers, validateShader, type ShaderProgram, type SurfaceShader } from './shader';
import { materialTypes, validateMaterialGraph, mathOperations, type MaterialGraph, type MaterialLink, type MaterialNode } from './materialGraph';
import { blendColor, materialFunctions, vectorMath } from './materialFunctions';
import { lampFragment, lampShadows, lampVertex } from './lightingShader';
import type { Vec3 } from './project';

const literal = (n: number) => Number(n.toPrecision(7)).toString().replace(/^(-?\d+)$/, '$1.0');
const vec = (v: number[]) => 'vec3(' + v.map(literal).join(', ') + ')';

// Shared view-space preview lighting. The material remains editable GLSL.
export const materialLighting = `vec3 studioLight(vec3 base, vec3 n, vec3 viewDir, float roughness, float metallic) {
  vec3 lightDir = normalize(vec3(-0.4, 0.8, 0.55));
  float diffuse = max(dot(n, lightDir), 0.0);
  float specular = pow(max(dot(n, normalize(lightDir + viewDir)), 0.0), mix(96.0, 3.0, clamp(roughness, 0.0, 1.0)));
  return base * (0.40 + diffuse * 0.72) + mix(vec3(0.04), base, metallic) * specular;
}`;


const noise = `float hashCell(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}
float valueNoise(vec3 p) {
  vec3 a = floor(p), f = smoothstep(vec3(0.0), vec3(1.0), fract(p));
  vec3 b = a + 1.0;
  return mix(mix(mix(hashCell(a), hashCell(vec3(b.x, a.yz)), f.x),
                 mix(hashCell(vec3(a.x, b.y, a.z)), hashCell(vec3(b.xy, a.z)), f.x), f.y),
             mix(mix(hashCell(vec3(a.xy, b.z)), hashCell(vec3(b.x, a.y, b.z)), f.x),
                 mix(hashCell(vec3(a.x, b.yz)), hashCell(b), f.x), f.y), f.z);
}`;

function math(operation: number, a: string, b: string, c: string) {
  const unary = new Map([[4, 'sin'], [5, 'cos'], [6, 'tan'], [14, 'round'], [18, 'abs'],
    [20, 'floor'], [21, 'ceil'], [22, 'fract'], [23, 'sqrt'], [25, 'sign'], [26, 'exp'], [27, 'radians'], [28, 'degrees']]);
  if (unary.has(operation)) return unary.get(operation) + '(' + a + ')';
  switch (operation) {
    case 0: return a + ' + ' + b;
    case 1: return a + ' - ' + b;
    case 2: return a + ' * ' + b;
    case 3: return '(' + b + ' == 0.0 ? 0.0 : ' + a + ' / ' + b + ')';
    case 10: return 'pow(' + a + ', ' + b + ')';
    case 12: return 'min(' + a + ', ' + b + ')';
    case 13: return 'max(' + a + ', ' + b + ')';
    case 15: return 'float(' + a + ' < ' + b + ')';
    case 16: return 'float(' + a + ' > ' + b + ')';
    case 17: return 'mod(' + a + ', ' + b + ')';
    case 36: return a + ' * ' + b + ' + ' + c;
    default: throw new Error('unsupported Math operation ' + operation);
  }
}


/** Build a self-contained GLSL program from typed data. Only the surface's
 * dependencies are emitted, with shared outputs evaluated once. */
export function materialShader(graph: MaterialGraph, vertices: Vec3[] = [],
  texture?: ShaderProgram['texture'], speed = 1, maps?: ShaderProgram['maps']): SurfaceShader {
  validateMaterialGraph(graph);
  const nodes = new Map(graph.nodes.map(n => [n.id, n]));
  const surface = graph.nodes.find(n => n.type === 'Surface')!;
  const cache = new Map<string, string>();
  const lines: string[] = [];
  const textures = [texture, ...maps ?? []];
  const helpers = new Set<string>();
  let transparent = false;
  let noisy = false;
  const emit = (code: string, type = 'vec3') => {
    const name = 'node' + lines.length;
    lines.push(type + ' ' + name + ' = ' + code + ';');
    return name;
  };
  const input = (node: MaterialNode, port: string) => {
    const link = node.links[port];
    if (link) {
      const source = nodes.get(link.node)!;
      const result = output(link);
      if (materialTypes[node.type].inputs[port].type === 'value') {
        const type = materialTypes[source.type].outputs[link.port];
        if (type === 'color') return 'vec3(dot(' + result + ', vec3(0.2126, 0.7152, 0.0722)))';
        if (type === 'vector') return 'vec3(dot(' + result + ', vec3(0.33333333)))';
      }
      return result;
    }
    if (port === 'Normal') return 'normalize(surfaceNormal)';
    if (materialTypes[node.type].inputs[port].type === 'shader') return 'vec4(0.0, 0.0, 0.0, 1.0)';
    const value = node.values[port] ?? materialTypes[node.type].inputs[port].initial;
    if (port === 'Vector' && node.type !== 'Reroute' && node.type !== 'Separate') {
      return node.type === 'Image' ? 'vec3(texCoord, 0.0)' : 'generated';
    }
    return typeof value === 'number' ? vec([value]) : vec(value);
  };
  function output(link: MaterialLink): string {
    const key = link.node + '/' + link.port;
    const prior = cache.get(key);
    if (prior) return prior;
    const node = nodes.get(link.node)!;
    const result = emit(expression(node, link.port), materialTypes[node.type].outputs[link.port] === 'shader' ? 'vec4' : 'vec3');
    cache.set(key, result);
    return result;
  }
  function reflectance(node: MaterialNode) {
    helpers.add(materialFunctions.dielectric);
    const strength = node.type === 'Glass' ? input(node, 'Fresnel') + '.x' : '1.0';
    return `studioReflectance(${input(node, 'Normal')}, ${input(node, 'IOR')}.x, ${strength})`;
  }
  function glass(node: MaterialNode) {
    helpers.add(materialFunctions.glossy);
    helpers.add(materialFunctions.dielectric);
    helpers.add(materialFunctions.glass);
    transparent = true;
    const tint = input(node, node.type === 'Glass' ? 'Color' : 'Base color');
    const reflection = node.type === 'Glass' ? output({ node: node.id, port: 'Reflectance' }) + '.x' : reflectance(node);
    const args = [tint, input(node, 'Normal'), input(node, 'IOR') + '.x',
      input(node, 'Thickness') + '.x', input(node, 'Roughness') + '.x', reflection];
    return `studioGlass(${args.join(', ')})`;
  }
  function principal(node: MaterialNode) {
    const [base, metal, rough, glow, power, alpha, normal] = ['Base color','Metallic','Roughness','Emission','Strength','Alpha','Normal']
      .map(port => input(node, port));
    transparent ||= !!node.links.Alpha || alpha !== 'vec3(1.0)';
    let lit = `studioLight(${base}, ${normal}, normalize(eye), ${rough}.x, ${metal}.x)`;
    let opacity = `clamp(${alpha}.x, 0.0, 1.0)`;
    if (node.type === 'Principled' && (node.links.Transmission || Number(node.values.Transmission) > 0)) {
      const weight = emit(`clamp(${input(node, 'Transmission')}.x, 0.0, 1.0) * (1.0 - clamp(${metal}.x, 0.0, 1.0))`, 'float');
      const transmitted = emit(glass(node), 'vec4');
      lit = `mix(${lit}, ${transmitted}.rgb, ${weight})`;
      opacity += ` * mix(1.0, ${transmitted}.a, ${weight})`;
    }
    return `vec4(${lit} + ${glow} * ${power}.x, ${opacity})`;
  }
  function expression(node: MaterialNode, port: string): string {
    const get = (key: string) => input(node, key);
    const scalar = (key: string) => get(key) + '.x';
    const factor = () => `clamp(${scalar('Factor')}, 0.0, 1.0)`;
    switch (node.type) {
      case 'Principled': return principal(node);
      case 'Toon':
        helpers.add(materialFunctions.toon);
        return `vec4(studioToon(${get('Color')}, ${get('Normal')}, ${scalar('Size')}, ${scalar('Smooth')}, ${node.operation === 'Glossy'}), 1.0)`;
      case 'Velvet':
        helpers.add(materialFunctions.velvet);
        return `vec4(studioVelvet(${get('Color')}, ${get('Normal')}, ${scalar('Roughness')}), 1.0)`;
      case 'Glossy': {
        helpers.add(materialFunctions.glossy);
        return `vec4(studioGloss(${get('Color')}, ${get('Normal')}, ${scalar('Roughness')}), 1.0)`;
      }
      case 'Glass': return port === 'Reflectance' ? `vec3(${reflectance(node)})` : glass(node);
      case 'Diffuse': return `vec4(studioLight(${get('Color')}, ${get('Normal')}, normalize(eye), ${scalar('Roughness')}, 0.0), 1.0)`;
      case 'Emission': return `vec4(${get('Color')} * ${scalar('Strength')}, 1.0)`;
      case 'Transparent':
        transparent = true;
        return `vec4(0.0, 0.0, 0.0, 1.0 - clamp(dot(${get('Color')}, vec3(0.33333333)), 0.0, 1.0))`;
      case 'Mix shader': {
        const a = get('A'), b = get('B'), t = factor();
        // Blend premultiplied light, then return straight alpha to Three.
        const weight = emit(`vec2((1.0 - ${t}) * ${a}.a, ${t} * ${b}.a)`, 'vec2');
        const alpha = emit(`${weight}.x + ${weight}.y`, 'float');
        return `vec4((${a}.rgb * ${weight}.x + ${b}.rgb * ${weight}.y) / max(1e-8, ${alpha}), ${alpha})`;
      }
      case 'Add shader': {
        const a = get('A'), b = get('B');
        return `vec4(${a}.rgb + ${b}.rgb, max(${a}.a, ${b}.a))`;
      }
      case 'Bump': {
        helpers.add(materialFunctions.bump);
        const sign = node.operation === 'Invert' ? '-1.0 * ' : '';
        return `studioBump(${get('Normal')}, ${scalar('Height')}, ${sign}${scalar('Distance')} * ${scalar('Strength')})`;
      }
      case 'Normal map':
        helpers.add(materialFunctions.normal);
        return `studioNormal(${get('Color')}, ${scalar('Strength')})`;
      case 'Fresnel':
        helpers.add(materialFunctions.fresnel);
        return `vec3(studioFresnel(${get('Normal')}, max(0.001, ${scalar('IOR')})))`;
      case 'Layer weight': {
        const b = emit(`clamp(${scalar('Blend')}, 0.001, 0.999)`, 'float');
        if (port === 'Facing') {
          return `vec3(1.0 - pow(clamp(abs(dot(${get('Normal')}, normalize(eye))), 0.0, 1.0), ${b} < 0.5 ? 2.0 * ${b} : 0.5 / (1.0 - ${b})))`;
        }
        helpers.add(materialFunctions.fresnel);
        return `vec3(studioFresnel(${get('Normal')}, 1.0 / (1.0 - ${b})))`;
      }
      case 'Reroute': return get('In');
      case 'Color': return get('Color');
      case 'Value': return get('Value');
      case 'Time': return 'vec3(time * ' + scalar('Rate') + ' + ' + scalar('Offset') + ')';
      case 'Geometry':
        if (port === 'Position') return 'worldPoint';
        if (port === 'Normal') return 'normalize(surfaceNormal)';
        if (port === 'True Normal') return 'normalize(cross(dFdx(-eye), dFdy(-eye)))';
        if (port === 'Incoming') return 'normalize(eye)';
        if (port === 'Backfacing') return 'vec3(float(!gl_FrontFacing))';
        return 'normalize(dFdx(-eye) * dFdy(texCoord.y) - dFdy(-eye) * dFdx(texCoord.y))';
      case 'Coordinates':
        if (port === 'Generated') return 'generated';
        if (port === 'Object') return 'localPoint';
        if (port === 'Normal') return 'normalize(localNormal)';
        return 'vec3(texCoord, 0.0)';
      case 'Image': {
        const slot = node.image ?? 0;
        if (!textures[slot]) throw new Error('Load a texture into slot ' + (slot + 1) + ' before connecting the Image node.');
        return 'vec3(texture(' + shaderSamplers[slot] + ', ' + get('Vector') + '.xy).' + (port === 'Alpha' ? 'a' : 'rgb') + ')';
      }
      case 'Voronoi': {
        noisy = true;
        helpers.add(materialFunctions.voronoi);
        const key = node.id + '/sites';
        const scale = scalar('Scale');
        if (!cache.has(key)) cache.set(key, emit(`studioCells(${get('Vector')} * ${scale}, clamp(${scalar('Randomness')}, 0.0, 1.0), ${node.operation === 'F2'})`, 'StudioCell'));
        const cells = cache.get(key);
        if (port === 'Distance') return `vec3(${cells}.distanceToSite)`;
        if (port === 'Position') return `${cells}.position / (${scale} == 0.0 ? 1.0 : ${scale})`;
        return `${cells}.color`;
      }
      case 'Checker': {
        const cells = 'floor(' + get('Vector') + ' * ' + scalar('Scale') + ' + 0.00001)';
        const fac = 'mod(dot(' + cells + ', vec3(1.0)), 2.0)';
        return port === 'Factor' ? 'vec3(' + fac + ')' : 'mix(' + get('Color 2') + ', ' + get('Color 1') + ', ' + fac + ')';
      }
      case 'Brick': {
        noisy = true;
        helpers.add(materialFunctions.brick);
        const key = node.id + '/brick';
        if (!cache.has(key)) {
          const pair = (a: string, b: string) => `vec2(${scalar(a)}, ${scalar(b)})`;
          const args = [`${get('Vector')}.xy * ${scalar('Scale')}`, pair('Width','Height'),
            get('Color 1'), get('Color 2'), get('Mortar'), scalar('Mortar size'), scalar('Mortar smooth'),
            scalar('Bias'), pair('Offset','Offset frequency'), pair('Squash','Squash frequency')];
          cache.set(key, emit(`studioBrick(${args.join(', ')})`, 'vec4'));
        }
        return port === 'Color' ? cache.get(key)! + '.rgb' : `vec3(${cache.get(key)}.a)`;
      }
      case 'Noise': {
        noisy = true;
        const p = emit(get('Vector') + ' * ' + scalar('Scale'));
        return 'vec3(0.6 * valueNoise(' + p + ') + 0.3 * valueNoise(2.0 * ' + p + ') + 0.1 * valueNoise(4.0 * ' + p + '))';
      }
      case 'Gradient': {
        const p = get('Vector');
        const radius = `max(1.0 - length(${p}), 0.0)`;
        let t = p + '.x';
        switch (node.operation) {
          case 'Quadratic': t = `pow(max(${p}.x, 0.0), 2.0)`; break;
          case 'Easing': t = `smoothstep(0.0, 1.0, ${p}.x)`; break;
          case 'Diagonal': t = `(${p}.x + ${p}.y) * 0.5`; break;
          case 'Radial': t = `0.5 + atan(${p}.y, ${p}.x + 1e-8) / 6.2831853`; break;
          case 'Quadratic sphere': t = `pow(${radius}, 2.0)`; break;
          case 'Spherical': t = radius; break;
        }
        return `vec3(clamp(${t}, 0.0, 1.0))`;
      }
      case 'Wave': {
        const p = get('Vector'), scale = scalar('Scale');
        const op = node.operation ?? 'Bands X';
        const axes = ['x','y','z'];
        const i = materialTypes.Wave.operations!.indexOf(op);
        const base = i < 3 ? `20.0 * ${p}.${axes[i]}` :
          i === 3 ? `10.0 * dot(${p}, vec3(1.0))` :
          i === 7 ? `20.0 * length(${p})` : `20.0 * length(${p}.${['yz','xz','xy'][i - 4]})`;
        let phase = `${base} * ${scale} + ${scalar('Phase')}`;
        if (node.links.Distortion || node.values.Distortion) {
          noisy = true;
          helpers.add(materialFunctions.detail);
          phase += ` + ${scalar('Distortion')} * studioDetail(${p} * ${scale} * ${scalar('Detail scale')}, ${scalar('Detail')}, ${scalar('Detail roughness')})`;
        }
        if (node.profile === 'Triangle') return `vec3(1.0 - abs(2.0 * fract((${phase}) / 6.2831853) - 1.0))`;
        if (node.profile === 'Saw') return `vec3(fract((${phase}) / 6.2831853))`;
        return `vec3(0.5 - 0.5 * cos(${phase}))`;
      }
      case 'Vector rotate': {
        helpers.add(materialFunctions.rotate);
        const c = get('Center');
        let point = emit(`${get('Vector')} - ${c}`);
        const sign = node.invert ? '-1.0 * ' : '';
        const axes = ['vec3(1.0,0.0,0.0)','vec3(0.0,1.0,0.0)','vec3(0.0,0.0,1.0)'];
        if (node.operation === 'Euler XYZ') {
          const angles = get('Rotation');
          for (const i of node.invert ? [2,1,0] : [0,1,2]) {
            point = emit(`studioRotate(${point}, ${axes[i]}, ${sign}${angles}.${'xyz'[i]})`);
          }
        } else {
          const axis = axes[materialTypes[node.type].operations!.indexOf(node.operation!) - 1] ?? get('Axis');
          point = emit(`studioRotate(${point}, ${axis}, ${sign}${scalar('Angle')})`);
        }
        return point + ' + ' + c;
      }
      case 'Mapping': {
        const rot = emit(get('Rotation'));
        const point = emit(get('Vector') + ' * ' + get('Scale'));
        for (const [axis, pair] of [['x','yz'], ['y','zx'], ['z','xy']]) {
          const a = rot + '.' + axis;
          lines.push(point + '.' + pair + ' = mat2(cos(' + a + '), sin(' + a + '), -sin(' + a + '), cos(' + a + ')) * ' + point + '.' + pair + ';');
        }
        return point + ' + ' + get('Location');
      }
      case 'Color ramp': {
        const key = node.id + '/ramp';
        if (!cache.has(key)) {
          const f = scalar('Factor'), stops = node.stops!;
          const colors = stops.map(s => emit(`vec4(${vec(s.color)}, ${literal(s.alpha)})`, 'vec4'));
          let result = colors[0];
          for (let i = 1; i < stops.length; i++) {
            const lo = literal(stops[i-1].at), hi = literal(stops[i].at);
            let t = `clamp((${f} - ${lo}) / max(1e-8, ${hi} - ${lo}), 0.0, 1.0)`;
            if (node.operation === 'Constant' || lo === hi) t = `step(${hi}, ${f})`;
            else if (node.operation === 'Ease') t = `smoothstep(${lo}, ${hi}, ${f})`;
            if (node.operation === 'B-spline' || node.operation === 'Cardinal') {
              helpers.add(materialFunctions.ramp);
              const a = colors[Math.max(i - 2, 0)], d = colors[Math.min(i + 1, colors.length - 1)];
              const segment = `studioSpline(${a}, ${colors[i-1]}, ${colors[i]}, ${d}, ${t}, ${node.operation === 'Cardinal'})`;
              result = emit(i === 1 ? segment : `${f} < ${lo} ? ${result} : ${segment}`, 'vec4');
            } else result = emit(`mix(${result}, ${colors[i]}, ${t})`, 'vec4');
          }
          cache.set(key, result);
        }
        return port === 'Alpha' ? `vec3(${cache.get(key)}.a)` : cache.get(key)! + '.rgb';
      }
      case 'Math': {
        const operation = [...mathOperations].find(([,label]) => label === node.operation)![0];
        const result = math(operation, scalar('A'), scalar('B'), scalar('C'));
        return 'vec3(' + (node.clamp ? 'clamp(' + result + ', 0.0, 1.0)' : result) + ')';
      }
      case 'Combine': return 'vec3(' + ['X','Y','Z'].map(scalar).join(', ') + ')';
      case 'Separate': return 'vec3(' + get('Vector') + '.' + port.toLowerCase() + ')';
      case 'Vector math': return vectorMath(node.operation!, get('A'), get('B'), get('C'), scalar('Scale'));
      case 'Map range': {
        const range = emit(`${scalar('From max')} - ${scalar('From min')}`, 'float');
        const t = emit(`${range} == 0.0 ? 0.0 : (${scalar('Value')} - ${scalar('From min')}) / ${range}`, 'float');
        if (node.operation === 'Stepped') {
          const steps = scalar('Steps');
          lines.push(`${t} = ${steps} > 0.0 ? floor(${t} * (${steps} + 1.0)) / ${steps} : 0.0;`);
        }
        if (node.clamp || node.operation!.startsWith('Smooth')) lines.push(`${t} = clamp(${t}, 0.0, 1.0);`);
        if (node.operation === 'Smooth step') lines.push(`${t} = smoothstep(0.0, 1.0, ${t});`);
        if (node.operation === 'Smoother step') lines.push(`${t} = ${t} * ${t} * ${t} * (${t} * (6.0 * ${t} - 15.0) + 10.0);`);
        return `vec3(mix(${scalar('To min')}, ${scalar('To max')}, ${t}))`;
      }
      case 'Clamp': return `vec3(min(max(${scalar('Value')}, ${scalar('Min')}), ${scalar('Max')}))`;
      case 'RGB to BW': return `vec3(dot(${get('Color')}, vec3(0.2126, 0.7152, 0.0722)))`;
      case 'Gamma': return `pow(max(${get('Color')}, vec3(0.0)), vec3(${scalar('Gamma')}))`;
      case 'Invert': return `mix(${get('Color')}, 1.0 - ${get('Color')}, ${factor()})`;
      case 'Bright contrast': return `max(vec3(0.0), (${get('Color')} - 0.5) * (1.0 + ${scalar('Contrast')}) + 0.5 + ${scalar('Bright')})`;
      case 'Hue saturation':
        helpers.add(materialFunctions.hsv);
        return `mix(${get('Color')}, studioHSV(${get('Color')}, ${scalar('Hue')}, ${scalar('Saturation')}, ${scalar('Value')}), ${factor()})`;
      case 'Mix': {
        const a = get('A'), b = get('B');
        const mix = `mix(${a}, ${blendColor(node.operation!, a, b)}, ${factor()})`;
        return node.clamp ? `clamp(${mix}, 0.0, 1.0)` : mix;
      }
      case 'Surface': throw new Error('The material surface has no output socket.');
    }
  }
  const final = surface.links.Shader ? input(surface, 'Shader') : principal(surface);
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const [x,y,z] of vertices) [x,-z,y].forEach((n,i) => {
    min[i] = Math.min(n, min[i]);
    max[i] = Math.max(n, max[i]);
  });
  const bounds = vertices.length ? '(localPoint - ' + vec(min) + ') / ' + vec(max.map((n,i) => Math.max(1e-6, n - min[i]))) : 'localPoint + 0.5';
  const optics = helpers.has(materialFunctions.dielectric);
  const program: ShaderProgram = {
    glsl3: true, uniforms: {}, transparent, sceneLights:true,
    ...helpers.has(materialFunctions.glass) && { sceneColor: true },
    vertex: `${lampVertex}
out vec3 localPoint, localNormal, surfaceNormal, eye, worldPoint;
out vec2 texCoord;
${optics ? 'flat out vec3 studioProjection;' : ''}
void main() {
  ${optics ? 'studioProjection = vec3(projectionMatrix[0][0] * 0.5, projectionMatrix[1][1] * 0.5, projectionMatrix[3][3]);' : ''}
  localPoint = vec3(position.x, -position.z, position.y);
  vec3 world = (modelMatrix * vec4(position, 1.0)).xyz;
  worldPoint = vec3(world.x, -world.z, world.y);
  localNormal = vec3(normal.x, -normal.z, normal.y);
  surfaceNormal = normalMatrix * normal;
  vec3 transformedNormal = normalize(surfaceNormal);
  vec4 worldPosition = vec4(world,1.);
  ${lampShadows}
  texCoord = uv;
  vec4 p = modelViewMatrix * vec4(position, 1.0);
  eye = -p.xyz;
  gl_Position = projectionMatrix * p;
}`,
    fragment: `in vec3 localPoint, localNormal, surfaceNormal, eye, worldPoint;
in vec2 texCoord;
out vec4 finalColor;
uniform float time;
${lampFragment}
${textures.map((t,i) => t ? 'uniform sampler2D ' + shaderSamplers[i] + ';' : '').join('\n')}
${noisy ? noise : ''}
${[...helpers].join('\n')}
vec3 studioLight(vec3 base, vec3 n, vec3 viewDir, float roughness, float metallic) {
#if NUM_DIR_LIGHTS + NUM_POINT_LIGHTS + NUM_SPOT_LIGHTS + NUM_HEMI_LIGHTS > 0
  return studioLit(base,normalize(n),isOrthographic ? vec3(0.,0.,1.) : viewDir,roughness,metallic,-eye);
#else
  return base * (0.4 + 0.72 * max(0.,dot(normalize(n),normalize(vec3(-0.4,0.8,0.55)))));
#endif
}
void main() {
  vec3 generated = ${bounds};
  ${lines.join('\n  ')}
  finalColor = linearToOutputTexel(studioFog(${final}, eye.z));
}`,
  };
  if (texture) program.texture = texture;
  if (maps?.length) program.maps = maps;
  const result = { ...createShader('Program'), program, graph, speed };
  validateShader(result);
  return result;
}
