import { LandscapeFields } from './LandscapeFields';
import { WeatherFields } from './WeatherFields';
import { AnimationLODFields } from './AnimationLODFields';
import { LevelFields } from './LevelFields';
import { NumberField, Vector, Slider, ColorField } from './Fields';
import { AnimationFields, MaterialFields } from './EffectsFields';
import { FlatFields, FlatObjectFields, SpriteFields, TileFields } from './FlatFields';
import { LookFields } from './LookFields';
import type { TileBrush } from './tilePaint';
import { ConstraintFields } from './ConstraintFields';
import { PhysicsFields } from './PhysicsFields';
import { EnvironmentFields } from './EnvironmentFields';
import { LensFields } from './LensFields';
import { keepEdgesSmooth } from './edges';
import { NavigationFields } from './NavigationFields';
import { MotionFields } from './MotionFields';
import { ParticleFields } from './ParticleFields';
import { TerrainFields } from './TerrainFields';
import { LightFields, type LightingProps } from './LightingFields';
import { CameraFields } from './CameraFields';
import { ObjectSound, SoundFields } from './SoundFields';
import { DisplayFields } from './DisplayFields';
import { SettingFields } from './GameSettings';
import { ControlsFields } from './ControlsFields';
import { AppWindow, Keyboard, Camera, Lightbulb, Volume2 } from 'lucide-react';
import { RigEditor } from './RigEditor';
import { ModifierFields } from './ModifierFields';
import { useRef, useState, type ReactNode } from 'react';
import { ListTree } from 'lucide-react';
import { Menu } from './Menu';
import { Axis3d, ChevronDown, Copy, Download, Gamepad2, Globe2, LocateFixed, PaintBucket,
  Scan, Image as ImageIcon, LayoutGrid, Link, SlidersHorizontal, Sparkles, Sun, Trash2, Waypoints, X, Film, Bone } from 'lucide-react';
import { attachedTo, exportOBJ, extrudeFace, insetFace, moveFace, moveVertex, modifierPatch, primitiveMesh, primitives, roles,
  type GameNode, type GameProject, type PolygonMesh, type Primitive, type Role, type TerrainBrush, type Vec3 } from '@softn/game';
import { NodeIcon } from './NodeIcon';
import { download } from './projectState';

interface InspectorProps extends LightingProps {
  project: GameProject;
  selected?: GameNode;
  change: (patch: Partial<GameProject>, group?: string) => boolean;
  moveTarget: (id: string) => void;
  patch: (fields: Partial<GameNode>, group?: string) => boolean;
  duplicate: () => void;
  remove: () => void;
  focus: () => void;
  face: number | null;
  setFace: (index: number | null) => void;
  fail: (text: string) => void;
  brush: TerrainBrush | null;
  bone: number;
  selectBone: (bone: number) => void;
  setBrush: (brush: TerrainBrush | null) => void;
  tileBrush: TileBrush | null;
  setTileBrush: (brush: TileBrush | null) => void;
  /** Open the sprite editor on a sheet. */
  openSheet: (name: string) => void;
  /** Shown in place of the fields of one object. */
  several?: ReactNode;
  /** Look through the game camera in the viewport. */
  showCamera?: () => void;
  editSettings?: () => void;
}

function Section({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return <details open>
    <summary>{icon}{title}<ChevronDown size={14}/></summary>
    <div className="fields">{children}</div>
  </details>;
}

function NameField({ value, change, maxLength = 80 }: { value: string; change: (name: string) => void; maxLength?: number }) {
  const [empty, setEmpty] = useState(false);
  return <input type="text" aria-label="Name" maxLength={maxLength} value={empty ? '' : value}
    onChange={e => { setEmpty(!e.target.value); if (e.target.value && e.target.value !== value) change(e.target.value); }}
    onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }} onBlur={() => setEmpty(false)} />;
}

