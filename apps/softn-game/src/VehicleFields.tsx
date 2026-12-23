import { Car, ChevronDown } from 'lucide-react';
import { Euler, Vector3 } from 'three';
import { colliderCenter, createVehicleSettings, makeNode, maxNodes, type BodySettings, type GameNode, type GameProject, type VehicleSettings,
  type VehicleWheel } from '@softn/game';
import { NumberField, Vector } from './Fields';

interface VehicleProps {
  body: BodySettings;
  node: GameNode;
  project: GameProject;
  change: (data: Partial<GameProject>) => void;
  update: (fields: Partial<BodySettings>, group?: string) => void;
}

export function VehicleFields({ body, project, node, update, change }: VehicleProps) {
  const vehicle = body.vehicle;
  const mass = body.mass ?? 1;
  const used = new Set(project.nodes.flatMap(n => n.body?.vehicle?.wheels.map(w => w.visual) ?? []));
  const options = project.nodes.filter(n => !n.body && !n.terrain && n.role === 'scenery');
  const missing = vehicle?.wheels.filter(w => !w.visual).length ?? 0;
  const full = missing > maxNodes - project.nodes.length;
  function createVisuals() {
    if (!vehicle || !missing || full) return;
    const [x,y,z] = node.rotation.map(n => n * Math.PI / 180);
    const origin = body.colliders ? new Vector3(...colliderCenter(body.colliders)) : new Vector3();
    const ids = new Set(project.nodes.map(n => n.id));
    const tires: GameNode[] = [];
    let serial = 1;
    const wheels = vehicle.wheels.map((w, i) => {
      if (w.visual) return w;
      while (ids.has('tire' + serial)) serial++;
      const visual = 'tire' + serial++;
      const p = new Vector3(...w.mount).add(origin);
      p.y -= w.travel;
      p.applyEuler(new Euler(x,y,z)).add(new Vector3(...node.position));
      tires.push(makeNode('cylinder',visual,{ name: node.name.slice(0,65) + ' · Tire ' + (i + 1),
        position: p.toArray(), rotation: [0,0,90], color:'#242936',
        scale: [2 * w.radius, w.radius, 2 * w.radius] }));
      return { ...w, visual };
    });
    const chassis = { ...node, body: { ...body, vehicle: { ...vehicle, wheels } } };
    change({ nodes: [...project.nodes.map(n => n.id === node.id ? chassis : n), ...tires] });
  }
  const edit = (fields: Partial<VehicleSettings>, group?: string) =>
    update({ vehicle: { ...vehicle!, ...fields } }, group);
  const fields: [Exclude<keyof VehicleSettings,'wheels'>,string,number,number,string][] = [
    ['engineForce','Engine',9 * mass,1e7,'N'], ['brakeForce','Brake',16 * mass,1e7,'N'],
    ['maxSpeed','Top speed',20,150,'m/s'], ['grip','Grip',1.3,10,'×'],
    ['steeringAngle','Steering',30,85,'°'], ['steeringRate','Turn rate',110,1000,'°/s'],
    ['stiffness','Spring',mass * 48 / ((vehicle?.wheels.length ?? 4) * (vehicle?.wheels[0].travel ?? .36)),1e7,'N/m'],
    ['damping','Damper',1.7 * Math.sqrt((vehicle?.stiffness ?? 33 * mass) * mass / (vehicle?.wheels.length ?? 4)),1e7,'N·s/m'],
  ];
  return <details>
    <summary><Car/>Vehicle{vehicle && ' · ' + vehicle.wheels.length + ' wheels'}<ChevronDown/></summary>
    <div className="fields" style={{ paddingInline: 0 }}>
      <p>Local −Z is forward. Each wheel casts a ray down from its mount and applies spring and tire forces at contact.</p>
      {!vehicle ? <button onClick={() => update({ vehicle: createVehicleSettings(node.scale, mass) })}>
        Add four wheels
      </button> : <>
        <p>Drive with physics.setVehicleInput(&apos;{node.id}&apos;, throttle, steering, brake). Use −1 to 1 for throttle and steering, 0 to 1 for brake. For keys and a gamepad alike, pass game.input.drive, game.input.moveX and game.input.brake.</p>
        {missing > 0 && <button disabled={full || vehicle.wheels.some(w => !w.visual && w.radius > 50)}
          onClick={createVisuals}>Create wheel visuals ({missing})</button>}
        {full && <p>Free up space in the scene or link existing scenery below.</p>}
        {vehicle.wheels.some(w => !w.visual && w.radius > 50) && <p>Use an existing mesh for tires over 50 m in radius.</p>}
        {fields.map(([field, label, fallback, max, unit]) => <div className="field" key={field}>
          <span>{label}</span>
          <NumberField label={label} min={field === 'maxSpeed' ? .1 : 0} max={max} step={.1}
            value={vehicle[field] ?? fallback} onChange={value => edit({ [field]: value }, field)}/>{unit}
        </div>)}
        <p>Mount offsets are in chassis axes, measured from the center of mass. For a cylinder visual, rotate Z by 90°.</p>
        {vehicle.wheels.map((wheel, i) => {
          const name = 'Wheel ' + (i + 1);
          const patch = (fields: Partial<VehicleWheel>, group?: string) => edit({
            wheels: vehicle.wheels.map((w, j) => i === j ? { ...w, ...fields } : w),
          }, group && name + group);
          return <details key={i}>
            <summary>{name}{wheel.steer && ' · steer'}{wheel.drive !== false && ' · drive'}<ChevronDown/></summary>
            <div className="fields" style={{ paddingInline: 0 }}>
              <label className="field"><span>Visual</span>
                <select aria-label={name + ' visual'} value={wheel.visual ?? ''}
                  onChange={e => patch({ visual: e.target.value || undefined })}>
                  <option value="">None</option>
                  {options.filter(n => !used.has(n.id) || n.id === wheel.visual)
                    .map(n => <option key={n.id} value={n.id}>{n.name}</option>)}
                </select>
              </label>
              <Vector title={name + ' mount'} min={-1000} max={1000} value={wheel.mount}
                onChange={mount => patch({ mount }, 'mount')}/>
              <div className="field"><span>Radius</span>
                <NumberField label={name + ' radius'} min={.01} max={100} step={.01}
                  value={wheel.radius} onChange={radius => patch({ radius }, 'radius')}/>m
              </div>
              <div className="field"><span>Travel</span>
                <NumberField label={name + ' travel'} min={.01} max={100} step={.01}
                  value={wheel.travel} onChange={travel => patch({ travel }, 'travel')}/>m
              </div>
              <label className="field"><input type="checkbox" checked={!!wheel.steer}
                onChange={e => patch({ steer: e.target.checked })}/>Steering</label>
              <div className="field"><span>Grip</span>
                <NumberField label={name + ' grip'} min={0} max={10} step={.05}
                  value={wheel.grip ?? 1} onChange={grip => patch({ grip }, 'grip')}/>×
              </div>
              <label className="field"><input type="checkbox" checked={wheel.drive !== false}
                onChange={e => patch({ drive: e.target.checked })}/>Powered</label>
              <button disabled={vehicle.wheels.length === 1}
                onClick={() => edit({ wheels: vehicle.wheels.filter((_, j) => j !== i) })}>Remove wheel</button>
            </div>
          </details>;
        })}
        <button disabled={vehicle.wheels.length >= 8} onClick={() =>
          edit({ wheels: [...vehicle.wheels, { ...vehicle.wheels.at(-1)!, visual: undefined }] })}>Add wheel</button>
        <button onClick={() => update({ vehicle: undefined })}>Remove vehicle</button>
      </>}
    </div>
  </details>;
}
