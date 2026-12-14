import type { Body } from './physics-body';
import type { PhysicsContact } from './physics';
import type { Object3D } from 'three';

interface Island {
  members: Body[];
  changed: () => boolean;
}

/** Rest a whole contacting component together. A sleeping box still
 * participates in queries, swept impacts and contact events. Moving or
 * hiding any supporting object, including terrain, wakes the component. */
export class RestingBodies {
  private readonly asleep = new Map<Body, Island>();
  private readonly quiet = new Map<Body, number>();
  constructor(private readonly bodies: Map<string, Body>, private readonly objects: Map<string, Object3D>) {}

  sleeping(b: Body) { return this.asleep.has(b); }

  clear() {
    this.asleep.clear();
    this.quiet.clear();
  }

  wake(b: Body) {
    const group = this.asleep.get(b);
    if (group) for (const member of group.members) {
      this.asleep.delete(member);
      this.quiet.delete(member);
    }
    this.quiet.delete(b);
  }

  checkPoses() {
    if (!this.asleep.size) return;
    for (const island of new Set(this.asleep.values())) {
      if (island.changed()) this.wake(island.members[0]);
    }
  }

  /** Return false if the contact needs no velocity or position solve. */
  respond(a: Body, b?: Body) {
    if (this.sleeping(a)) {
      if (!b || this.sleeping(b) || (!b.inverseMass && !b.contactVelocity.lengthSq() && !b.contactSpin.lengthSq())) return false;
      this.wake(a);
    }
    if (b && this.sleeping(b)) this.wake(b);
    return true;
  }

  update(bodies: Body[], contacts: Iterable<PhysicsContact>, dt: number) {
    // Do not construct a support graph for worlds composed entirely of
    // driven vehicles, articulated bodies and explicit never-sleep objects.
    if (!bodies.some(b=>b.inverseMass && !b.activeJoints && !b.player && !b.sensor &&
        b.node.body?.canSleep!==false && !b.node.body?.vehicle)) {
      this.quiet.clear();
      return;
    }
    const edges = new Map<Body, Set<string | null>>();
    function connect(a: Body, id: string | null) {
      if (!a.inverseMass) return;
      if (!edges.has(a)) edges.set(a, new Set());
      edges.get(a)!.add(id);
    }
    for (const { a, b, sensor } of contacts) {
      if (sensor) continue;
      connect(this.bodies.get(a)!, b);
      const other = b !== null && this.bodies.get(b);
      if (other) connect(other, a);
    }
    if (!edges.size) {
      this.quiet.clear();
      return;
    }
    const seen = new Set<Body>();
    for (const root of bodies) {
      if (!root.inverseMass || this.sleeping(root) || seen.has(root)) continue;
      const members = [root];
      seen.add(root);
      const watched = new Set<Object3D>();
      const platforms = new Set<Body>();
      let quiet = true;
      let anchored = false;
      for (let i = 0; i < members.length; i++) {
        const body = members[i];
        watched.add(body.object);
        if (body.player || body.sensor || body.node.body?.canSleep === false || body.activeJoints || body.node.body?.vehicle ||
          body.force.lengthSq() || body.torque.lengthSq() || !edges.has(body) ||
          body.velocity.lengthSq() > .025 ** 2 || body.spin.lengthSq() > .04 ** 2) quiet = false;
        for (const id of edges.get(body) ?? []) {
          if (id === null) { anchored = true; continue; }
          const other = this.bodies.get(id);
          if (other?.inverseMass) {
            if (!seen.has(other)) { members.push(other); seen.add(other); }
          } else {
            anchored = true;
            if (other) {
              platforms.add(other);
              if (other.contactVelocity.lengthSq() || other.contactSpin.lengthSq()) quiet = false;
            }
            const obj = this.objects.get(id);
            if (obj) watched.add(obj);
          }
        }
      }
      if (!quiet || !anchored) {
        for (const b of members) this.quiet.delete(b);
        continue;
      }
      let time = Infinity;
      for (const b of members) {
        const elapsed = (this.quiet.get(b) ?? 0) + dt;
        time = Math.min(time, elapsed);
        this.quiet.set(b, elapsed);
      }
      if (time < .5) continue;
      const poses = [...watched].map(obj => ({ obj, position: obj.position.clone(), rotation: obj.quaternion.clone() }));
      const supports = [...platforms];
      const island: Island = {
        members,
        changed: () => supports.some(b => b.contactVelocity.lengthSq() || b.contactSpin.lengthSq()) ||
          poses.some(({ obj, position, rotation }) =>
          !obj.visible || !obj.position.equals(position) || !obj.quaternion.equals(rotation)),
      };
      for (const b of members) {
        b.velocity.set(0,0,0);
        b.spin.set(0,0,0);
        this.asleep.set(b, island);
      }
    }
  }
}
