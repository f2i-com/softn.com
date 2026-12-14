import { Color, MathUtils, SRGBColorSpace } from 'three';
import { arrangeMaterial, materialNode, materialShader, shaderSamplers, type GameNode, type MaterialLink,
  type MaterialNode, type MaterialType, type ShaderTexture, type Vec3 } from '@softn/game';
import { readTexture } from '../importShader';
import { color } from './geometry';
import { numeric, tuple, type Entry, type Files, type Props, type Warn, type readProject } from './text';

type Resource = ReturnType<typeof readProject>['resource'];
type Sample = { path: string; image: ShaderTexture; channel: number };
const { clamp } = MathUtils;
const unit = (n: number) => clamp(n, 0, 1);
const bounded = (n: number) => clamp(n, -10000, 10000);
const white: Vec3 = [1,1,1];
const supported = new Set(['albedo_texture', 'normal_texture', 'emission_texture', 'ao_texture',
  'orm_texture', 'roughness_texture', 'metallic_texture']);

function linearColor(value: Props[string], fallback: Vec3): Vec3 {
  const rgb = tuple(value,4) ?? tuple(value,3);
  return rgb ? new Color().setRGB(unit(rgb[0]), unit(rgb[1]), unit(rgb[2]), SRGBColorSpace).toArray() as Vec3 : fallback;
}

// StandardMaterial3D can supply separate scalar images. When they would
// overflow the four guest samplers, combine them into Godot's ORM layout.
function pack(sources: (Sample | undefined)[]): ShaderTexture {
  const width = Math.max(...sources.map(s => s?.image.width ?? 1));
  const height = Math.max(...sources.map(s => s?.image.height ?? 1));
  const pixels = new Uint8Array(width * height * 4).fill(255);
  sources.forEach((sample, target) => {
    if (!sample) return;
    const { image, channel } = sample;
    const bytes = atob(image.rgba);
    for (let y=0; y<height; y++) {
      const row = Math.floor((y+.5) * image.height / height) * image.width;
      for (let x=0; x<width; x++) {
        const i = 4 * (row + Math.floor((x+.5) * image.width / width));
        pixels[4 * (x + y * width) + target] = channel === 4
          ? Math.round((bytes.charCodeAt(i) + bytes.charCodeAt(i+1) + bytes.charCodeAt(i+2)) / 3)
          : bytes.charCodeAt(i+channel);
      }
    }
  });
  let data = '';
  for (let i = 0; i < pixels.length; i += 8192) data += String.fromCharCode(...pixels.subarray(i,i+8192));
  return { width, height, rgba: btoa(data), linear: true };
}

