import { ChevronDown, Layers, Link2, Orbit } from 'lucide-react';
import type { BodySettings, GameNode, GameProject, JointSettings, PhysicsSettings, Vec3 } from '@softn/game';
import { NumberField, Slider, Vector } from './Fields';
import { ColliderFields, initialCollider } from './ColliderFields';
import { VehicleFields } from './VehicleFields';
import { RagdollFields } from './RagdollFields';
import { NewSoftBody, SoftBodyFields } from './SoftBodyFields';

interface PhysicsProps {
  node?: GameNode;
  project: GameProject;
  patch: (fields: Partial<GameNode>, group?: string) => void;
  change: (data: Partial<GameProject>, group?: string) => void;
}

function WorldFields({ project, change }: PhysicsProps) {
  const settings = project.physics;
  const update = (fields: PhysicsSettings, group?: string) =>
    change({ physics: { ...settings, ...fields } }, group);
  return <div className="fields">
    <label className="field"><span>Asynchronous physics setup</span><input type="checkbox" checked={project.asyncPhysics!==false}
      onChange={e=>change({asyncPhysics:e.target.checked})}/></label>
    <p>Prepare large scenes and soft bodies in short tasks before play and on restart.</p>
    <label className="field"><span>Broad phase</span><select value={settings?.broadPhase ?? 'auto'}
      onChange={e=>update({broadPhase:e.target.value as PhysicsSettings['broadPhase']})}>
      <option value="auto">Automatic</option><option value="tree">Spatial tree</option>
      <option value="sweep">Sweep and prune</option>
    </select></label>
    <p>Automatic uses a spatial tree for larger worlds to skip distant bodies during collision checks.</p>
    <label className="field"><span>Physics tick rate</span>
      <select value={settings?.tickRate ?? 120}
        onChange={e => update({tickRate:e.target.value==='60'?60:120})}>
        <option value="120">120 Hz</option>
        <option value="60">60 Hz</option>
      </select>
    </label>
    <p>60 Hz halves the step count. Use 120 Hz for fast impacts, stiff springs or joints that drift.</p>
    <Slider label="Gravity" min={0} max={100} step={0.1} value={settings?.gravity ?? 12}
      change={gravity => update({ gravity }, 'gravity')}/>
    <Slider label="Box iterations" min={3} max={24} step={1} value={settings?.solverIterations ?? 12}
      change={n => update({ solverIterations: Math.round(n) }, 'iterations')}/>
    <Slider label="Joint iterations" min={3} max={24} step={1} value={settings?.jointIterations ?? 3}
      change={n => update({ jointIterations: Math.round(n) }, 'jointIterations')}/>
    <p>Raise box iterations for stacks or joint iterations for chains and ragdolls. Each pass takes more time.</p>
    <label className="field"><span>Ground</span>
      <select value={settings?.floor === null ? 'none' : 'plane'}
        onChange={e => update({ floor: e.target.value === 'plane' ? 0 : null })}>
        <option value="plane">Flat plane</option>
        <option value="none">Open space</option>
      </select>
    </label>
    {settings?.floor !== null && <div className="field"><span>Floor Y</span>
      <NumberField label="Floor height" value={settings?.floor ?? 0}
        onChange={floor => update({ floor }, 'floor')}/>
    </div>}
    <p>{settings?.floor === null ? 'Whatever has nothing below it falls.' : 'The plane goes on between your objects, so nothing falls past it. The view tints it blue.'}</p>
    <p>Add a body or terrain to start simulating. Terrain replaces the ground under its surface.</p>
    <NewSoftBody project={project} change={change}/>
    {settings && <button onClick={() => change({ physics: undefined })}>Reset world physics</button>}
  </div>;
}

type BodyType = BodySettings['type'];
/** The body of an object after another choice in the Body list. What only a dynamic body has goes with it. */
export function bodyOfType(body: BodySettings | undefined, type?: BodyType): BodySettings | undefined {
  const dynamic = type === 'dynamic';
  return type && { ...body, type, vehicle: dynamic ? body?.vehicle : undefined, fluid: dynamic ? undefined : body?.fluid, joint: dynamic ? body?.joint : undefined };
}
/** A wheel moves with its chassis and has no body of its own. */
export const chassisOf = (node: GameNode, { nodes }: GameProject) => nodes.find(n => n.body?.vehicle?.wheels.some(w => w.visual === node.id));

