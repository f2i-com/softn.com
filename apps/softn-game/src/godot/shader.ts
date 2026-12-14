import { addUniform, boundedLoops } from './shaderSyntax';
import { lampFragment, lampVertex, lampShadows, shaderSamplers, type ShaderProgram, type UniformInput } from '@softn/game';
import { programShader, readTexture } from '../importShader';
import { sourceText } from './source';
import type { Files, Entry, Warn, readProject } from './text';

type Resource = ReturnType<typeof readProject>['resource'];

// Extract balanced stage bodies, retaining shared constants and pure helpers.
function splitStages(source: string) {
  const parts = new Map<string, string>();
  let shared = '', offset = 0;
  const stage = /\bvoid\s+(vertex|fragment)\s*\(\s*\)\s*\{/g;
  for (;;) {
    const match = stage.exec(source);
    if (!match) break;
    shared += source.slice(offset, match.index);
    let depth = 1, i = stage.lastIndex;
    for (; i < source.length && depth; i++) {
      if (source[i] === '{') depth++;
      if (source[i] === '}') depth--;
    }
    if (depth || parts.has(match[1])) throw new Error('unbalanced or duplicate stage');
    parts.set(match[1], source.slice(stage.lastIndex, i - 1).trim());
    stage.lastIndex = offset = i;
  }
  if (!parts.size) throw new Error('missing vertex() or fragment()');
  shared += source.slice(offset);
  return { shared, vertex: parts.get('vertex') ?? '', fragment: parts.get('fragment') ?? '' };
}

export async function spatialShader(material: Entry, files: Files, resource: Resource, warn: Warn, node?: Entry) {
  const source = sourceText(resource(material.props.shader), files, 'code')
    .replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, ' ');
  if (!/\bshader_type\s+spatial\s*;/.test(source)) throw new Error('only spatial shaders are supported');
  if (/[#\\]|\b(?:while|do|main|light|buffer|imageStore|atomic\w*|DEPTH_TEXTURE|NORMAL_MAP|INSTANCE_CUSTOM|hint_depth_texture|hint_normal_roughness_texture)\b/.test(source)) {
    throw new Error('unsupported built-in, loop, directive or lighting stage');
  }
  const modes = new Set<string>();
  const varyings: { flat: boolean; declaration: string }[] = [];
  const uniforms: Record<string, UniformInput> = {};
  const rename = new Map([
    ['TIME', 'time'], ['MODEL_MATRIX', 'modelMatrix'], ['WORLD_MATRIX', 'modelMatrix'],
    ['VIEW_MATRIX', 'viewMatrix'], ['MODELVIEW_MATRIX', 'modelViewMatrix'], ['PROJECTION_MATRIX', 'projectionMatrix'],
    ['MODELVIEW_NORMAL_MATRIX', 'normalMatrix'], ['INV_VIEW_MATRIX', 'inverse(viewMatrix)'],
    ['MAIN_CAM_INV_VIEW_MATRIX', 'inverse(viewMatrix)'], ['INV_PROJECTION_MATRIX', 'inverse(projectionMatrix)'],
    ['MODEL_NORMAL_MATRIX', 'transpose(inverse(mat3(modelMatrix)))'],
    ['NODE_POSITION_WORLD', 'modelMatrix[3].xyz'], ['NODE_POSITION_VIEW', 'modelViewMatrix[3].xyz'],
    ['CAMERA_POSITION_WORLD', 'cameraPosition'], ['CAMERA_DIRECTION_WORLD', '(-inverse(viewMatrix)[2].xyz)'],
    ['VERTEX_ID', 'gl_VertexID'], ['INSTANCE_ID', 'gl_InstanceID'], ['POSITION', 'gl_Position'],
    ['POINT_SIZE', 'gl_PointSize'], ['POINT_COORD', 'gl_PointCoord'], ['DEPTH', 'gl_FragDepth'],
    ['FRAGCOORD', 'gl_FragCoord'], ['FRONT_FACING', 'gl_FrontFacing'],
    ['SCREEN_TEXTURE', 'softnSceneColor'], ['SCREEN_UV', '(gl_FragCoord.xy / softnViewport)'],
    ['VIEWPORT_SIZE','softnViewport'],
    ['PI', '3.141592654'], ['TAU', '6.283185307'], ['E', '2.718281828'],
  ]);
  const samplers: { key:string; linear:boolean }[] = [];
  const sceneColor = /\b(?:SCREEN_TEXTURE|SCREEN_UV|VIEWPORT_SIZE|hint_screen_texture)\b/.test(source);
  let header = 'uniform float time;\n';
  if (sceneColor) {
    header += 'uniform sampler2D softnSceneColor;\nuniform vec2 softnViewport;\n';
    warn('Screen reads sample the opaque scene in screen space. Texture hints use a shared linear, mipmapped capture.');
  }
  const body = boundedLoops(source).replace(/\bshader_type\s+spatial\s*;/g, '')
    .replace(/\bgroup_uniforms(?:\s+[\w.]+)?\s*;/g, '')
    .replace(/\brender_mode\s+([^;]+);/g, (_, list: string) => {
      for (const mode of list.split(',')) {
        const key = mode.trim();
        if (!['unshaded','blend_mix','depth_draw_never','depth_draw_opaque','cull_back','cull_disabled','wireframe',
          'world_vertex_coords','skip_vertex_transform','fog_disabled'].includes(key)) {
          throw new Error('unsupported render mode ' + key);
        }
        if (key === 'cull_disabled') warn('Two-sided rendering follows the Game Studio mesh settings.');
        modes.add(key);
      }
      return '';
    })
    .replace(/\bvarying\s+(?:(flat|smooth)\s+)?((?:[iu]?vec[234]|float|u?int)\s+\w+)\s*;/g,
      (_, mode: string, declaration: string) => {
        varyings.push({ flat: mode === 'flat' || /^[iu]/.test(declaration), declaration });
        return '';
      })
    .replace(/\b(instance\s+)?uniform\s+(?:(?:highp|lowp|mediump)\s+)?(\w+)\s+([a-zA-Z_]\w*)\s*([^;]*);/g,
      (_, instance: string, type: string, key: string, rest: string) => {
        if (!/^(?:float|bool|u?int|[biu]?vec[234]|mat[234]|sampler2D)$/.test(type) || key.length > 55 || rename.has(key)) {
          throw new Error('unsupported or duplicate uniform ' + key);
        }
        if (type === 'sampler2D') {
          if (/\bhint_screen_texture\b/.test(rest)) {
            rename.set(key,'softnSceneColor');
            return '';
          }
          const slot = shaderSamplers[samplers.length];
          if (!slot) throw new Error('up to four local image samplers per material are supported');
          samplers.push({ key,linear:/\bhint_normal\b/.test(rest) });
          rename.set(key, slot);
          header += 'uniform sampler2D ' + slot + ';\n';
          return '';
        }
        const param = instance ? node?.props['instance_shader_parameters/' + key] :
          material.props['shader_parameter/' + key] ?? material.props['shader_param/' + key];
        const raw = typeof param === 'string' && param !== 'null' ? param : rest.split('=')[1]?.trim() ?? '';
        const uniform = addUniform(uniforms, type, key, raw, /source_color|hint_color/.test(rest));
        header += uniform.header;
        rename.set(key, uniform.access);
        return '';
      });
  if (/\b(?:uniform|varying|render_mode|shader_type)\b/.test(body)) throw new Error('unsupported shader declaration');
  const { vertex, fragment, shared } = splitStages(body.replace(/\b[A-Za-z_]\w*\b/g, key => rename.get(key) ?? key));
  const declarations = (direction: string) => varyings.map(v =>
    (v.flat ? 'flat ' : '') + direction + ' ' + v.declaration + ';').join('\n');
  const world = modes.has('world_vertex_coords'), skip = modes.has('skip_vertex_transform');
  const position = world ? '(modelMatrix * vec4(position, 1.0)).xyz' : 'position';
  const normal = world ? 'transpose(inverse(mat3(modelMatrix))) * normal' : 'normal';
  const pointOut = skip ? 'VERTEX' : '(' + (world ? 'viewMatrix' : 'modelViewMatrix') + ' * vec4(VERTEX, 1.0)).xyz';
  const normalOut = skip ? 'NORMAL' : (world ? 'mat3(viewMatrix)' : 'normalMatrix') + ' * NORMAL';
  const writesClip = /\bgl_Position\s*=/.test(vertex);
  const transparent = /\bALPHA\b/.test(fragment);
  const unshaded = modes.has('unshaded');
  const fog = !modes.has('fog_disabled');
  const common = header + 'vec3 VERTEX, NORMAL;\nvec2 UV;\nvec4 COLOR;\n';
  const program: ShaderProgram = {
    glsl3: true, uniforms, transparent, wireframe: modes.has('wireframe'), sceneLights:true,
    ...(sceneColor && { sceneColor:true }),
    depthWrite: !modes.has('depth_draw_never') && !transparent,
    vertex: `${lampVertex}
${common}
out vec3 gdPoint, gdNormal;
out vec2 gdUV;
out vec4 gdColor;
${declarations('out')}
${shared}
void gdVertex() {
  ${vertex}
}
void main() {
  VERTEX = ${position};
  NORMAL = ${normal};
  UV = vec2(uv.x, 1.0 - uv.y);
  COLOR = vec4(1.0);
  gdVertex();
  gdPoint = ${pointOut};
  gdNormal = ${normalOut};
  vec3 transformedNormal = normalize(gdNormal);
  vec4 worldPosition = inverse(viewMatrix) * vec4(gdPoint,1.);
  ${lampShadows}
  gdUV = UV;
  gdColor = COLOR;
  ${writesClip ? '' : 'gl_Position = projectionMatrix * vec4(gdPoint, 1.0);'}
}`,
    fragment: `${common}
uniform mat4 modelMatrix, modelViewMatrix, projectionMatrix;
uniform mat3 normalMatrix;
in vec3 gdPoint, gdNormal;
in vec2 gdUV;
in vec4 gdColor;
out vec4 gdOutput;
vec3 VIEW, ALBEDO, EMISSION;
float ALPHA, METALLIC, ROUGHNESS, ALPHA_SCISSOR_THRESHOLD, SPECULAR;
${declarations('in')}
${lampFragment}
${shared}
void gdFragment() {
  ${fragment}
}
void main() {
  VERTEX = gdPoint;
  NORMAL = normalize(gdNormal);
  VIEW = isOrthographic ? vec3(0.,0.,1.) : normalize(-VERTEX);
  UV = gdUV;
  COLOR = gdColor;
  ALBEDO = vec3(1.0);
  EMISSION = vec3(0.0);
  ALPHA = 1.0;
  METALLIC = 0.0;
  ROUGHNESS = 1.0;
  ALPHA_SCISSOR_THRESHOLD = 0.0;
  SPECULAR = 0.5;
  gdFragment();
  if (ALPHA < ALPHA_SCISSOR_THRESHOLD) discard;
  vec3 result = ${unshaded ? 'ALBEDO' : 'studioLit(ALBEDO, normalize(NORMAL), VIEW, ROUGHNESS, METALLIC, gdPoint)'};
  vec4 surface = vec4(result + EMISSION, ALPHA);
  gdOutput = linearToOutputTexel(${fog ? 'studioFog(surface, -gdPoint.z)' : 'surface'});
}`,
  };
  for (const { key:sampler, linear } of samplers) {
    const path = resource(material.props['shader_parameter/' + sampler] ?? material.props['shader_param/' + sampler])?.path;
    const bytes = path && files.get(path);
    if (!bytes || !/\.(png|webp|jpe?g)$/i.test(path)) throw new Error('missing image for sampler ' + sampler);
    const texture = { ...await readTexture(new Blob([bytes.slice()]), false), linear };
    if (!program.texture) program.texture = texture;
    else (program.maps ??= []).push(texture);
  }
  if (samplers.length) {
    warn('Shader textures use projected or primitive UVs, repeat wrapping and a 512 pixel limit.');
  }
  if (!unshaded) warn('Spatial shaders use approximate Game Studio lighting. Custom lighting and specular settings need review.');
  return programShader(program);
}