export function standardMaterials(files: Files, resource: Resource, warn: Warn) {
  // Decode each local image once. Keep the cache within the import budget,
  // independent of how often the same material appears in a packed scene.
  const images = new Map<string, ShaderTexture>();
  let cached = 0;
  async function load(ref: Props[string], field: string, linear: boolean, channel = 0): Promise<Sample | undefined> {
    if (!ref || ref === 'null') return;
    const path = resource(ref)?.path;
    const bytes = path && files.get(path);
    if (!path || !bytes || !/\.(?:png|jpe?g|webp)$/i.test(path)) {
      warn('Missing or unsupported ' + field + ' texture. Include its local PNG, JPEG or WebP source.');
      return;
    }
    try {
      let image = images.get(path);
      if (!image) {
        if (bytes.length > 16 * 1024 * 1024) throw new Error('Image exceeds 16 MB.');
        image = await readTexture(new Blob([bytes.slice()]));
        if (cached + image.rgba.length <= 24 * 1024 * 1024) {
          images.set(path,image);
          cached += image.rgba.length;
        }
      }
      return { path, image: { ...image, linear }, channel: Number.isInteger(channel) ? clamp(channel,0,4) : 0 };
    } catch (error) {
      warn('Could not load ' + field + ' texture ' + path + '. ' + String(error));
    }
  }

  return async (node: GameNode, material: Entry, instance: Entry, mesh: Entry, budget: number) => {
    const p = material.props;
    const orm = material.type === 'ORMMaterial3D' || !!p.orm_texture;
    node.color = color(p.albedo_color) ?? '#ffffff';
    node.roughness = unit(numeric(p.roughness,1));
    node.metalness = unit(numeric(p.metallic,orm ? 1 : 0));
    const unlit = p.shading_mode === '0' || p.flags_unshaded === 'true';
    const glow = p.emission_enabled === 'true';
    const cutout = p.transparency === '2' || p.params_use_alpha_scissor === 'true';
    const alpha = cutout || numeric(p.transparency) !== 0 || p.flags_transparent === 'true';
    const fade = 1 - unit(numeric(instance.props.transparency));
    const opacity = fade * (alpha ? unit(tuple(p.albedo_color,4)?.[3] ?? 1) : 1);
    const extras = Object.keys(p).filter(k => k.endsWith('_texture') && !supported.has(k) && p[k] !== 'null');
    if (extras.length) warn('Unsupported material maps skipped: ' + extras.join(', '));
    if (numeric(p.blend_mode ?? p.params_blend_mode) || ['3','4'].includes(String(p.transparency))) {
      warn('Special blend, hash and depth prepass modes use standard alpha blending.');
    }
    if (p.uv1_triplanar === 'true' || p.ao_on_uv2 === 'true' || p.emission_on_uv2 === 'true') {
      warn('Triplanar and UV2 materials use the first projected UV set.');
    }
    const albedo = await load(p.albedo_texture, 'albedo', false);
    const normal = !unlit && p.normal_enabled === 'true' ? await load(p.normal_texture, 'normal', true) : undefined;
    const emission = glow ? await load(p.emission_texture, 'emission', false) : undefined;
    const scalar = (name: string, channel: number) => load(orm ? p.orm_texture : p[name + '_texture'], name, true,
      orm ? channel : numeric(p[name + '_texture_channel']));
    const fields = [
      !unlit && (orm || p.ao_enabled === 'true') ? await scalar('ao',0) : undefined,
      !unlit ? await scalar('roughness',1) : undefined,
      !unlit ? await scalar('metallic',2) : undefined,
    ];
    if (!unlit && !glow && !alpha && fade === 1 && !albedo && !normal && !fields.some(Boolean)) return;

    const count = (sources: (Sample | undefined)[]) => new Set(sources.flatMap(s => s ? [s.path] : [])).size;
    if (count([albedo,emission]) + count([normal,...fields]) > shaderSamplers.length) {
      const image = pack(fields);
      fields.forEach((s, channel) => { if (s) fields[channel] = { path: '', image, channel }; });
      warn('Separate scalar maps were packed into one linear texture. Red stores occlusion, green roughness and blue metallic.');
    }
    const nodes: MaterialNode[] = [];
    const add = (type: MaterialType, id: string, values: MaterialNode['values'] = {}, operation?: string) => {
      const node = materialNode(type,id);
      Object.assign(node.values,values);
      if (operation) node.operation = operation;
      nodes.push(node);
      return node;
    };
    const link = (n: MaterialNode, port: string): MaterialLink => ({ node: n.id, port });
    const textures: ShaderTexture[] = [];
    const inputs = new Map<string,MaterialNode>();
    const channels = new Map<string,MaterialNode>();
    let uv: MaterialLink | undefined;
    function image(input: Sample | undefined, name: string) {
      if (!input) return;
      const key = (input.image.linear ? 'data:' : 'color:') + input.path;
      if (inputs.has(key)) return inputs.get(key);
      const { width, height, rgba } = input.image;
      if (rgba.length > budget) {
        warn('A texture was omitted to stay within the 24 MB model and image budget.');
        return;
      }
      budget -= rgba.length;
      if (!uv) {
        const scale = tuple(p.uv1_scale,3)?.map(bounded) ?? white;
        const offset = tuple(p.uv1_offset,3)?.map(bounded) ?? [0,0,0];
        // Studio's UVs and embedded images are bottom-up. The XZ plane
        // projection alone increases V towards the front of the scene.
        const plane = mesh.type === 'PlaneMesh' && numeric(mesh.props.orientation,1) === 1;
        const map = add('Mapping','uv1', { Scale: [scale[0], plane ? -scale[1] : scale[1],1],
          Location: [offset[0],1 - (plane ? 0 : scale[1]) - offset[1],0] });
        map.links.Vector = link(add('Coordinates','coordinates'),'UV');
        uv = link(map,'Vector');
      }
      const texture = add('Image',name);
      texture.image = textures.length;
      let coord = uv;
      const step = (suffix: string, operation: string, b: Vec3) => {
        const v = add('Vector math',name + suffix,{ B: b },operation);
        v.links.A = coord;
        coord = link(v,'Vector');
      };
      if (p.texture_repeat === 'false') {
        step('Min','Maximum',[.5/width,.5/height,0]);
        step('Max','Minimum',[1-.5/width,1-.5/height,1]);
      }
      if (p.texture_filter !== undefined && [0,2,4].includes(numeric(p.texture_filter))) {
        step('Snap','Snap',[1/width,1/height,1]);
        step('Center','Add',[.5/width,.5/height,0]);
      }
      texture.links.Vector = coord;
      textures.push(input.image);
      inputs.set(key,texture);
      return texture;
    }
    function component(input: Sample | undefined, name: string) {
      const tex = image(input,name);
      if (!tex || !input) return;
      if (input.channel === 3) return link(tex,'Alpha');
      if (input.channel === 4) {
        const mean = add('Vector math',name + 'Mean',{ B: [1/3,1/3,1/3] },'Dot product');
        mean.links.A = link(tex,'Color');
        return link(mean,'Value');
      }
      let split = channels.get(tex.id);
      if (!split) {
        split = add('Separate',tex.id + 'Channels');
        split.links.Vector = link(tex,'Color');
        channels.set(tex.id,split);
      }
      return link(split,['X','Y','Z'][input.channel]);
    }
    function math(id: string, source: MaterialLink, multiplier: number, op = 'Multiply') {
      const factor = add('Math',id,{ B: multiplier },op);
      factor.links.A = source;
      return link(factor,'Value');
    }
    function tint(id: string, base: Vec3, source?: MaterialNode, operation = 'Multiply') {
      if (!source) return link(add('Color',id,{ Color: base }),'Color');
      const mix = add('Mix',id,{ A: base, Factor: 1 },operation);
      mix.links.B = link(source,'Color');
      return link(mix,'Color');
    }

    const surface = add('Surface','surface');
    const pigment = image(albedo,'albedo');
    const relief = image(normal,'normal');
    const light = image(emission,'emission');
    let base = tint('tint',linearColor(p.albedo_color,white),pigment);
    const ao = component(fields[0],'occlusion');
    if (ao) {
      const darken = add('Mix','ambientOcclusion',{ Factor: .5 + .5 * unit(numeric(p.ao_light_affect)) },'Multiply');
      darken.links = { A: base, B: ao };
      base = link(darken,'Color');
      warn('Ambient occlusion is approximated by darkening the surface color.');
    }
    const roughness = component(fields[1],'roughness');
    const metallic = component(fields[2],'metallic');
    const emissionColor = glow && tint('glow',linearColor(p.emission,[0,0,0]),light,
      p.emission_operator === '1' ? 'Multiply' : 'Add');
    const strength = Math.max(0,bounded(numeric(p.emission_energy_multiplier ?? p.emission_energy,1)));
    let alphaLink = alpha && pigment ? math('opacity',link(pigment,'Alpha'),opacity) : undefined;
    if (cutout) {
      const threshold = unit(numeric(p.alpha_scissor_threshold ?? p.params_alpha_scissor_threshold,.5));
      alphaLink = math('cutout',alphaLink ?? link(add('Value','opacity',{ Value: opacity }),'Value'),threshold,'Greater than');
      warn('Alpha scissor uses a hard alpha mask with transparent depth ordering.');
    }

    if (unlit) {
      const source = add('Emission','unshaded');
      source.links.Color = base;
      let output = link(source,'Shader');
      if (alphaLink || opacity < 1) {
        const mix = add('Mix shader','fade',{ Factor: opacity });
        mix.links.A = link(add('Transparent','transparent'),'Shader');
        mix.links.B = output;
        if (alphaLink) mix.links.Factor = alphaLink;
        output = link(mix,'Shader');
      }
      surface.links.Shader = output;
    } else {
      const lit = add('Principled','material',{ Roughness: node.roughness, Metallic: node.metalness,
        Alpha: opacity, Strength: strength });
      lit.links['Base color'] = base;
      if (alphaLink) lit.links.Alpha = alphaLink;
      if (emissionColor) lit.links.Emission = emissionColor;
      if (roughness) lit.links.Roughness = math('roughnessFactor',roughness,node.roughness);
      if (metallic) lit.links.Metallic = math('metallicFactor',metallic,node.metalness);
      if (relief) {
        const scale = bounded(numeric(p.normal_scale,1));
        const normalMap = add('Normal map','normalMap',{ Strength: Math.abs(scale) });
        normalMap.links.Color = link(relief,'Color');
        if (scale < 0) {
          const invert = add('Vector math','invertNormal',{ B: [-1,-1,1], C: [1,1,0] },'Multiply add');
          invert.links.A = link(relief,'Color');
          normalMap.links.Color = link(invert,'Vector');
        }
        lit.links.Normal = link(normalMap,'Normal');
      }
      surface.links.Shader = link(lit,'Shader');
    }
    if (textures.length) warn('Godot image maps use editable primitive or projected UVs and up to four 512 px textures per material.');
    node.shader = materialShader(arrangeMaterial({ nodes }),node.mesh?.vertices,textures[0],0,textures.slice(1));
  };
}