type UpdateBody = (fields: Partial<BodySettings>, group?: string) => void;

function Filters({ body, update }: { body: BodySettings; update: UpdateBody }) {
  const layers = [1, 2, 3, 4, 5, 6, 7, 8];
  const mask = body.mask ?? 255;
  return <details>
    <summary><Layers/>Collision layers<ChevronDown/></summary>
    <div className="fields" style={{ paddingInline: 0 }}>
      <label className="field"><span>Layer</span>
        <select value={body.layer ?? 1} onChange={e => update({ layer: Number(e.target.value) })}>
          {layers.map(i => <option key={i} value={i}>Layer {i}</option>)}
        </select>
      </label>
      <div role="group" aria-label="Detected layers" style={{ display: 'grid', gridTemplateColumns: 'repeat(8, 1fr)', gap: 3 }}>
        {layers.map(i => {
          const bit = 1 << (i - 1), enabled = !!(mask & bit);
          return <button key={i} aria-label={'Detect layer ' + i} aria-pressed={enabled}
            className={enabled ? 'selected' : ''} style={{ padding: 0, height: 27 }}
            onClick={() => update({ mask: mask ^ bit })}>{i}</button>;
        })}
      </div>
      <p>Enable the layers this body detects. Both bodies must include each other’s layer. Ground is separate.</p>
    </div>
  </details>;
}

function DriveFields({ joint, edit }: {
  joint: JointSettings;
  edit: (fields: Partial<JointSettings>, group?: string) => void;
}) {
  const rail = joint.type === 'slider', range = rail ? 10000 : 180;
  const cone = joint.type === 'cone';
  const unit = rail ? 'travel' : cone ? 'twist' : 'angle';
  return <>
    <Vector title={rail ? 'Slider axis (local)' : cone ? 'Cone axis (local)' : 'Hinge axis (local)'} value={joint.axis ?? [0, 1, 0]}
      onChange={axis => edit({ axis }, 'driveAxis')}/>
    <p>{rail ? 'Travel starts at the target anchor and follows the rail in world units.' :
      'Use a nonzero direction. Limits are measured from the starting pose.'}</p>
    {cone && <Slider label="Swing limit (°)" min={0} max={180} step={1} value={joint.swingLimit ?? 45}
      change={swingLimit => edit({ swingLimit }, 'swingLimit')}/>}
    <label className="field"><input type="checkbox" checked={!!joint.limits}
      onChange={e => edit({ limits: e.target.checked ? (rail ? [-2, 2] : [-90, 90]) : undefined })}/>
      {rail ? 'Travel limits' : cone ? 'Twist limits' : 'Angle limits'}</label>
    {joint.limits && <div className="field"><span>{rail ? 'Range' : 'Range (°)'}</span>
      <NumberField label={'Minimum ' + unit} min={-range} max={joint.limits[1]} step={rail ? .1 : 1} value={joint.limits[0]}
        onChange={min => edit({ limits: [min, joint.limits![1]] }, 'driveMin')}/>to
      <NumberField label={'Maximum ' + unit} min={joint.limits[0]} max={range} step={rail ? .1 : 1} value={joint.limits[1]}
        onChange={max => edit({ limits: [joint.limits![0], max] }, 'driveMax')}/>
    </div>}
    {!cone && <label className="field"><input type="checkbox" checked={joint.motorSpeed !== undefined}
      onChange={e => edit({ motorSpeed: e.target.checked ? 2 : undefined })}/>Motor</label>}
    {!cone && joint.motorSpeed !== undefined && <>
      <div className="field"><span>Speed</span>
        <NumberField label="Motor speed" min={-50} max={50} value={joint.motorSpeed}
          onChange={motorSpeed => edit({ motorSpeed }, 'driveSpeed')}/>{rail ? 'units/s' : 'rad/s'}
      </div>
      {rail ? <div className="field"><span>Force</span>
        <NumberField label="Maximum force" min={0} step={1} value={joint.maxForce ?? 100}
          onChange={maxForce => edit({ maxForce }, 'sliderForce')}/>N
      </div> : <div className="field"><span>Torque</span>
        <NumberField label="Maximum torque" min={0} step={1} value={joint.maxTorque ?? 20}
          onChange={maxTorque => edit({ maxTorque }, 'hingeTorque')}/>N·m
      </div>}
    </>}
  </>;
}

