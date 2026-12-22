import { bindRig, createProject, createRig, createShader, makeNode,
  type GameNode, type GameProject, type PolygonMesh, type Vec3 } from '@softn/game';

const gold = '#ffb732', ivory = '#fff4ce', ink = '#263354', teal = '#108888', coral = '#ff405e';
const railZ = -.32, springX = 4.02, springZ = 1.18;

// Join successive rings of vertices with quads, keeping both end caps editable.
function loft(rings: Vec3[][]): PolygonMesh {
  const n = rings[0].length, cap = rings[0].map((_, i) => i);
  const faces = [cap.slice().reverse(), cap.map(i => i + (rings.length - 1) * n)];
  for (let i = 1; i < rings.length; i++) for (let j = 0; j < n; j++) {
    const a = i * n + j, b = i * n + (j + 1) % n;
    faces.push([a - n, b - n, b, a]);
  }
  return { vertices: rings.flat(), faces };
}

function deck(id: string, name: string, color: string, profile: number[][]) {
  const mesh = loft(profile.map(([y, radius]) => Array.from({ length: 32 }, (_, i): Vec3 => {
    const corner = Math.floor(i / 8), angle = (corner + i % 8 / 7) * Math.PI / 2;
    return [(corner < 2 ? 4.1 : -4.1) + radius * Math.sin(angle), y,
      (corner === 0 || corner === 3 ? 1.65 : -1.65) + radius * Math.cos(angle)];
  })));
  return makeNode('mesh', id, { name, color, mesh, roughness: .37 });
}

function coil() {
  return loft(Array.from({ length: 81 }, (_, i) => {
    const angle = Math.PI * i / 10;
    return Array.from({ length: 6 }, (_, j): Vec3 => {
      const a = j * Math.PI / 3, r = .38 + .062 * Math.cos(a);
      return [r * Math.sin(angle), i / 80 + .044 * Math.sin(a), r * Math.cos(angle)];
    });
  }));
}

function gauge() {
  const mesh: PolygonMesh = { vertices: [], faces: [] };
  for (let i = -16; i <= 16; i++) {
    const x = i * .215, z = i % 4 === 0 ? .085 : .19;
    const j = mesh.vertices.length;
    mesh.vertices.push([x - .017, 0, .29], [x + .017, 0, .29], [x + .017, 0, z], [x - .017, 0, z]);
    mesh.faces.push([j, j + 1, j + 2, j + 3]);
  }
  return [
    makeNode('box', 'meter', { name: 'Travel gauge', position: [-1.11, .01, 1.76], scale: [7.2, .06, .78], color: ink }),
    makeNode('mesh', 'marks', { name: 'Graduations', position: [-1.11, .048, 1.76], color: ivory, mesh }),
  ];
}

function pennant() {
  // Rig along local Y, then turn the flag sideways on the mast.
  const mesh: PolygonMesh = { vertices: [], faces: [] };
  for (let i = 0; i <= 24; i++) for (let j = 0; j <= 8; j++) {
    const u = i / 24, v = j / 4 - 1, y = (2.47 + .65 * Math.abs(v)) * u;
    const k = mesh.vertices.push([v * (.76 - u * .19), y, Math.sin(y * 2.4) * .17]) - 1;
    if (i && j) mesh.faces.push([k - 10, k - 9, k, k - 1]);
  }
  const rig = createRig(mesh, 3, 1);
  const node = bindRig(makeNode('mesh', 'flag', { name: 'Wave pennant', mesh, color: coral,
    position: [1.49, 3.41, -1.3], rotation: [0, 0, -90] }), rig);
  node.animation!.playing = true;
  for (let i = 0; i <= 8; i++) for (let bone = 0; bone < 3; bone++) {
    const phase = i * Math.PI / 4 - bone * 1.9;
    node.animation!.keys.push({ bone, time: i / 4, rotation:
      [(bone ? 36 : 10) * Math.sin(phase), 0, (bone ? 13 : 4) * Math.cos(phase)] });
  }
  return node;
}

function pendulum(i: number, color: string) {
  const x = -2.85 + 1.16 * i, y = 3.58, z = railZ, length = 2.8;
  const angle = i === 0 ? -39 : 0, radians = angle * Math.PI / 180;
  const dx = length * Math.sin(radians), dy = -length * Math.cos(radians);
  return [
    makeNode('sphere', 'ball' + i, { name: ['Cherry', 'Mango', 'Mint', 'Blueberry'][i],
      position: [x + dx, y + dy, z], color, scale: [1.13, 1.13, 1.13], roughness: .19, metalness: .12,
      body: { type: 'dynamic', restitution: .99, friction: .03, linearDamping: .015,
        joint: { type: 'distance', target: 'pin' + i, length } } }),
    makeNode('cylinder', 'pin' + i, { name: 'Pivot ' + (i + 1), position: [x, y, z],
      scale: [.41, .22, .41], rotation: [0, 0, 90], color: gold, body: { type: 'static', mask: 0 } }),
    makeNode('cylinder', 'wire' + i, { name: 'Tether ' + (i + 1), color: ivory,
      position: [x + dx / 2, y + dy / 2, z], scale: [.058, length, .058], rotation: [0, 0, angle] }),
    makeNode('cylinder', 'marker' + i, { name: 'Marker ' + (i + 1), color,
      position: [.86 * (x + dx + 1.11) - 1.11, .08, 1.6], scale: [.28, .095, .28] }),
  ];
}

