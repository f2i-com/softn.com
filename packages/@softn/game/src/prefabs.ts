import { createProject, validateProject, type GameNode, type GameProject, type Vec3 } from './project';

/** Prefab positions and world anchors are relative to the first node. */
export interface GamePrefab { id:string; name:string; nodes:GameNode[] }
export interface PrefabLink { template:string; instance:string; source:string }

const token=(s:string)=>typeof s==='string' && /^[\w-]{1,80}$/.test(s);
const translate=(a:Vec3,b:Vec3):Vec3=>[a[0]+b[0],a[1]+b[1],a[2]+b[2]];
const minus=(a:Vec3):Vec3=>[-a[0],-a[1],-a[2]];

export function validatePrefab(value:unknown):GamePrefab {
  const p=value as GamePrefab;
  if(!p || !token(p.id) || typeof p.name!=='string' || !p.name.trim() || p.name.length>80 ||
     !Array.isArray(p.nodes) || !p.nodes.length || p.nodes.some(n=>!n || n.prefab!==undefined))
    throw new Error('Choose a named prefab with at least one object and no nested links.');
  const {nodes}=validateProject({...createProject(),nodes:p.nodes});
  if(nodes[0].position.some(x=>x!==0)) throw new Error('The first prefab object must be at the origin.');
  return {id:p.id,name:p.name,nodes};
}

export function validateLibrary(project:GameProject) {
  const library=project.prefabs;
  if(library!==undefined && (!Array.isArray(library) || library.length>64)) throw new Error('Use up to 64 prefabs.');
  const templates=new Map<string,Set<string>>();
  let count=0;
  for (const p of library ?? []) {
    validatePrefab(p);
    if(templates.has(p.id)) throw new Error('Duplicate prefab identifier.');
    count+=p.nodes.length;
    if(count>512) throw new Error('Use up to 512 objects in the prefab library.');
    templates.set(p.id,new Set(p.nodes.map(n=>n.id)));
  }
  const instances=new Map<string,{template:string;seen:Set<string>}>();
  for (const node of project.nodes) {
    const link=node.prefab;
    if(link===undefined) continue;
    if(!link || !token(link.instance) || !templates.get(link.template)?.has(link.source))
      throw new Error('Unknown prefab object.');
    const group=instances.get(link.instance) ?? {template:link.template,seen:new Set<string>()};
    if(group.template!==link.template || group.seen.has(link.source)) throw new Error('Duplicate or inconsistent prefab member.');
    group.seen.add(link.source);
    instances.set(link.instance,group);
  }
  for(const group of instances.values()) if(group.seen.size!==templates.get(group.template)!.size)
    throw new Error('Unpack the prefab before deleting parts.');
}

function remap(node:GameNode, ids:Map<string,string>, offset:Vec3, link?:PrefabLink):GameNode {
  // Clone editable state too, so modifying a mesh or a pose on one instance
  // cannot affect another instance through a shared array.
  const copy:GameNode=JSON.parse(JSON.stringify(node));
  const map=(id:string)=>{
    const target=ids.get(id);
    if(!target) throw new Error('Include the linked object “'+id+'” with '+node.name+'.');
    return target;
  };
  copy.id=map(node.id);
  if(copy.attach)copy.attach=map(copy.attach);
  if((copy.navigation?.type==='agent' || copy.navigation?.type==='link') && copy.navigation.target)copy.navigation.target=map(copy.navigation.target);
  copy.position=translate(node.position,offset);
  if(link) copy.prefab=link;
  else delete copy.prefab;
  const joint=copy.body?.joint;
  if(joint?.target) joint.target=map(joint.target);
  else if(joint && (joint.targetAnchor || joint.type!=='slider'))
    joint.targetAnchor=translate(joint.targetAnchor ?? [0,0,0],offset);
  for(const wheel of copy.body?.vehicle?.wheels ?? []) if(wheel.visual) wheel.visual=map(wheel.visual);
  for(const pin of copy.softBody?.pins ?? []) if(pin.target) pin.target=map(pin.target);
  for(const collider of copy.particles?.collisions ?? []) if(collider.type==='object')collider.target=map(collider.target);
  for(const link of copy.ragdoll?.links ?? []) link.body=map(link.body);
  for(const rule of copy.animation?.constraints ?? []) {
    if(typeof rule.target==='string') rule.target=map(rule.target);
    if(typeof rule.pole==='string') rule.pole=map(rule.pole);
  }
  for(const mod of copy.modifiers?.items ?? []) {
    if('reference' in mod && mod.reference?.target) mod.reference.target=map(mod.reference.target);
    if(mod.kind==='array') {
      if(mod.startCap) mod.startCap=map(mod.startCap);
      if(mod.endCap) mod.endCap=map(mod.endCap);
    }
  }
  return copy;
}

