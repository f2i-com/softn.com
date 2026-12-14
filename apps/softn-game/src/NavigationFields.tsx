import * as THREE from 'three';
import { NavigationWorld, navCenter, navigationDefaults,
  type GameProject, type GameNode, type NavigationRole, type NavigationSettings } from '@softn/game';
import { NumberField, Vector } from './Fields';

const previews=new WeakMap<GameProject,NavigationWorld|string>();
function preview(project:GameProject){
  let value=previews.get(project);
  if(!value){
    try {value=new NavigationWorld(project);}
    catch(e){value=String(e);}
    previews.set(project,value);
  }
  return value;
}

export function navigationOverlay(project:GameProject) {
  const world=preview(project),group=new THREE.Group();
  if(typeof world==='string' || !world.mesh)return group;
  const mesh=world.mesh,positions:number[]=[],indices:number[]=[];
  const r=mesh.cell*.46;
  for(let i=0;i<mesh.heights.length;i++)if(world.walkable(i)){
    const [x,y,z]=navCenter(mesh,i),j=positions.length/3;
    positions.push(x-r,y+.035,z-r,x-r,y+.035,z+r,x+r,y+.035,z+r,x+r,y+.035,z-r);
    indices.push(j,j+1,j+2,j,j+2,j+3);
  }
  const geo=new THREE.BufferGeometry();
  geo.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  geo.setIndex(indices);
  const tiles=new THREE.Mesh(geo,new THREE.MeshBasicMaterial({color:0x00eeb6,transparent:true,opacity:.42,
    side:THREE.DoubleSide,depthWrite:false}));
  group.add(tiles);
  const paths:number[]=[],links:number[]=[];
  for(const node of project.nodes){
    if(node.navigation?.type==='link' && !node.hidden){
      const {target}=node.navigation;
      const end=project.nodes.find(n=>n.id===target);
      if(end)links.push(...node.position,...end.position);
    }
    const path=world.state(node.id)?.remaining;
    if(!path?.length)continue;
    let [x,y,z]=node.position;
    for(const point of path){
      paths.push(x,y+.1,z,...[point[0],point[1]+.1,point[2]]);
      [x,y,z]=point;
    }
  }
  if(links.length){
    const g=new THREE.BufferGeometry();
    g.setAttribute('position',new THREE.Float32BufferAttribute(links,3));
    const lines=new THREE.LineSegments(g,new THREE.LineBasicMaterial({color:0x54aeff,transparent:true,depthTest:false,depthWrite:false}));
    lines.renderOrder=9;group.add(lines);
  }
  if(paths.length){
    const g=new THREE.BufferGeometry();
    g.setAttribute('position',new THREE.Float32BufferAttribute(paths,3));
    const routes=new THREE.LineSegments(g,new THREE.LineBasicMaterial({color:0xffcb47,transparent:true,depthTest:false,depthWrite:false}));
    routes.renderOrder=10;group.add(routes);
  }
  return group;
}

