import { Euler, Quaternion, Vector3, type Object3D } from 'three';
import type { GameNode, Vec3 } from './project';

/** Objects that go along with another one, like the arms of a character, the
 * wheels of a car or a hat. They keep their place and turn relative to it. A
 * size stays an object's own, so a stretched body does not stretch its arms. */

export function validateAttachments(nodes:GameNode[]) {
  const parents=new Map(nodes.map(n=>[n.id,n.attach]));
  for(const node of nodes) {
    if(node.attach===undefined)continue;
    if(typeof node.attach!=='string' || !parents.has(node.attach))throw new Error('Attach '+node.name+' to an object of the scene.');
    if(node.body || node.softBody || node.terrain || node.role==='player' || node.role==='pickup')
      throw new Error(node.name+' cannot be attached while it is a player, a pickup, terrain or has a physics body.');
    let at:string|undefined=node.id;
    for(let i=0;at!==undefined;i++) {
      if(i>nodes.length)throw new Error('Objects cannot be attached in a circle. Check '+node.name+'.');
      at=parents.get(at);
    }
  }
}

/** Parents before what is attached to them. */
function ordered(nodes:GameNode[]) {
  const by=new Map(nodes.map(n=>[n.id,n])),depth=(n?:GameNode):number=>n?.attach===undefined ? 0 : 1+depth(by.get(n.attach));
  return nodes.filter(n=>n.attach!==undefined).map(n=>[depth(n),n] as const).sort((a,b)=>a[0]-b[0]).map(([,n])=>n);
}
/** Everything attached to an object, however far down. */
export function attachedTo(nodes:GameNode[],id:string) {
  const found=new Set([id]);
  for(const node of ordered(nodes))if(found.has(node.attach!))found.add(node.id);
  found.delete(id);
  return found;
}

const radians=Math.PI/180;
const turnOf=(rotation:Vec3)=>new Quaternion().setFromEuler(new Euler(rotation[0]*radians,rotation[1]*radians,rotation[2]*radians));
const tidy=(n:number)=>Math.round(n*1e4)/1e4+0;

/** While editing: what moves along when these objects move or turn. */
export function carryAttached(nodes:GameNode[],changes:ReadonlyMap<string,Partial<GameNode>>) {
  const result=new Map(changes),now=new Map(nodes.map(n=>[n.id,n]));
  for(const [id,fields] of changes)if(now.has(id))now.set(id,{...now.get(id)!,...fields});
  const before=new Map(nodes.map(n=>[n.id,n]));
  for(const node of ordered(nodes)) {
    const own=changes.get(node.id);
    if(own && ('position' in own || 'rotation' in own || 'attach' in own))continue;
    const from=before.get(node.attach!),to=now.get(node.attach!);
    if(!from || !to || (from.position===to.position && from.rotation===to.rotation))continue;
    const turn=turnOf(to.rotation).multiply(turnOf(from.rotation).invert());
    const offset=new Vector3(...node.position).sub(new Vector3(...from.position)).applyQuaternion(turn).add(new Vector3(...to.position));
    const e=new Euler().setFromQuaternion(turn.multiply(turnOf(node.rotation)));
    const fields={...own,position:offset.toArray().map(tidy) as Vec3,
      rotation:[e.x,e.y,e.z].map(v=>tidy(v/radians)) as Vec3};
    result.set(node.id,fields);
    now.set(node.id,{...node,...fields});
  }
  return result;
}

interface Link {
  object:Object3D;
  parent:Object3D;
  /** Its keys are written for the scene as it was laid out. */
  keyed:boolean;
  hidden:boolean;
  shown:boolean;
  offset:Vector3;
  turn:Quaternion;
  /** The parent as laid out, and as it was when this was last placed. */
  first:{position:Vector3;back:Quaternion};
  last:{position:Vector3;back:Quaternion};
  position:Vector3;
  quaternion:Quaternion;
}

/** Carries attached objects during play. */
export class Attachments {
  private links:Link[]=[];
  get active() { return !!this.links.length; }

  /** Every object has to stand where the project puts it. */
  track(nodes:GameNode[],objects:Map<string,Object3D>,keyed:(id:string)=>boolean) {
    this.links=ordered(nodes).flatMap(node=>{
      const object=objects.get(node.id),parent=objects.get(node.attach!);
      if(!object || !parent)return [];
      const pose=()=>({position:parent.position.clone(),back:parent.quaternion.clone().invert()}),first=pose();
      return [{object,parent,keyed:keyed(node.id),hidden:!!node.hidden,shown:parent.visible,first,last:pose(),
        offset:object.position.clone().sub(first.position).applyQuaternion(first.back),
        turn:first.back.clone().multiply(object.quaternion),position:object.position.clone(),quaternion:object.quaternion.clone()}];
    });
  }

  update() {
    for(const link of this.links) {
      const {object,parent,last,first,keyed,position,quaternion}=link,from=keyed ? first : last;
      // Logic, a script or a motion clip has moved it in the meantime.
      if(!object.position.equals(position))link.offset.copy(object.position).sub(from.position).applyQuaternion(from.back);
      if(!object.quaternion.equals(quaternion))link.turn.copy(from.back).multiply(object.quaternion);
      if(parent.visible!==link.shown) {
        link.shown=parent.visible;
        object.visible=parent.visible && !link.hidden;
      }
      last.position.copy(parent.position);
      last.back.copy(parent.quaternion).invert();
      object.position.copy(link.offset).applyQuaternion(parent.quaternion).add(parent.position);
      object.quaternion.copy(parent.quaternion).multiply(link.turn);
      position.copy(object.position);
      quaternion.copy(object.quaternion);
    }
  }
}
