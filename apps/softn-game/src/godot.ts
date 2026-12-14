import { MathUtils, Matrix4, Vector3 } from 'three';
import { createAnimation, createProject, inspectModel, makeNode, maxNodes, parseOBJ, validateProject, shaderTextureBytes,
  type BodySettings, type GameNode, type GameProject, type ModelAsset, type Vec3 } from '@softn/game';
import { embedGltf } from './importModel';
import { applyWorld, capsuleDimensions, color, primitive, transform } from './godot/geometry';
import { godotScenes as listScenes, numeric, readProject, tuple, type Entry, type Files, type Props, type Warn } from './godot/text';
import { normalizeGodotFiles } from './godot/binary';
import { spatialShader } from './godot/shader';
import { standardMaterials } from './godot/material';
import { scripts } from './godot/script';
import { importAnimations } from './godot/animation';
import { attachJoint } from './godot/joint';
import { readCamera, readEnvironment, readLight } from './godot/environment';
import { compound, type Collider } from './godot/compound';

export function godotScenes(files: Files) {
  return listScenes(normalizeGodotFiles(files));
}

interface Body {
  entry: Entry;
  visuals: GameNode[];
  shapes: Collider[];
  disabled?: boolean;
}
interface Placed {
  world: Matrix4;
  hidden: boolean;
  body?: Body;
}
type Resource = ReturnType<typeof readProject>['resource'];
const clamp = MathUtils.clamp;

function settings(body: Body, node: GameNode, resource: Resource, warn: Warn, collider?: Collider): BodySettings {
  const { props: p, type } = body.entry;
  const material = resource(p.physics_material_override)?.props ?? {};
  const sphere = collider ? /^SphereShape/.test(collider.shape.type) : node.kind === 'sphere';
  const rigid = /^RigidBody/.test(type);
  const kinematic = type === 'AnimatableBody3D' || (rigid && (p.mode === '3' ||
    (p.freeze === 'true' && p.freeze_mode === '1')));
  const dynamic = rigid && !kinematic && p.freeze !== 'true' && p.mode !== '1';
  const vector = (value: Props[string], limit: number) =>
    tuple(value, 3)?.map(n => clamp(n, -limit, limit)) as Vec3 | undefined;
  const b: BodySettings = {
    type: kinematic ? 'kinematic' : dynamic ? 'dynamic' : 'static', shape: sphere ? 'sphere' : 'box',
    friction: clamp(numeric(material.friction ?? p.friction, 1), 0, 1),
    restitution: clamp(numeric(material.bounce ?? p.bounce), 0, 1),
  };
  if (collider && /^Capsule/.test(collider.shape.type)) {
    b.shape = 'capsule';
    const { x, y, z } = new Vector3().setFromMatrixScale(collider.world);
    const across = collider.shape.old ? y : z;
    const radius = capsuleDimensions(collider.shape).radius * Math.min(x, across);
    b.capsuleRadius = clamp(radius, .005, 10000);
    if (Math.abs(x - across) > .001 || radius !== b.capsuleRadius) {
      warn('Capsule radii were adjusted to fit a circular cross section and Game Studio scale limits.');
    }
  }
  if (/^Area/.test(type)) b.sensor = true;
  if (dynamic) {
    b.mass = clamp(numeric(p.mass, 1), 0.01, 10000);
    b.lockRotation = p.lock_rotation === 'true';
    const axes = (kind: string): [boolean, boolean, boolean] => [
      p[kind+'_x'] === 'true', p[kind+'_y'] === 'true', p[kind+'_z'] === 'true',
    ];
    const linear = axes('axis_lock_linear'), angular = axes('axis_lock_angular');
    if (linear.some(Boolean)) b.lockLinearAxes = linear;
    if (angular.some(Boolean)) b.lockAngularAxes = angular;
    if (p.linear_velocity) b.velocity = vector(p.linear_velocity, 100);
    if (p.angular_velocity) b.angularVelocity = vector(p.angular_velocity, 50);
    if (numeric(p.linear_damp, -1) >= 0) b.linearDamping = clamp(numeric(p.linear_damp), 0, 100);
    if (numeric(p.angular_damp, -1) >= 0) b.angularDamping = clamp(numeric(p.angular_damp), 0, 100);
    if (p.gravity_scale !== undefined) {
      const scale = numeric(p.gravity_scale, 1);
      b.gravityScale = clamp(scale, -100, 100);
      if (b.gravityScale !== scale) warn('Individual gravity multipliers were clamped to the Game Studio range.');
    }
  }
  if (/^StaticBody/.test(type)) {
    if (p.constant_linear_velocity) b.surfaceVelocity = vector(p.constant_linear_velocity,100);
    if (p.constant_angular_velocity) b.surfaceAngularVelocity = vector(p.constant_angular_velocity,50);
  }
  if (p.collision_layer || p.collision_mask) {
    const layer = numeric(p.collision_layer, 1), mask = numeric(p.collision_mask, 1);
    const bit = layer & -layer;
    if (layer !== bit || bit < 1 || bit > 128 || mask > 255) warn('Collision layers were reduced to one layer per body and eight mask bits.');
    b.layer = bit > 0 && bit <= 128 ? 1 + Math.log2(bit) : 1;
    b.mask = mask & 255;
  }
  return b;
}