export function NavigationFields({project,node,patch,change}:{
  project:GameProject;node?:GameNode;
  patch:(fields:Partial<GameNode>,group?:string)=>boolean;
  change:(fields:Partial<GameProject>,group?:string)=>boolean;
}) {
  const role=node?.navigation;
  const settings={...navigationDefaults,...project.navigation};
  const set=(fields:NavigationSettings)=>change({navigation:{...project.navigation,...fields,mesh:undefined}},'nav-'+Object.keys(fields)[0]);
  const edit=(navigation?:NavigationRole,field?:string)=>patch({navigation},field);
  const surface=node && ['box','mesh','terrain'].includes(node.kind);
  const agent=node && node.role==='scenery' && (!node.body || node.body.type==='kinematic') && !node.softBody;
  const enabled=project.nodes.some(n=>n.navigation);
  const world=enabled ? preview(project) : undefined;
  const overlay=<label className="field"><input type="checkbox" checked={!!settings.show}
    onChange={e=>set({show:e.target.checked})}/>Show navigation mesh</label>;
  if(node)return <>
    <label className="field"><span>Navigation role</span>
      <select value={role?.type ?? ''} onChange={e=>{
        const type=e.target.value;
        edit(type==='agent' ? {type,speed:3,offset:node.kind==='box' || node.kind==='sphere' ? node.scale[1]/2 : 0} :
          type==='obstacle' || type==='surface' || type==='link' ? {type} : undefined);
      }}>
        <option value="">None</option>
        {surface && <option value="surface">Walkable surface</option>}
        <option value="obstacle">Obstacle</option>
        <option value="link">Level link</option>
        <option value="agent" disabled={!agent}>Agent</option>
      </select>
    </label>
    {role?.type==='link' && <>
      <label className="field"><span>Link destination</span><select value={role.target ?? ''}
        onChange={e=>edit({...role,target:e.target.value || undefined})}>
        <option value="">Choose endpoint</option>
        {project.nodes.filter(n=>node.id!==n.id).map(n=><option key={n.id} value={n.id}>{n.name}</option>)}
      </select></label>
      <label className="field"><input type="checkbox" checked={role.bidirectional!==false}
        onChange={e=>edit({...role,bidirectional:e.target.checked})}/>Allow return trips</label>
      <p>Place both objects on walkable tiles. Agents travel straight between their baked tile centres.</p>
    </>}
    {role?.type==='agent' && <>
      <label className="field"><span>Follow target</span><select value={role.target ?? ''}
        onChange={e=>edit({...role,target:e.target.value || undefined})}>
        <option value="">Script controlled</option>
        {project.nodes.filter(n=>node!==n).map(n=><option key={n.id} value={n.id}>{n.name}</option>)}
      </select></label>
      <div className="field"><span>Agent speed</span><NumberField label="Agent speed" min={0} max={100}
        value={role.speed ?? 3} onChange={speed=>edit({...role,speed},'agent-speed')}/></div>
      <div className="field"><span>Pivot lift</span><NumberField label="Pivot lift" min={-100} max={100}
        value={role.offset ?? 0} onChange={offset=>edit({...role,offset},'agent-lift')}/></div>
      <label className="field"><input type="checkbox" checked={role.facePath!==false}
        onChange={e=>edit({...role,facePath:e.target.checked})}/>Face path</label>
      {!agent && <p>Choose scenery with no body or a kinematic body for automatic movement.</p>}
      {role.target && world instanceof NavigationWorld && <p>
        {world.state(node.id)?.status==='moving' ? 'Route ready' : 'Route blocked. Check both endpoints and agent clearance.'}
      </p>}
    </>}
    {role?.type==='obstacle' && <>
      <label className="field"><input type="checkbox" checked={!!role.size} onChange={e=>edit({...role,size:e.target.checked ? [...node.scale] : undefined})}/>Custom blocker size</label>
      {role.size && <Vector title="Size" min={.01} value={role.size} onChange={size=>edit({...role,size},'block-size')}/>}
      <p>Agents avoid a box at this object’s position and yaw. Size defaults to the object scale.</p>
    </>}
    {role && overlay}
    {role?.type==='surface' && <p>Adjust cell size, slope and clearance under Scene settings → Navigation.</p>}
  </>;
  const fields=[
    ['cellSize','Cell size',.05,100,.05],['radius','Agent radius',0,10,.05],['height','Agent height',.01,100,.1],
    ['stepHeight','Step height',0,50,.05],['maxSlope','Max slope °',0,89,1],
  ] as const;
  return <>
    {overlay}
    {fields.map(([key,label,min,max,step])=><div className="field" key={key}><span>{label}</span>
      <NumberField label={label} value={settings[key]} min={min} max={max} step={step} onChange={v=>set({[key]:v})}/>
    </div>)}
    {typeof world==='string' ? <p role="alert">{world}</p> : world?.mesh ?
      <p>{world.mesh.heights.filter((_,i)=>world.walkable(i)).length} walkable polygons · {Number(world.mesh.cell.toFixed(3))} units per cell.
        {world.mesh.levels ? ' Up to '+world.mesh.levels+' floors per column. ' : ' '}
        Green shows walkable tiles, blue shows links and gold shows assigned routes. Changes bake automatically.</p>
      : <p>Choose a box, terrain or mesh and set its Navigation role to Walkable surface. Add an Agent and set a Follow target.</p>}
  </>;
}