function support(x: number, id: string) {
  return [
    makeNode('cylinder', id + '-foot', { name: 'Socket', color: ink, position: [x, .145, -1.3], scale: [.82, .3, .82] }),
    makeNode('cylinder', id + '-post', { name: 'Mast', color: gold, position: [x, 2, -1.3], scale: [.29, 4, .29] }),
    makeNode('sphere', id + '-cap', { name: 'Finial', color: ivory, position: [x, 4.13, -1.3], scale: [.51, .51, .51] }),
    makeNode('cylinder', id + '-arm', { name: 'Arm', color: ink, position: [x, 3.58, (railZ - 1.3) / 2],
      scale: [.33, railZ + 1.3, .33], rotation: [90, 0, 0] }),
    makeNode('sphere', id + '-end', { name: 'Rail end', color: gold, position: [x, 3.58, railZ], scale: [.44, .44, .44] }),
  ];
}

/** A playable Newton's cradle. Logic drives the impulses, JS draws the connections. */
export function createWorkshop(): GameProject {
  const orb: GameNode = makeNode('sphere', 'orb', { name: 'Plasma spring', color: '#5a22ca',
    shader: { ...createShader('Program'), accent: '#30ffed', strength: .35 },
    position: [springX, 1.74, springZ], scale: [1.53, 1.53, 1.53],
    body: { type: 'dynamic', layer: 2, mask: 0, lockRotation: true,
      joint: { type: 'spring', targetAnchor: [springX, .25, springZ], length: 1.69, stiffness: 60, damping: 2.5 } },
  });
  return {
    ...createProject('Motion Lab'), background: '#222b44', physics: { gravity: 12, floor: .2 },
    nodes: [
      ...[coral, gold, '#00e3b0', '#5775ff'].flatMap((color, i) => pendulum(i, color)),
      orb, pennant(), ...gauge(),
      makeNode('cylinder', 'pad', { name: 'Trigger pad', position: [-2.85, .175, railZ], color: coral,
        scale: [1.38, .145, 1.38], body: { type: 'static', sensor: true, mask: 1 } }),
      makeNode('cylinder', 'rim', { name: 'Trigger rim', position: [-2.85, .06, railZ], color: ink, scale: [1.61, .15, 1.61] }),
      makeNode('cylinder', 'base', { name: 'Spring seat', position: [springX, .12, springZ], color: ink, scale: [1.7, .26, 1.7] }),
      makeNode('cylinder', 'ring', { name: 'Brass collar', position: [springX, .25, springZ], color: gold, scale: [.8, .08, .8] }),
      makeNode('mesh', 'coil', { name: 'Coil', color: gold, position: [springX, .25, springZ], mesh: coil(), scale: [1, .86, 1] }),
      makeNode('cylinder', 'rail', { name: 'Crossbar', position: [-1.1, 3.58, railZ], color: ink,
        scale: [.29, 5.2, .29], rotation: [0, 0, 90] }),
      ...support(-3.7, 'left'), ...support(1.5, 'right'),
      deck('top', 'Porcelain', ivory, [[-.28, 1.09], [-.09, 1.09], [0, .99]]),
      deck('trim', 'Brass trim', gold, [[-.4, 1.04], [-.28, 1.04]]),
      deck('case', 'Enamel case', teal, [[-1.18, .8], [-.89, 1.1], [-.49, 1.1], [-.4, 1.02]]),
      deck('plinth', 'Plinth', ink, [[-1.37, .54], [-1.18, .68]]),
    ],
    graph: { nodes: [
      { id: 'tap', kind: 'key', key: 'e', x: 30, y: 35, next: 'swing' },
      { id: 'swing', kind: 'impulse', target: 'ball0', axis: 'x', value: -4, x: 300, y: 35 },
      { id: 'sense', kind: 'contact', target: 'pad', x: 30, y: 200, next: 'pulse' },
      { id: 'pulse', kind: 'impulse', target: 'orb', axis: 'y', value: 5, x: 300, y: 200 },
      { id: 'space', kind: 'key', key: ' ', x: 30, y: 365, next: 'bounce' },
      { id: 'bounce', kind: 'impulse', target: 'orb', axis: 'y', value: 7, x: 300, y: 365 },
    ] },
    code: `// Edit the controls and sensor response in Logic.
export function start(game) { device(game); }

// Again when the player goes over to a gamepad or back to the keys. A touch screen has no button to swing with.
export function device({ input }) {
  const tip = document.getElementById('message');
  if (tip) tip.textContent = (input.device === 'touch' ? '' : input.nameOf('use') + ' to swing  ·  ') + input.nameOf('jump') + ' to bounce';
}

export function update(game) {
  // Draw the distance joints from each pivot to its moving bob.
  for (let i = 0; i < 4; i++) {
    const pin = game.objects.get('pin' + i);
    const ball = game.objects.get('ball' + i);
    const wire = game.objects.get('wire' + i);
    if (!wire || !pin || !ball) continue;
    const axis = pin.position.clone().sub(ball.position);
    wire.position.copy(ball.position).lerp(pin.position, 0.5);
    wire.scale.y = axis.length();
    wire.quaternion.setFromUnitVectors(axis.clone().set(0, 1, 0), axis.normalize());

    const marker = game.objects.get('marker' + i);
    if (marker) marker.position.x = -1.11 + Math.max(-3.4, Math.min(3.4, 0.86 * (ball.position.x + 1.11)));
  }

  const coil = game.objects.get('coil');
  const orb = game.objects.get('orb');
  if (coil && orb) coil.scale.y = Math.max(0.08, orb.position.y - coil.position.y - 0.63);
}`,
  };
}