/** Folders in the editor's scene list. The runtime ignores them. */
export const maxGroupName=80;
export function validateGroups(nodes:GameNode[]) {
  if(nodes.some(({group})=>group!==undefined && (typeof group!=='string' || !group.trim() || group.length>maxGroupName)))
    throw new Error('Name a group with 1 to '+maxGroupName+' characters.');
}

/** A node without its links to objects that `has` does not know. */
export function dropLinks(node:GameNode,has:(id:string)=>boolean):GameNode {
  const next={...node};
  const lost=(id?:unknown)=>typeof id==='string' && !has(id);
  const collisions=node.particles?.collisions;
  if(collisions?.some(c=>c.type==='object' && lost(c.target)))
    next.particles={...node.particles!,collisions:collisions.filter(c=>c.type!=='object' || !lost(c.target))};
  if(lost(node.attach))next.attach=undefined;
  if((node.navigation?.type==='agent' || node.navigation?.type==='link') && lost(node.navigation.target))
    next.navigation={...node.navigation,target:undefined};
  const pins=node.softBody?.pins;
  if(pins?.some(pin=>lost(pin.target)))
    next.softBody={...node.softBody!,pins:pins.map(pin=>lost(pin.target) ? {index:pin.index} : pin)};
  if(node.ragdoll?.links.some(link=>lost(link.body))) {
    const links=node.ragdoll.links.filter(link=>!lost(link.body));
    next.ragdoll=links.length ? {...node.ragdoll,links} : undefined;
  }
  const {vehicle,joint}=node.body ?? {};
  if(vehicle?.wheels.some(w=>lost(w.visual)))
    next.body={...next.body!,vehicle:{...vehicle,wheels:vehicle.wheels.map(w=>lost(w.visual) ? {...w,visual:undefined} : w)}};
  if(lost(joint?.target))next.body={...next.body!,joint:undefined};
  const rules=node.animation?.constraints;
  if(rules?.some(c=>lost(c.target) || lost(c.pole)))
    next.animation={...node.animation!,constraints:rules.filter(c=>!lost(c.target)).map(c=>lost(c.pole) ? {...c,pole:undefined} : c)};
  const items=node.modifiers?.items;
  if(items?.some(mod=>'reference' in mod && lost(mod.reference?.target) || mod.kind==='array' && (lost(mod.startCap) || lost(mod.endCap))))
    next.modifiers={...node.modifiers!,items:items.map(mod=>{
      const copy={...mod};
      // The matrix of the last known place stays, so the shape does not jump.
      if('reference' in copy && lost(copy.reference?.target))copy.reference={...copy.reference!,target:undefined};
      if(copy.kind==='array') {
        if(lost(copy.startCap))copy.startCap=undefined;
        if(lost(copy.endCap))copy.endCap=undefined;
      }
      return copy;
    })};
  return next;
}

/** Copies of these objects with IDs and names that are free in the project. Links
 * between them lead to the copies. A link to another object of the same project
 * stays, except for the parts one object alone can hold: joints, wheels and ragdolls. */
export function copyNodes(project:GameProject,nodes:GameNode[],offset:Vec3=[0,0,0],sameProject=true):GameNode[] {
  const taken=new Set(project.nodes.map(n=>n.id)), names=new Set(project.nodes.map(n=>n.name));
  const known=new Set(sameProject ? taken : []);
  for(const n of project.graph?.nodes ?? [])if('target' in n && typeof n.target==='string')taken.add(n.target);
  const copied=new Set(nodes.map(n=>n.id));
  const ids=new Map([...known].map(id=>[id,id]));
  for(const {id,kind} of nodes) {
    let i=1;
    while(taken.has(kind+i))i++;
    taken.add(kind+i);
    ids.set(id,kind+i);
  }
  let player=project.nodes.some(n=>n.role==='player');
  return nodes.map(node=>{
    const own=dropLinks(node,id=>copied.has(id));
    const copy=remap({...dropLinks(node,id=>copied.has(id) || known.has(id)),
      body:own.body,ragdoll:own.ragdoll},ids,offset);
    copy.name=freeName(copy.name,names);
    names.add(copy.name);
    if(copy.role==='player' && player)copy.role='scenery';
    player ||= copy.role==='player';
    return copy;
  });
}