/** Let one object go along with another, like a hat with its head. */
function AttachField({ node, nodes, patch }: { node: GameNode; nodes: GameNode[]; patch: InspectorProps['patch'] }) {
  if (node.body || node.softBody || node.terrain || node.role === 'player' || node.role === 'pickup') return null;
  const below = attachedTo(nodes, node.id);
  return <label className="field"><span><Link size={12}/> Attached to</span>
    <select aria-label="Attached to" value={node.attach ?? ''} onChange={e => patch({ attach: e.target.value || undefined })}>
      <option value="">Nothing</option>
      {nodes.filter(n => n !== node && !below.has(n.id)).map(n => <option key={n.id} value={n.id}>{n.name}</option>)}
    </select></label>;
}

function InteractionFields({ node, project, patch }: Pick<InspectorProps, 'project'|'patch'> & {node: GameNode}) {
  const action = node.interaction;
  const objectives = new Set(project.nodes.flatMap(n => n.interaction && n !== node ? [n.interaction.objective] : []));
  if (action?.requires) objectives.add(action.requires);
  function field(key: 'message'|'objective', title: string) {
    if (!action) return;
    return <label className="field words"><span>{title}</span>
      <input type="text" key={action[key]} maxLength={80} defaultValue={action[key]}
        onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }}
        onBlur={e => {
          const value = e.target.value.trim();
          if (value !== action[key] && !patch({ interaction: { ...action, [key]: value } })) e.target.value = action[key];
        }}/>
    </label>;
  }
  return <>
    <label className="field"><span>Interaction</span><input type="checkbox" checked={!!action}
      onChange={e => patch({ interaction: e.target.checked ?
        { radius: 1.5, objective: ('meet_' + node.id).slice(0,80), message: 'Hello!' } : undefined })}/></label>
    {action && <>
      {field('objective','Objective ID')}
      {field('message','Message')}
      <label className="field"><span>Requires</span>
        <select value={action.requires ?? ''} onChange={e=>patch({interaction:{...action,requires:e.target.value || undefined}})}>
          <option value="">None</option>
          {[...objectives].sort().map(id=><option key={id}>{id}</option>)}
        </select>
      </label>
      <Slider label="Interaction radius" value={action.radius} min={0.01} max={50}
        change={radius=>patch({interaction:{...action,radius}},'interaction-radius')}/>
      <label className="field"><span>Can be used again</span><input type="checkbox" checked={!!action.again}
        onChange={e=>patch({interaction:{...action,again:e.target.checked || undefined}})}/></label>
      <p>Press E{project.controls?.gamepad !== false && ', or X / Square on a gamepad,'} in range to use it{action.again ? ', as often as you like' : ' once'}. Agents
        use the same interaction with target <code>{node.id}</code>.</p>
    </>}
  </>;
}

function MeshFields({ node, nodes, face, setFace, patch, fail }: {
  nodes: GameNode[];
  node: GameNode; face: number; setFace: InspectorProps['setFace'];
  patch: InspectorProps['patch']; fail: InspectorProps['fail'];
}) {
  const mesh = node.modifiers?.control ?? node.mesh!;
  const indices = mesh.faces[face];
  const [amount, setAmount] = useState(0.25);
  const [corner, setCorner] = useState(-1);
  const index = indices[corner];
  const value = index === undefined
    ? indices.reduce<Vec3>((v, i) => v.map((n, j) => n + mesh.vertices[i][j] / indices.length) as Vec3, [0, 0, 0])
    : mesh.vertices[index];
  function edit(action: () => PolygonMesh, group?: string) {
    try {
      const control = action();
      patch(node.modifiers ? modifierPatch(control, node.modifiers.items, nodes) : { mesh: control }, group);
    } catch (e) { fail(String(e)); }
  }
  return <div className="fields mesh-tools">
    <div className="field"><strong><Waypoints/>Edit mesh</strong>
      <button onClick={() => setFace(null)}>Done<X size={14}/></button>
    </div>
    <p>Click a face in the viewport. Edits use local coordinates.</p>
    {node.modifiers && <p>Editing the original mesh. Choose Done to see the modifier stack applied.</p>}
    <div className="field"><span>Face</span>
      <NumberField label="Face" min={1} max={mesh.faces.length} step={1} value={face + 1}
        onChange={i => setFace(Math.round(i) - 1)} /> of {mesh.faces.length}
    </div>
    <div className="field"><span>Amount</span>
      <NumberField label="Amount" min={-100} max={100} step={0.05} value={amount} onChange={setAmount}/>
    </div>
    <div className="actions">
      <button onClick={() => edit(() => extrudeFace(mesh, face, amount))}>Extrude</button>
      <button title="Use an amount between 0 and 1" onClick={() => edit(() => insetFace(mesh, face, amount))}>Inset</button>
    </div>
    <select aria-label="Edit target" value={corner} onChange={e => setCorner(Number(e.target.value))}>
      <option value={-1}>Whole face</option>
      {indices.map((i, j) => <option key={i} value={j}>Vertex {i + 1}</option>)}
    </select>
    <Vector title={index === undefined ? 'Face center' : 'Vertex position'} value={value} onChange={v => {
      const offset = v.map((n, i) => n - value[i]) as Vec3;
      edit(() => index === undefined ? moveFace(mesh, face, offset) : moveVertex(mesh, index, offset), 'vertex');
    }}/>
  </div>;
}

