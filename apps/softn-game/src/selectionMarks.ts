import * as THREE from 'three';
import { applyTransform, meshGeometry, type GameNode, type GameProject, type Vec3 } from '@softn/game';
import { partColors } from './ColliderFields';
import { navigationOverlay, type NavigationMaterials } from './NavigationFields';

const mint = 0x73ffe2;
const line = (color: THREE.ColorRepresentation, opacity = 1) =>
  new THREE.LineBasicMaterial({ color, opacity, transparent: true, depthTest: false, depthWrite: false });
/** A flat, translucent mark. Both sides are drawn in one pass, or Three.js would
 * switch the material to and fro and look its shaders up again on every frame. */
const flat = (color: number, opacity: number, options: THREE.MeshBasicMaterialParameters = {}) => new THREE.MeshBasicMaterial({
  color, opacity, transparent: true, side: THREE.DoubleSide, forceSinglePass: true, ...options });

/**
 * What the editor draws around the selection. Shapes are made again on every
 * edit. The materials last as long as the viewport: the last material to go
 * takes its compiled shaders with it, and linking them again stalls each edit.
 */
export function selectionMarks() {
  const group = new THREE.Group();
  const main = flat(mint, .98), other = flat(mint, .5), area = flat(0x8fcaff, .55, { depthWrite: false });
  const knob = new THREE.MeshBasicMaterial({ color: 0x8fcaff });
  const face = flat(0xffac54, .85, { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const wire = new THREE.LineBasicMaterial({ color: 0x182330 });
  const aim = line(0xffffff), landing = line(mint, .95);
  const colliders = partColors.map(color => line(color, .85));
  const navigation: NavigationMaterials = {
    tiles: flat(0x00eeb6, .42, { depthWrite: false }), links: line(0x54aeff), paths: line(0xffcb47),
  };
  const materials = [main, other, area, knob, face, wire, aim, landing, ...colliders, ...Object.values(navigation)];

  function clear() {
    group.traverse(part => { if (part instanceof THREE.Mesh || part instanceof THREE.Line) part.geometry.dispose(); });
    group.clear();
  }

  return {
    group, clear,
    ring(bounds: THREE.Box3, primary = true) {
      const center = bounds.getCenter(new THREE.Vector3()), size = bounds.getSize(new THREE.Vector3());
      const radius = Math.max(size.x, size.z) * .56;
      const ring = new THREE.Mesh(new THREE.RingGeometry(radius, radius + .045, 72), primary ? main : other);
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(center.x, bounds.min.y + .075, center.z);
      group.add(ring);
    },
    /** Around an object of a 2D scene. */
    frame({ min, max }: THREE.Box3, primary = true) {
      const x = (min.x + max.x) / 2, y = (min.y + max.y) / 2, wide = max.x - min.x + .1, high = max.y - min.y + .1, line = .05;
      for (const [w, h, dx, dy] of [[wide + line, line, 0, high / 2], [wide + line, line, 0, -high / 2], [line, high, wide / 2, 0], [line, high, -wide / 2, 0]]) {
        const edge = new THREE.Mesh(new THREE.PlaneGeometry(w, h), primary ? main : other);
        edge.position.set(x + dx, y + dy, max.z + .01);
        edge.renderOrder = 10;
        group.add(edge);
      }
    },
    face(node: GameNode, index: number) {
      const mesh = node.mesh!;
      const highlight = new THREE.Mesh(meshGeometry(mesh, index), face);
      const edges: number[] = [];
      for (const polygon of mesh.faces) polygon.forEach((at, i) => edges.push(at, polygon[(i + 1) % polygon.length]));
      const shape = new THREE.BufferGeometry();
      shape.setIndex(edges);
      shape.setAttribute('position', new THREE.Float32BufferAttribute(mesh.vertices.flat(), 3));
      highlight.add(new THREE.LineSegments(shape, wire));
      applyTransform(highlight, node);
      group.add(highlight);
    },
    aim(from: THREE.Vector3, to: THREE.Vector3, color: THREE.Color) {
      aim.color.copy(color);
      const beam = new THREE.Line(new THREE.BufferGeometry().setFromPoints([from, to]), aim);
      beam.renderOrder = 9;
      group.add(beam);
    },
    colliders(node: GameNode, object: THREE.Object3D) {
      const parts = new THREE.Group();
      parts.position.copy(object.position);
      if (node.role !== 'player') parts.quaternion.copy(object.quaternion);
      node.body?.colliders?.forEach((part, i) => {
        const geometry = part.shape === 'box' ? new THREE.BoxGeometry(...part.size)
          : part.shape === 'sphere' ? new THREE.SphereGeometry(part.radius, 12, 8)
            : new THREE.CapsuleGeometry(part.radius, part.height - 2 * part.radius, 4, 12);
        const lines = new THREE.LineSegments(new THREE.EdgesGeometry(geometry), colliders[i % colliders.length]);
        geometry.dispose();
        lines.renderOrder = 8;
        if (part.offset) lines.position.fromArray(part.offset);
        if (part.rotation) {
          const [x, y, z] = part.rotation.map(THREE.MathUtils.degToRad);
          lines.rotation.set(x, y, z);
        }
        parts.add(lines);
      });
      group.add(parts);
    },
    navigation(project: GameProject) { group.add(navigationOverlay(project, navigation)); },
    /** The edge the player cannot walk past, and the knob that moves it. */
    playArea(radius: number, height: number) {
      const width = Math.max(.03, radius * .006);
      const ring = new THREE.Mesh(new THREE.RingGeometry(radius - width, radius + width, 96), area);
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = height;
      ring.name = 'play-area';
      const grip = new THREE.Mesh(new THREE.SphereGeometry(Math.max(.12, Math.min(2, radius * .03)), 16, 12), knob);
      grip.position.set(radius, height, 0);
      grip.name = 'play-area-grip';
      group.add(ring, grip);
      return grip;
    },
    /** Where a dragged object would stand. */
    landing(bounds: THREE.Box3) {
      const size = bounds.getSize(new THREE.Vector3());
      const box = new THREE.BoxGeometry(...size.toArray().map(v => Math.max(v, .02)) as Vec3);
      const lines = new THREE.LineSegments(new THREE.EdgesGeometry(box), landing);
      box.dispose();
      bounds.getCenter(lines.position);
      lines.renderOrder = 11;
      return lines;
    },
    dispose() {
      clear();
      for (const material of materials) material.dispose();
    },
  };
}
export type SelectionMarks = ReturnType<typeof selectionMarks>;