/** "Maple", then "Maple 2". A copy of "Maple 2" counts on. */
export function freeName(name:string,names:ReadonlySet<string>) {
  if(!names.has(name))return name;
  const base=name.replace(/ \d+$/,'').slice(0,75) || name.slice(0,75);
  let i=2;
  while(names.has(base+' '+i))i++;
  return base+' '+i;
}

export function createPrefab(name:string,nodes:GameNode[],id='template'):GamePrefab {
  if(!nodes.length) throw new Error('Select objects for the prefab.');
  const ids=new Map(nodes.map(n=>[n.id,n.id]));
  const offset=minus(nodes[0].position);
  return validatePrefab({name,id,nodes:nodes.map(n=>remap(n,ids,offset))});
}

/** Returns independent copies unless the template belongs to the project's library. */
export function instantiatePrefab(project:GameProject,prefab:GamePrefab,position:Vec3=[0,0,0]):GameNode[] {
  const template=validatePrefab(prefab);
  const used=new Set(project.nodes.map(n=>n.id));
  for(const n of project.graph?.nodes ?? []) if('target' in n && typeof n.target==='string') used.add(n.target);
  const ids=new Map<string,string>();
  for(const node of template.nodes) {
    let i=1;
    const base=node.id.slice(0,70);
    while(used.has(base+'-'+i)) i++;
    const id=base+'-'+i;
    used.add(id);
    ids.set(node.id,id);
  }
  const instance=ids.get(template.nodes[0].id)!;
  const linked=project.prefabs?.some(p=>p.id===template.id);
  const copies=template.nodes.map(n=>{
    const node=remap(n,ids,position,linked ? {template:template.id,instance,source:n.id}:undefined);
    if(node.role==='player' && project.nodes.some(other=>other.role==='player')) node.role='scenery';
    return node;
  });
  validateProject({...project,nodes:[...project.nodes,...copies]});
  return copies;
}

export function unpackPrefab(nodes:GameNode[],instance:string) {
  return nodes.map(n=>n.prefab?.instance===instance ? {...n,prefab:undefined} : n);
}

/** Translate the complete instance, retaining overrides and local joint frames. */
export function movePrefab(project:GameProject,instance:string,position:Vec3):GameNode[] {
  const group=project.nodes.filter(n=>n.prefab?.instance===instance);
  const template=project.prefabs?.find(p=>p.id===group[0]?.prefab?.template);
  const origin=group.find(n=>n.prefab?.source===template?.nodes[0].id);
  if(!origin) throw new Error('Select a linked prefab instance.');
  const offset=translate(position,minus(origin.position));
  const ids=new Map(project.nodes.map(n=>[n.id,n.id]));
  const nodes=project.nodes.map(n=>n.prefab?.instance===instance ? remap(n,ids,offset,n.prefab) : n);
  return validateProject({...project,nodes}).nodes;
}

/** Apply local edits to the template and all copies, or restore just this copy.
 * IDs and each instance's placement are preserved for script and physics links. */
export function syncPrefab(project:GameProject,instance:string,action:'apply'|'revert'):GameProject {
  validateProject(project);
  const link=project.nodes.find(n=>n.prefab?.instance===instance)?.prefab;
  const template=project.prefabs?.find(p=>p.id===link?.template);
  if(!template) throw new Error('Select a linked prefab instance.');
  const groups=new Map<string,Map<string,GameNode>>();
  for(const n of project.nodes) if(n.prefab?.template===template.id) {
    const group=groups.get(n.prefab.instance) ?? new Map<string,GameNode>();
    group.set(n.prefab.source,n);
    groups.set(n.prefab.instance,group);
  }
  const origin=template.nodes[0].id;
  const source=groups.get(instance)!;
  const localIds=new Map(Array.from(source,([id,n])=>[n.id,id]));
  const offset=minus(source.get(origin)!.position);
  const next=action==='revert' ? template : {...template,nodes:template.nodes.map(n=>remap(source.get(n.id)!,localIds,offset))};
  const changed=new Map<string,GameNode>();
  for(const [key,group] of groups) {
    if(action==='revert' && key!==instance) continue;
    const ids=new Map(Array.from(group,([id,n])=>[id,n.id]));
    for(const n of next.nodes) {
      const old=group.get(n.id)!;
      const copy=remap(n,ids,group.get(origin)!.position,old.prefab);
      if(copy.role==='player' || old.role==='player') copy.role=old.role;
      changed.set(old.id,copy);
    }
  }
  return validateProject({...project,prefabs:project.prefabs!.map(p=>p===template ? next:p),
    nodes:project.nodes.map(n=>changed.get(n.id) ?? n)});
}