export function Inspector(props: InspectorProps) {
  const panel = useRef<HTMLElement>(null);
  const [sections, setSections] = useState<string[]>([]);
  function headings() {
    return panel.current!.querySelectorAll<HTMLElement>('.scroll > details > summary');
  }
  const { project, selected: node, change, patch, face, setFace } = props;
  const [rigging, setRigging] = useState(false);
  const canEdit = node && (node.mesh || primitives.includes(node.kind as Primitive));
  const speed = <Slider label="Speed" value={project.speed} max={30} step={0.1} change={speed => change({ speed }, 'speed')}/>;
  const polygon = () => node!.mesh ?? primitiveMesh(node!.kind as Primitive);
  return <aside className="inspector panel" ref={panel}>
    <div className="bar">
      <h2><SlidersHorizontal />Inspector</h2>
      <div className="tools">
        <Menu title="Jump to section" className="section-links" label={<ListTree/>}
          onOpen={() => setSections(Array.from(headings(), summary => summary.textContent ?? ''))}>
          {sections.map((name, i) => <button key={i} onClick={() => {
            const section = headings()[i];
            if (section?.textContent !== name) return;
            (section.parentElement as HTMLDetailsElement).open = true;
            section.focus({ preventScroll: true });
            section.scrollIntoView({ block: 'start' });
          }}>{name}</button>)}
        </Menu>
        {node && <>
        <button className="icon" title="Focus selection (F)" onClick={props.focus}><LocateFixed /></button>
        <button className="icon" title="Duplicate (Ctrl+D)" onClick={props.duplicate}><Copy /></button>
        <button className="icon" title="Delete (Del)" onClick={props.remove}><Trash2 /></button>
        </>}
      </div>
    </div>
    {props.several ?? (node ? <div key={node.id} className="scroll">
      <div className="object-name"><NodeIcon kind={node.kind}/><NameField value={node.name} change={name => patch({ name }, 'name')}/>
        <span className="object-role" data-role={node.role}>{node.role}</span>
      </div>
      {face !== null && node.mesh ? <MeshFields key={face} node={node} nodes={project.nodes} face={face} setFace={setFace} patch={patch} fail={props.fail} /> :
        <Section title="Transform" icon={<Axis3d/>}>
          <Vector title="Position" value={node.position} onChange={position => patch({ position }, 'position')}/>
          {node.tiles && project.flat ? <p>Tiles stand upright, one unit after the other. Change their size under Tiles.</p> : node.terrain ? <div className="field"><span>Rotation Y</span>
            <NumberField label="Rotation Y" min={-36000} max={36000} step={1} value={node.rotation[1]}
              onChange={y => patch({ rotation: [0,y,0] }, 'rotation')}/></div> :
            <Vector title="Rotation" value={node.rotation} min={-36000} max={36000} step={1} onChange={rotation => patch({ rotation }, 'rotation')}/>}
          {!(node.tiles && project.flat) && <Vector title="Scale" value={node.scale} min={0.01} max={100} onChange={scale => patch({ scale }, 'scale')}/>}
          <AttachField node={node} nodes={project.nodes} patch={patch}/>
        </Section>}
      {node.sprite && <Section title="Sprite" icon={<ImageIcon/>}><SpriteFields node={node} project={project} patch={patch} openSheet={props.openSheet}/></Section>}
      {node.tiles && <Section title="Tiles" icon={<LayoutGrid/>}><TileFields node={node} project={project} patch={patch} brush={props.tileBrush}
        setBrush={props.setTileBrush} openSheet={props.openSheet} fail={props.fail}/></Section>}
      {canEdit && <div className="actions edit-buttons">
        {face === null && <button onClick={() => {
          if (!node.mesh) patch({ kind: 'mesh', mesh: polygon() });
          setFace(0);
        }}><Scan/>Edit mesh</button>}
        <button onClick={() => download(node.name + '.obj', exportOBJ(polygon()))}><Download/>OBJ</button>
      </div>}
      {node.terrain && <TerrainFields node={node} patch={patch} brush={props.brush} setBrush={props.setBrush}/>}
      {canEdit && face === null && <ModifierFields node={node} nodes={project.nodes} patch={patch} fail={props.fail}/>}
      {face === null && (canEdit || node.rig) && <div className="actions edit-buttons">
        <button disabled={!!node.softBody} onClick={() => setRigging(true)}><Bone/>{node.rig ? 'Edit rig' : 'Create rig'}</button>
        {node.rig && <button title="Export bound skin in rest pose" onClick={() => download(node.name + '.gltf', node.model!.source)}>
          <Download/>glTF</button>}
      </div>}
      {rigging && <RigEditor node={node} apply={next => {
        props.selectBone(0);
        return patch(next);
      }} cancel={() => setRigging(false)}/>}
      {!!node.model?.joints?.length && (node.animation?.clip ?? -1) === -1 &&
        <ConstraintFields key={node.id} node={node} project={project} change={change} moveTarget={props.moveTarget}
          bone={props.bone} selectBone={props.selectBone} patch={patch}/>}
      {node.model ? <Section title="Animation" icon={<Film/>}>
        <AnimationFields node={node} patch={patch} bone={props.bone} selectBone={props.selectBone}/>
      </Section> : !node.sprite && !node.tiles && <Section title="Material" icon={<PaintBucket/>}>
        <MaterialFields node={node} patch={patch}/>
      </Section>}
      {!node.terrain && <Section title="Gameplay" icon={<Gamepad2/>}>
        <label className="field"><span>Role</span>
          <select value={node.role} disabled={!!node.softBody || !!node.interaction} onChange={e => patch({ role: e.target.value as Role })}>
            {roles.map(r => <option key={r} value={r}>{r[0].toUpperCase() + r.slice(1)}</option>)}
          </select>
        </label>
        {project.streaming && node.role==='scenery' && <label className="field"><span>Always loaded</span>
          <input type="checkbox" checked={!!node.resident} onChange={e=>patch({resident:e.target.checked})}/></label>}
        {((project.autoLOD ?? !!project.streaming) && ['sphere','cone','cylinder','mesh'].includes(node.kind) ||
          (project.animationLOD ?? project.autoLOD ?? !!project.streaming) && !!node.model?.bones?.length) &&
          <label className="field"><span>Keep full detail</span><input type="checkbox" checked={!!node.fixedDetail}
            onChange={e=>patch({fixedDetail:e.target.checked})}/></label>}
        {project.flat && !node.tiles && <FlatObjectFields node={node} project={project} patch={patch}/>}
        {node.role === 'player' && speed}
        {node.role === 'scenery' && <InteractionFields node={node} project={project} patch={patch}/>}
        {!project.flat && <p>{{
          player: 'Move with WASD or the arrow keys. Press Space to jump.',
          pickup: 'Touch to collect. Collect every pickup to win.',
          solid: node.body ? 'Blocks the player.' : 'Blocks the player. Add a body to customize its collider.',
          scenery: node.softBody ? 'Remove the soft body under Physics before changing role or adding a rig.' : node.body ?
            'Its body under Physics decides what it collides with.' : 'Add a body under Physics to enable collisions.',
        }[node.role]}</p>}
      </Section>}
      {!project.flat && <Section title="Navigation" icon={<Waypoints/>}><NavigationFields project={project} node={node} change={change} patch={patch}/></Section>}
      <MotionFields project={project} selected={node} change={change}/>
      <ParticleFields node={node} nodes={project.nodes} patch={patch}/>
      <ObjectSound project={project} node={node} patch={patch} fail={props.fail}/>
      {!project.flat && <PhysicsFields project={project} node={node} change={change} patch={patch}/>}
    </div> : <div className="scroll">
      <div className="object-name"><Globe2 size={16}/><NameField value={project.name} maxLength={64} change={name => change({ name,
        // The archive can call itself something else. A new name is for both.
        ...(project.manifest?.name !== undefined && { manifest: { ...project.manifest, name: undefined } }) }, 'title')}/></div>
      {project.settings && <Section title="Game settings" icon={<SlidersHorizontal/>}><SettingFields project={project} change={change} edit={props.editSettings}/></Section>}
      {project.flat && <Section title="2D game" icon={<Gamepad2/>}><FlatFields project={project} change={change}/></Section>}
      <Section title="Look" icon={<Sparkles/>}><LookFields project={project} change={change}/></Section>
      <Section title="Environment" icon={<Sun/>}>
        <ColorField color={project.background} change={background => change({ background }, 'background')}/>
        <Slider label="Sunlight" value={project.sun} max={8} change={sun => change({ sun }, 'sun')}/>
        <Slider label="Fill" max={4} value={project.fill ?? 1} change={fill => change({fill},'fill')}/>
        <Slider label="Bloom" max={2} value={project.bloom ?? 0} change={bloom => change(keepEdgesSmooth(project,{bloom}),'bloom')}/>
        <EnvironmentFields project={project} change={change} fail={props.fail}/>
        <label className="field"><span>Distance fog</span><input type="checkbox" checked={!!project.fog}
          onChange={e => change({fog:e.target.checked ? {color:project.background,density:0.04} : undefined})}/></label>
        {project.fog && <>
          <ColorField label="Fog colour" color={project.fog.color} change={color => change({fog:{...project.fog!,color}},'fog-color')}/>
          <Slider label="Density" value={project.fog.density} step={0.001} change={density => change({fog:{...project.fog!,density}},'density')}/>
        </>}
        <label className="field"><span>Share primitive geometry</span><input type="checkbox" checked={!!project.sharePrimitives}
          onChange={e => change({ sharePrimitives:e.target.checked })}/></label>
        <p>Repeated shapes can share vertex data to save memory. Clone the geometry before editing its vertices in a script.</p>
      </Section>
      {!project.flat && <LandscapeFields project={project} change={change}/>}
      <WeatherFields project={project} change={change}/>
      <AnimationLODFields project={project} change={change}/>
      <LevelFields project={project} change={change} fail={props.fail}/>
      <Section title="Lights" icon={<Lightbulb/>}><LightFields {...props}/></Section>
      <Section title="Game camera" icon={<Camera/>}><CameraFields project={project} change={change} show={props.showCamera}/></Section>
      <Section title="Controls" icon={<Keyboard/>}><ControlsFields project={project} change={change}/></Section>
      <Section title="Display" icon={<AppWindow/>}><DisplayFields project={project} change={change}/></Section>
      <Section title="Sounds" icon={<Volume2/>}><SoundFields project={project} change={change} fail={props.fail}/></Section>
      <Section title="Lens and colour" icon={<Camera/>}><LensFields project={project} change={change}/></Section>
      {!project.flat && <Section title="Gameplay" icon={<Gamepad2/>}>
        {speed}
        <div className="field"><span>Play radius</span><NumberField label="Play radius" min={0.1} max={500} value={project.radius}
          onChange={radius => change({ radius }, 'radius')}/></div>
        <p>Assign one object the Player role, then add pickups and obstacles. The play radius limits movement around the origin.</p>
      </Section>}
      {!project.flat && <Section title="Navigation" icon={<Waypoints/>}><NavigationFields project={project} change={change} patch={patch}/></Section>}
      <MotionFields project={project} change={change}/>
      {!project.flat && <PhysicsFields project={project} change={change} patch={patch}/>}
    </div>)}
  </aside>;
}