function JointFields({ node, project, update }: { node: GameNode; project: GameProject; update: UpdateBody }) {
  const joint = node.body?.joint;
  const targets = project.nodes.filter(n => n.id !== node.id && (n.body || n.role === 'player' || n.role === 'solid'));
  const edit = (fields: Partial<JointSettings>, group?: string) =>
    update({ type: 'dynamic', joint: { ...joint!, ...fields } }, group);
  const anchor = (type: JointSettings['type']): Vec3 => {
    const [x, y, z] = node.position;
    return [x, Math.min(10000, y + (['pivot','hinge','slider','cone'].includes(type) ? 0 : 2)), z];
  };
  return <>
    <label className="field"><span>Joint</span>
      <select value={joint?.type ?? ''} onChange={e => {
        const type = e.target.value as JointSettings['type'] | '';
        if (!type) update({ joint: undefined });
        else update({ type: 'dynamic', ...((type === 'hinge' || type === 'cone') && { lockRotation: false }),
          joint: joint ? { ...joint, type, limits: undefined, motorSpeed: undefined } : { type, targetAnchor: anchor(type) } });
      }}>
        <option value="">None</option>
        <option value="pivot">Pivot</option>
        {node.role !== 'player' && <option value="cone">Cone and twist</option>}
        {node.role !== 'player' && <option value="hinge">Hinge</option>}
        {node.role !== 'player' && <option value="slider">Slider</option>}
        <option value="distance">Distance</option>
        <option value="rope">Rope</option>
        <option value="spring">Spring</option>
      </select>
    </label>
    {joint && <>
      <label className="field"><span>Attach to</span>
        <select value={joint.target ?? ''} onChange={e => edit({
          target: e.target.value || undefined, targetAnchor: e.target.value ? [0, 0, 0] : anchor(joint.type),
        })}>
          <option value="">World</option>
          {targets.map(n => <option key={n.id} value={n.id}>{n.name}</option>)}
        </select>
      </label>
      {['slider','hinge','cone'].includes(joint.type) && <DriveFields joint={joint} edit={edit}/>}
      {(joint.type === 'spring' || joint.type === 'distance' || joint.type === 'rope') &&
      <div className="field"><span>{joint.type === 'rope' ? 'Max length' : 'Length'}</span>
        <select aria-label={joint.type === 'rope' ? 'Max length' : 'Length'} value={joint.length === undefined ? 'auto' : 'custom'}
          onChange={e => edit({ length: e.target.value === 'auto' ? undefined : 2 })}>
          <option value="auto">Initial distance</option>
          <option value="custom">Custom</option>
        </select>
        {joint.length !== undefined && <NumberField label="Joint length" value={joint.length} min={0}
          onChange={length => edit({ length }, 'length')}/>}
      </div>}
      {joint.type === 'spring' && <>
        <div className="field"><span>Stiffness</span>
          <NumberField label="Stiffness" min={0} step={1} value={joint.stiffness ?? 40}
            onChange={stiffness => edit({ stiffness }, 'stiffness')}/>N/m
        </div>
        <div className="field"><span>Damping</span>
          <NumberField label="Spring damping" min={0} max={1000} value={joint.damping ?? 5}
            onChange={damping => edit({ damping }, 'damping')}/>N·s/m
        </div>
      </>}
      <Vector title="Anchor offset" value={joint.anchor ?? [0, 0, 0]}
        onChange={v => edit({ anchor: v }, 'jointAnchor')}/>
      <Vector title={joint.target ? 'Target offset' : 'World anchor'} value={joint.targetAnchor ?? [0, 0, 0]}
        onChange={targetAnchor => edit({ targetAnchor }, 'jointTarget')}/>
      {joint.target && <label className="field">
        <input type="checkbox" checked={!!joint.collide} onChange={e => edit({ collide: e.target.checked })}/>
        Collide with target
      </label>}
      <p>Offsets rotate with the body and use world units from its center.</p>
      <label className="field"><input type="checkbox" checked={joint.breakForce !== undefined}
        onChange={e => edit({ breakForce: e.target.checked ? 100 : undefined })}/>Break under force</label>
      {joint.breakForce !== undefined && <div className="field"><span>Force</span>
        <NumberField label="Breaking force" min={.001} max={1e9} value={joint.breakForce}
          onChange={breakForce => edit({ breakForce }, 'breakForce')}/>N
      </div>}
      {['slider','hinge','cone'].includes(joint.type) && <>
        <label className="field"><input type="checkbox" checked={joint.breakTorque !== undefined}
          onChange={e => edit({ breakTorque: e.target.checked ? 20 : undefined })}/>Break under torque</label>
        {joint.breakTorque !== undefined && <div className="field"><span>Torque</span>
          <NumberField label="Breaking torque" min={.001} max={1e9} value={joint.breakTorque}
            onChange={breakTorque => edit({ breakTorque }, 'breakTorque')}/>N·m
        </div>}
      </>}
    </>}
  </>;
}