// Keep the simple visual-bounds setting for a matching single shape.
function matchingCollider(node: GameNode, { shape, world }: Collider, warn: Warn, capsule?: Collider) {
  if (!/^(Box|Sphere|Capsule)Shape/.test(shape.type)) return false;
  if (capsule) {
    if (!/^Capsule/.test(shape.type)) return false;
    const a = capsuleDimensions(shape), b = capsuleDimensions(capsule.shape);
    if (Math.abs(a.radius - b.radius) > .001 || Math.abs(a.length - b.length) > .001) return false;
  } else if (/^Capsule/.test(shape.type)) return false;
  const proxy = capsule ? makeNode('box', 'bounds') : primitive(shape, 'bounds', warn);
  applyWorld(proxy, world, warn, shape);
  const same = (a: Vec3, b: Vec3) => a.every((v, i) => Math.abs(v - b[i]) < 0.001);
  return (!!capsule || proxy.kind === node.kind) && same(node.scale, proxy.scale) &&
    same(node.position, proxy.position) && same(node.rotation, proxy.rotation);
}

/** Convert a selected local scene into one editable Game Studio project.
 * All dependencies come from the supplied map. No Godot scripts are run. */
export async function importGodot(files: Files, scenePath?: string): Promise<{ project: GameProject; warnings: string[] }> {
  const notices = new Set<string>();
  function warn(message: string) {
    if (notices.size < 24) notices.add(message.slice(0, 240));
  }
  files = normalizeGodotFiles(files, warn);
  const scene = scenePath ?? listScenes(files)[0];
  if (!scene || !files.has(scene) || !/\.[te]?scn$/i.test(scene)) {
    throw new Error('Choose a Godot .tscn or .scn scene and its dependencies. ' + [...notices].slice(0, 2).join(' '));
  }
  const document = readProject(files, scene, warn);
  const { entries, props, resource, resolve } = document;
  const paint = standardMaterials(files,resource,warn);
  const visuals = new Map<Entry, GameNode[]>();
  const capsules = new Map<GameNode, Collider>();
  if (Object.keys(props).some(key => key.startsWith('autoload/'))) warn('Godot autoloads were skipped.');
  const project = createProject((props['application/config/name'] || entries.get('')!.name).slice(0, 80));
  project.background = color(props['rendering/environment/defaults/default_clear_color']) ?? project.background;
  const placements = new Map<string, Placed>();
  const models = new Map<string, ModelAsset>();
  const bodies: Body[] = [];
  const joints = new Map<string, Entry>();
  const unsupported = new Set<string>();
  let modelBytes = 0;
  let corners = 0;

  async function geometry(entry: Entry, id: string) {
    const path = entry.path;
    if (!path) return primitive(entry, id, warn);
    const bytes = files.get(path)!;
    if (/\.obj$/i.test(path)) {
      if (bytes.length > 2 * 1024 * 1024) throw new Error('OBJ exceeds 2 MB.');
      const mesh = parseOBJ(new TextDecoder().decode(bytes), false);
      warn('OBJ geometry was imported without material libraries or UVs.');
      return makeNode('mesh', id, { mesh });
    }
    if (!/\.gl(tf|b)$/i.test(path)) throw new Error('Unsupported model ' + path);
    let model = models.get(path);
    if (!model) {
      // Keep relative references scoped to this glTF, even when multiple
      // selected models have sidecars with identical names.
      const sidecars = new class extends Map<string, Uint8Array> {
        get(uri: string) {
          const key = resolve(path!, uri);
          return key ? files.get(key) : undefined;
        }
      }();
      const source = embedGltf(path, bytes, sidecars);
      if (modelBytes + source.length > 24 * 1024 * 1024) throw new Error('Combined glTF files exceed 24 MB.');
      model = await inspectModel(source);
      models.set(path, model);
    }
    return makeNode('gltf', id, { model, animation: createAnimation(model) });
  }

  async function add(entry: Entry, mesh: Entry, placed: Placed) {
    if (project.nodes.length >= maxNodes) {
      warn('Only the first ' + maxNodes + ' editable objects were imported.');
      return;
    }
    const name = entry.name;
    try {
      const id = name.replace(/\W+/g, '_').slice(0, 68) + '_' + (project.nodes.length + 1);
      const node = await geometry(mesh, id);
      node.name = name.slice(0, 80);
      if (placed.hidden) node.hidden = true;
      applyWorld(node, placed.world, warn, mesh);
      if (/^Capsule/.test(mesh.type)) capsules.set(node, { shape: mesh, world: placed.world });
      const p = entry.props;
      const material = resource(p.material_override ?? p['surface_material_override/0'] ??
        p['material/0'] ?? p.material ?? mesh.props.material);
      node.color = '#ffffff';
      if (material) {
        try {
          if (node.model) warn('glTF instances retain their embedded materials.');
          else if (/ShaderMaterial/.test(material.type)) node.shader = await spatialShader(material,files,resource,warn,entry);
          else await paint(node,material,entry,mesh,24 * 1024 * 1024 - modelBytes);
        } catch (error) { warn(node.name + ' uses a plain material. Shader conversion failed. ' + String(error)); }
      }
      const cost = node.mesh?.faces.reduce((sum, face) => sum + face.length, 0) ?? 0;
      if (corners + cost > 100000) throw new Error('Mesh corner limit reached.');
      const bytes = (node.model?.source.length ?? 0) + shaderTextureBytes(node.shader?.program);
      if (modelBytes + bytes > 24 * 1024 * 1024) throw new Error('Combined models and textures exceed 24 MB.');
      corners += cost;
      modelBytes += bytes;
      project.nodes.push(node);
      const list = visuals.get(entry) ?? [];
      list.push(node);
      visuals.set(entry, list);
      placed.body?.visuals.push(node);
    } catch (error) {
      warn(name + ' was skipped. ' + (error instanceof Error ? error.message : String(error)));
    }
  }

  for (const [key, entry] of entries) {
    const { type, props: p } = entry;
    const parent = entry.parent === undefined ? undefined : placements.get(entry.parent);
    if (entry.parent !== undefined && !parent) warn('Some objects had missing parents and were placed at the scene root.');
    const world = transform(p);
    if (parent && p.top_level !== 'true') world.premultiply(parent.world);
    const hidden = !!parent?.hidden || p.visible === 'false';
    const placed: Placed = { world, hidden, body: parent?.body };
    placements.set(key, placed);

    if (/^(?:(?:Static|Animatable|Rigid|Character|Kinematic)Body|Area)(3D)?$/.test(type) ||
        (type.startsWith('CSG') && p.use_collision === 'true')) {
      placed.body = { entry, visuals: [], shapes: [] };
      bodies.push(placed.body);
      if (!type.startsWith('CSG')) continue;
    }
    if (/^(Pin|Hinge|Slider)Joint(3D)?$/.test(type)) {
      joints.set(key, entry);
    } else if (/^CollisionShape(3D)?$/.test(type)) {
      const shape = resource(p.shape);
      if (placed.body && p.disabled === 'true') placed.body.disabled = true;
      else if (placed.body && shape) placed.body.shapes.push({ shape, world });
    } else if (/^(MeshInstance(3D)?|Model)$/.test(type)) {
      const mesh = resource(type === 'Model' ? p.instance : p.mesh);
      if (mesh) await add(entry, mesh, placed);
      else warn('Skipped a mesh with a missing or unsupported resource.');
    } else if (/^CSG(Box|Sphere|Cylinder|Torus|Mesh)(3D)?$/.test(type)) {
      if (numeric(p.operation)) warn('CSG subtraction and intersection were skipped.');
      else await add(entry, resource(p.mesh) ?? entry, placed);
    } else if (/^Camera(3D)?$/.test(type)) {
      readCamera(project,p,world,warn,resource(p.attributes));
    } else if (type === 'WorldEnvironment') {
      const environment = resource(p.environment)?.props;
      if (environment) readEnvironment(project,environment,warn,{resource,files});
    } else if (/^(Directional|Omni|Spot)Light(3D)?$/.test(type)) {
      readLight(project,entry,world,hidden,warn);
    } else if (type === 'Label') {
      warn('One scripted Label can write plain text to the Game Studio message. Static text and UI layout are omitted.');
    } else if (!/^(Node3D|Spatial|Node|Timer|AnimationPlayer|AnimationTree|Position3D|Marker3D|CSGCombiner3D|CSGCombiner)$/.test(type)) unsupported.add(type);
  }

  let player = false;
  for (const body of bodies) {
    if (body.disabled && !body.shapes.length) continue;
    const proxies = !body.visuals.length && !!body.shapes.length;
    let parts: BodySettings['colliders'];
    if (proxies) {
      warn('Collider-only bodies were made visible for editing.');
      if (body.shapes.length > 1) warn('Multiple collider-only shapes were split into separate objects.');
      for (const { shape, world } of body.shapes) await add(body.entry, shape, { body, world, hidden: false });
    } else if (body.visuals.length) {
      if (body.visuals.length > 1) warn('Bodies with multiple visuals were split into separate objects using visual bounds.');
      else if (body.shapes.length !== 1 || !matchingCollider(body.visuals[0], body.shapes[0], warn, capsules.get(body.visuals[0]))) {
        parts = compound(body.visuals[0], body.shapes, warn);
        if (!parts) warn('Unsupported or missing collision shapes were approximated with visual bounds.');
      }
    }
    for (const node of body.visuals) {
      const shape = (proxies ? undefined : body.shapes[0]) ?? capsules.get(node);
      node.body = settings(body, node, resource, warn, shape);
      if (parts) node.body.colliders = parts;
      if (!player && /^(Character|Kinematic)Body/.test(body.entry.type)) {
        player = true;
        // The small default play radius belongs to the starter island.
        project.radius = 500;
        node.role = 'player';
        warn('The first character body uses Game Studio player controls.');
      } else if (/^KinematicBody/.test(body.entry.type)) node.body.type = 'kinematic';
      else if (node.body.type === 'static' && !node.body.sensor) node.role = 'solid';
    }
  }
  if (joints.size) {
    const endpoints = new Map<string, GameNode[]>();
    for (const [path, placed] of placements) {
      if (placed.body?.entry === entries.get(path) && placed.body) endpoints.set(path, placed.body.visuals);
    }
    for (const [path, entry] of joints) attachJoint(path, entry, placements.get(path)!.world, endpoints, warn);
  }
  if (bodies.length) {
    project.physics = { floor: null, gravity: clamp(numeric(props['physics/3d/default_gravity'], 9.8), 0, 100) };
  }
  if (unsupported.size) warn('Skipped unsupported node types including ' + [...unsupported].slice(0, 10).join(', ') + '.');
  if (!project.nodes.length) {
    throw new Error('No supported 3D objects in ' + scene + '. ' + [...notices].slice(0, 3).join(' '));
  }
  const { motion,layers,playerIds,trees,markers } = importAnimations(document, visuals, warn);
  if (motion) project.motion = motion;
  if (layers.length) project.motionLayers = layers;
  const code = scripts(files, document, visuals, warn, playerIds, trees,markers);
  if (code) project.code = code;
  return { project: validateProject(project), warnings: [...notices] };
}