type Locks = NonNullable<BodySettings['lockLinearAxes']>;

function AxisLocks({ title, value = [false, false, false], change }: {
  title: string; value?: Locks; change: (locks: Locks) => void;
}) {
  return <div className="field">
    <span>{title}</span>
    {value.map((locked, i) => <label key={i} style={{ display: 'flex', gap: 4, alignItems: 'center', flex: 1 }}>
      <input type="checkbox" aria-label={title + ' ' + 'XYZ'[i]} checked={locked}
        onChange={e => { const next: Locks = [...value]; next[i] = e.target.checked; change(next); }}/>
      {'XYZ'[i]}
    </label>)}
  </div>;
}

function BodyFields({ node, patch, project, change }: PhysicsProps & { node: GameNode }) {
  const body = node.body;
  const player = node.role === 'player';
  const chassis = chassisOf(node, project);
  if (chassis) return <div className="fields"><p>Wheel visual for {chassis.name}. Unlink it under Vehicle on
    that chassis to give it a separate rigid body.</p></div>;
  const update = (fields: Partial<BodySettings>, group?: string) =>
    patch({ body: { ...body!, ...fields } }, group);
  return <div className="fields">
    <label className="field"><span>Body</span>
      <select value={body ? (player ? 'dynamic' : body.type) : 'auto'} onChange={e =>
        patch({ body: bodyOfType(body, e.target.value === 'auto' ? undefined : e.target.value as BodyType) })}>
        <option value="auto">{player || node.role === 'solid' ? 'Automatic' : 'None'}</option>
        {!player && <option value="static">Static</option>}
        {!player && <option value="kinematic">Kinematic</option>}
        <option value="dynamic">Dynamic</option>
      </select>
    </label>
    {body ? <>
      <label className="field"><span>Collider</span>
        <select disabled={!!body.fluid} value={body.colliders ? 'compound' : body.shape ?? (node.kind === 'sphere' ? 'sphere' : 'box')}
          onChange={e => update(e.target.value === 'compound' ? { colliders: [initialCollider(node)] } :
            { shape: e.target.value as BodySettings['shape'], colliders: undefined })}>
          <option value="box">Box</option>
          <option value="sphere">Sphere</option>
          <option value="capsule">Capsule</option>
          <option value="compound">Compound</option>
        </select>
      </label>
      {body.colliders && <ColliderFields key={node.id} parts={body.colliders}
        change={(colliders, group) => update({ colliders }, group)}/>}
      {!body.colliders && body.shape === 'capsule' && <>
        <div className="field"><span>Radius</span>
          <select aria-label="Radius mode" value={body.capsuleRadius === undefined ? 'auto' : 'custom'}
            onChange={e => update({ capsuleRadius: e.target.value === 'auto' ? undefined : Math.min(...node.scale) / 2 })}>
            <option value="auto">Automatic</option><option value="custom">Custom</option>
          </select>
          {body.capsuleRadius !== undefined && <NumberField label="Capsule radius" value={body.capsuleRadius}
            min={.005} step={.05} onChange={capsuleRadius => update({ capsuleRadius }, 'capsuleRadius')}/>}
        </div>
        <p>Capsules follow local Y. An automatic radius fits the shortest dimension.</p>
      </>}
      <label className="field"><span>Response</span>
        <select value={body.fluid ? 'fluid' : body.sensor ? 'sensor' : 'solid'} onChange={e => update({
          ...e.target.value === 'fluid' ? {shape:'box',fluid:{density:1,drag:3,angularDrag:3}} : {fluid:undefined},
          sensor: e.target.value !== 'solid', vehicle: e.target.value !== 'solid' ? undefined : body.vehicle })}>
          <option value="solid">Solid</option>
          <option value="sensor">Sensor</option>
          {!player && body.type!=='dynamic' && !body.colliders && <option value="fluid">Water volume</option>}
        </select>
      </label>
      {body.fluid ? <>
        <p>Buoyancy fills the box up to its top face. A body floats when its mass is less than the mass of water it displaces.</p>
        <div className="field"><span>Fluid density</span>
          <NumberField label="Fluid density" min={0} value={body.fluid.density ?? 1}
            onChange={density=>update({fluid:{...body.fluid,density}},'fluidDensity')}/>kg/unit³
        </div>
        <Slider label="Water drag" max={100} step={.1} value={body.fluid.drag ?? 3}
          change={drag=>update({fluid:{...body.fluid,drag}},'fluidDrag')}/>
        <Slider label="Spin resistance" max={100} step={.1} value={body.fluid.angularDrag ?? 3}
          change={angularDrag=>update({fluid:{...body.fluid,angularDrag}},'fluidAngularDrag')}/>
        <Vector title="Current (units/s)" min={-100} max={100} value={body.fluid.current ?? [0,0,0]}
          onChange={current=>update({fluid:{...body.fluid,current}},'fluidCurrent')}/>
      </> : body.sensor ? <p>Sends contact events without pushing other bodies. Connect On contact in Logic.</p> : <>
        <Slider label="Bounce" value={body.restitution ?? 0} change={restitution => update({ restitution }, 'bounce')}/>
        <Slider label="Friction" value={body.friction ?? 0.5} change={friction => update({ friction }, 'friction')}/>
      </>}
      {body.type === 'static' && !player && !body.sensor && <>
        <Vector title="Surface velocity (units/s)" min={-100} max={100} value={body.surfaceVelocity ?? [0,0,0]}
          onChange={surfaceVelocity => update({ surfaceVelocity }, 'surfaceVelocity')}/>
        <Vector title="Surface spin (rad/s)" min={-50} max={50} value={body.surfaceAngularVelocity ?? [0,0,0]}
          onChange={surfaceAngularVelocity => update({ surfaceAngularVelocity }, 'surfaceAngularVelocity')}/>
        <p>Run a conveyor or turntable in world axes. The collider stays fixed as it carries other bodies.</p>
      </>}
      {body.type === 'kinematic' && <>
        <p>Moves at the specified speed. Ignores gravity and pushes other bodies.</p>
        <Vector title="Velocity (units/s)" min={-100} max={100} value={body.velocity ?? [0, 0, 0]}
          onChange={velocity => update({ velocity }, 'velocity')}/>
        <Vector title="Spin (rad/s)" min={-50} max={50} value={body.angularVelocity ?? [0, 0, 0]}
          onChange={angularVelocity => update({ angularVelocity }, 'spin')}/>
      </>}
      {(body.type === 'dynamic' || player) && <>
        <div className="field"><span>Mass</span>
          <NumberField label="Mass" min={0.01} max={10000} value={body.mass ?? 1}
            onChange={mass => update({ mass }, 'mass')}/>kg
        </div>
        <div className="field"><span>Gravity</span>
          <NumberField label="Gravity scale" min={-100} max={100} value={body.gravityScale ?? 1}
            onChange={gravityScale => update({ gravityScale }, 'gravityScale')}/>× world
        </div>
        <Vector title="Velocity (units/s)" min={-100} max={100} value={body.velocity ?? [0, 0, 0]}
          onChange={velocity => update({ velocity }, 'velocity')}/>
        <div className="field"><span>Drag</span>
          <NumberField label="Linear damping" min={0} max={100} value={body.linearDamping ?? 0}
            onChange={linearDamping => update({ linearDamping }, 'linearDamping')}/>per second
        </div>
        {!player && <>
          {!body.sensor && !body.joint && !body.vehicle && <label className="field"><input type="checkbox" checked={body.canSleep !== false}
            onChange={e => update({ canSleep: e.target.checked })}/>Allow sleep</label>}
          <label className="field"><span>Rotation</span>
            <select value={body.lockRotation ? 'locked' : 'free'} disabled={body.joint?.type === 'hinge' || body.joint?.type === 'cone'}
              onChange={e => update({ lockRotation: e.target.value === 'locked' })}>
              <option value="free">Free</option>
              <option value="locked">Locked</option>
            </select>
          </label>
          {!body.lockRotation && <>
            <Vector title="Spin (rad/s)" min={-50} max={50} value={body.angularVelocity ?? [0, 0, 0]}
              onChange={angularVelocity => update({ angularVelocity }, 'spin')}/>
            <div className="field"><span>Spin drag</span>
              <NumberField label="Angular damping" min={0} max={100} value={body.angularDamping ?? 0.25}
                onChange={angularDamping => update({ angularDamping }, 'angularDamping')}/>per second
            </div>
          </>}
        </>}
        <AxisLocks title="Lock motion" value={body.lockLinearAxes} change={lockLinearAxes => update({ lockLinearAxes })}/>
        {!player && !body.lockRotation && <AxisLocks title="Lock spin" value={body.lockAngularAxes}
          change={lockAngularAxes => update({ lockAngularAxes })}/>}
        <details>
          <summary><Orbit/>Axis damping<ChevronDown/></summary>
          <div className="fields" style={{ paddingInline: 0 }}>
            <p>Locks and extra damping act along world axes. Enter zero to use only the overall drag.</p>
            <Vector title="Extra drag (per second)" min={0} max={100} value={body.linearDampingAxes ?? [0,0,0]}
              onChange={linearDampingAxes => update({ linearDampingAxes }, 'linearDampingAxes')}/>
            {!player && !body.lockRotation && <Vector title="Extra spin drag (per second)" min={0} max={100}
              value={body.angularDampingAxes ?? [0,0,0]}
              onChange={angularDampingAxes => update({ angularDampingAxes }, 'angularDampingAxes')}/>}
          </div>
        </details>
        {!player && !body.sensor && <VehicleFields node={node} project={project} body={body} update={update} change={change}/>}
        <details>
          <summary><Link2/>Joint{body.joint && ' · ' + body.joint.type}<ChevronDown/></summary>
          <div className="fields" style={{ paddingInline: 0 }}>
            <JointFields node={node} project={project} update={update}/>
          </div>
        </details>
      </>}
      {(body.type !== 'static' || player) && <label className="field"><input type="checkbox" checked={body.continuous !== false}
        onChange={e => update({ continuous: e.target.checked })}/>Continuous collision</label>}
      <Filters body={body} update={update}/>
    </> : <p>{player ? 'The player stays upright and can jump onto platforms.' :
      node.role === 'solid' ? 'Solids are static obstacles during physics simulation.' :
      'Use Static for a platform or Dynamic for an object affected by gravity and collisions.'}</p>}
  </div>;
}

export function PhysicsFields(props: PhysicsProps) {
  if (props.node?.terrain) return null;
  return <details>
    <summary><Orbit/>Physics<ChevronDown size={14}/></summary>
    {props.node ? <>
      {!!props.node.model?.joints?.length && <RagdollFields key={props.node.id} {...props} node={props.node}/>}
      {!props.node.softBody && <BodyFields {...props} node={props.node}/>}
      {props.node.mesh && props.node.role === 'scenery' && !props.node.body &&
        <SoftBodyFields key={props.node.id} {...props} node={props.node}/>}
    </> : <WorldFields {...props}/>}
  </details>;
}
