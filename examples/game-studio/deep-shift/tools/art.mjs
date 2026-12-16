import { Model } from './model.mjs'
import { MACHINES, PAD, scenario } from '../src/scenario.js'
import { X, Z } from '../src/camera.js'

// A bay is two units wide. The apron ends at y=0 with markings just above
// it. All colours are sRGB. A plus denotes a self-lit lens, attached to a
// separate Studio node when controlled by the grid.
const black = '0b111a',
  shadow = '121d2b',
  iron = '263749',
  steel = '61778a',
  white = 'd6e3e4'
const amber = 'ffa723',
  rust = 'aa4517',
  orange = 'f76821',
  light = '+fff1c9',
  ice = '+42dfcf'
const pair = [-1, 1]
const at = (i, y = 0) => [X(i), y, Z(i)]
const machine = (id, name, m) => m.node(id, 'Yard / ' + name, at(MACHINES[id]))
const lamp = (id, m) => m.node(id + 'Lamp', 'Lighting / ' + id, at(MACHINES[id]))

// Poured tiles with chamfered corners and recessed service hatches. These
// stay flush so generators and custom roads can use every unoccupied bay.
function apron(map) {
  const m = new Model().box([-3, -0.164, 0], [16, 0.29, 14], shadow)
  for (const cell of map.yard) {
    const x = X(cell),
      z = Z(cell)
    const paint = ['354656', '394956', '354451', '334350'][(cell * 13 + (cell >> 5)) % 4]
    const corners = [
      [-0.86, -0.98],
      [-0.98, -0.86],
      [-0.98, 0.86],
      [-0.86, 0.98],
      [0.86, 0.98],
      [0.98, 0.86],
      [0.98, -0.86],
      [0.86, -0.98],
    ]
    m.face(
      corners.map(([a, b]) => [x + a, 0, z + b]),
      paint
    )
    for (const side of pair) {
      m.box([x + 0.77 * side, 0.001, z - 0.78], [0.12, 0.005, 0.04], iron)
      m.box([x + 0.77 * side, 0.001, z + 0.78], [0.12, 0.005, 0.04], iron)
    }
    if (Math.abs(z) === 6) {
      const edge = Math.sign(z)
      for (const side of pair) {
        m.box([x + side * 0.48, 0.002, z + edge * 0.7], [0.86, 0.006, 0.2], iron)
        for (let k = 0; k < 5; k++)
          m.box([x + side * (0.16 + 0.16 * k), 0.005, z + edge * 0.7], [0.083, 0.004, 0.16], shadow)
      }
      if (x % 4 === 0) m.box([x, 0.006, z + edge * 0.87], [0.65, 0.012, 0.037], light)
    }
  }
  for (const side of pair) {
    m.box([2, 0.006, 0.81 * side], [1.85, 0.01, 0.24], shadow)
    for (let i = 0; i < 6; i++)
      m.box([1.23 + i * 0.31, 0.012, 0.81 * side], [0.17, 0.01, 0.22], amber, [0, 22, 0])
    m.box([4, 0.006, 0.65 * side], [1.54, 0.01, 0.069], white)
    for (const k of [3.7, 4.25])
      m.box([k, 0.006, 0.175 * side], [0.11, 0.01, 0.44], '8398a5', [0, -side * 32, 0])
    // Yellow line with recessed corners outside the transfer train.
    m.box([-3, 0.006, 1.21 * side], [7.6, 0.01, 0.045], 'ce9139')
    m.box([-3, 0.006, 1.31 * side], [7.6, 0.01, 0.027], '9c7947')
    for (let x = -6; x <= 0; x += 2) m.box([x, 0.01, 1.26 * side], [0.78, 0.011, 0.2], iron)
    for (let x = -8; x <= -2; x += 2)
      for (const z of [-3, 3]) {
        m.box([x, 0.005, z], [0.65, 0.009, 0.046], steel)
        m.box([x, 0.005, z], [0.046, 0.009, 0.65], steel)
      }
  }
  return m.node('apron', 'Yard / maintenance apron', [0, 0, 0])
}

// Service fittings sit on corners of the grid. Lamps dip inward on short
// arms, clear of passing tippers.
function perimeter() {
  const m = new Model()
  function mast(x, z, side, h) {
    m.box([x, 0.18, z], [0.387, 0.36, 0.364], iron)
      .box([x, 0.212, z], [0.411, 0.108, 0.398], amber)
      .box([x, h / 2, z], [0.166, h, 0.178], steel)
      .box([x, h * 0.38, z], [0.183, h * 0.445, 0.194], orange)
      .box([x, h - 0.28, z], [0.183, 0.417, 0.194], iron)
      .box([x, h, z + 0.218 * side], [0.17, 0.119, 0.671], steel)
      .rod([x, h - 0.436, z], [x, h, z + 0.376 * side], 0.043, iron, 6)
      .box([x, h - 0.148, z + 0.471 * side], [0.747, 0.251, 0.245], iron, [24 * side, 0, 0])
      .box([x, h - 0.111, z + 0.472 * side], [0.778, 0.132, 0.267], amber, [24 * side, 0, 0])
    for (const d of pair)
      m.box([x + d * 0.158, h - 0.216, z + 0.543 * side], [0.253, 0.122, 0.143], light, [
        24 * side,
        0,
        0,
      ])
  }
  function line(a, b, z, h, sag) {
    let start = [a, h, z]
    for (let i = 1; i <= 7; i++) {
      const t = i / 7,
        end = [a + (b - a) * t, h - 4 * sag * t * (1 - t), z]
      m.rod(start, end, 0.03, black, 5)
      start = end
    }
  }
  for (const x of [-10.82, -5, 1, 4.835]) mast(x, -6.809, 1, 2.56)
  for (const [a, b] of [
    [-10.81, -5],
    [-5, 1],
    [1, 4.835],
  ]) {
    line(a, b, -6.807, 2.264, 0.462)
    line(a, b, -6.795, 2.087, 0.273)
  }
  for (const z of pair) {
    for (const x of [-9, -3, 3]) {
      m.box([x, 0.302, 6.76 * z], [0.477, 0.586, 0.287], steel)
        .box([x, 0.579, 6.76 * z], [0.501, 0.082, 0.314], amber)
        .box([x, 0.41, 6.605 * z], [0.298, 0.116, 0.03], shadow)
        .box([x, 0.406, 6.576 * z], [0.147, 0.041, 0.024], light)
      for (const y of [0.197, 0.254]) m.box([x, y, 6.602 * z], [0.285, 0.027, 0.036], iron)
    }
    for (const x of [-10.77, 4.784]) {
      for (const p of [1.085, 3, 5]) {
        if (x > 0 && p < 2) continue
        m.box([x, 0.238, z * p], [0.216, 0.469, 0.206], amber)
          .box([x, 0.414, z * p], [0.239, 0.131, 0.239], white)
          .box([x, 0.078, z * p], [0.284, 0.149, 0.303], iron)
      }
      for (const d of pair) {
        m.box([x, 0.293, 4 * z + d * 0.772], [0.146, 0.057, 0.362], iron)
        m.box([x, 0.457, 4 * z + d * 0.772], [0.124, 0.063, 0.393], amber)
      }
    }
  }
  for (const z of [-3, 1, 5]) {
    m.box([-10.79, 0.658, z], [0.302, 1.273, 0.36], iron)
      .box([-10.775, 1.36, z], [0.298, 0.27, 0.337], white)
      .box([-10.62, 1.321, z], [0.037, 0.172, 0.219], light)
      .box([-10.79, 0.451, z], [0.329, 0.427, 0.38], amber)
  }
  m.rod([-10.809, 0.028, -6], [-10.809, 0.028, 6], 0.052, '894321', 8).rod(
    [-10.685, 0.028, -6],
    [-10.685, 0.028, 6],
    0.041,
    steel,
    8
  )
  return m.node('service', 'Yard / perimeter pylons', [0, 0, 0])
}

// Geometric stencils keep the yard legible at any zoom without importing
// a font or baking text into a bitmap.
function signs() {
  const m = new Model()
  const ink = '728189'
  function line(x, z, w, d, c = ink, angle = 0) {
    m.box([x, 0.013, z], [w, 0.004, d], c, [0, angle, 0])
  }
  function mark(x, glyph) {
    const z = -4
    if (glyph === '1') {
      line(x, z, 0.169, 1.073)
      line(x - 0.173, z - 0.382, 0.335, 0.145, ink, 32)
      line(x, z + 0.482, 0.59, 0.144)
    } else if (glyph === 'D') {
      line(x - 0.308, z, 0.166, 1.08)
      line(x + 0.296, z, 0.16, 0.681)
      for (const d of pair) {
        line(x - 0.105, z + d * 0.477, 0.53, 0.144)
        line(x + 0.196, z + d * 0.384, 0.292, 0.147, ink, d * 39)
      }
    } else {
      for (const d of pair) {
        line(x, z + d * 0.478, 0.637, 0.145)
        if (glyph !== 'S' || d === -1) line(x - 0.308, z + d * 0.246, 0.162, 0.416)
        if (glyph !== 'S' || d === 1) line(x + 0.308, z + d * 0.246, 0.162, 0.416)
      }
      if (glyph === 'S') line(x, z, 0.644, 0.135)
      if (glyph === '0') line(x, z, 0.086, 0.603, ink, -29)
    }
  }
  mark(-5.4, 'D')
  mark(-4.34, 'S')
  line(-3.555, -4, 0.36, 0.157, 'c78b39')
  mark(-2.76, '0')
  mark(-1.79, '1')
  for (const s of pair) {
    line(-3.55, -4 + s * 0.69, 4.95, 0.036, '88958e')
    // Parking lines and tail numbers double as generator alignment guides.
    for (const x of [1.022, 2.966]) {
      line(x, 2 * s, 0.055, 1.566)
      for (const z of pair) line(x + (x < 2 ? 0.136 : -0.136), 2 * s + 0.76 * z, 0.284, 0.05)
    }
    for (let i = 0; i < (s < 0 ? 2 : 3); i++) line(1.32, 2 * s + i * 0.2 - 0.127, 0.306, 0.085, 'c79d5a')
    line(2.38, 2 * s, 0.071, 0.646)
    line(2.63, 2 * s, 0.071, 0.646)
    line(2.503, 2 * s, 0.302, 0.055)
  }
  // Low-profile enclosed cable trays join the reactor and the main line.
  m.box([-8, 0.012, 1.286], [0.532, 0.024, 3.426], shadow).box(
    [-7.471, 0.012, -0.353],
    [1.559, 0.024, 0.544],
    shadow
  )
  for (const side of pair) {
    m.box([-8 + 0.169 * side, 0.029, 1.287], [0.059, 0.021, 3.383], steel)
    m.box([-7.45, 0.029, -0.35 + side * 0.178], [1.088, 0.021, 0.058], steel)
  }
  for (let i = 0; i < 14; i++) m.box([-8, 0.031, -0.481 + 0.245 * i], [0.273, 0.032, 0.097], iron)
  m.box([-8, 0.044, -0.356], [0.53, 0.044, 0.54], steel)
    .box([-8, 0.073, -0.356], [0.39, 0.032, 0.392], iron)
    .box([-8, 0.095, -0.356], [0.12, 0.016, 0.121], ice)
  for (const x of [-9.164, -6.832]) {
    line(x, 4, 0.064, 2.249, 'b78a43')
    for (const d of pair) line(x + (x < -8 ? 0.26 : -0.26), 4 + 1.1 * d, 0.547, 0.062, 'b78a43')
  }
  for (const x of [-3, -1, 3]) {
    const z = x === -1 ? 5 : -5
    m.rod([x, 0.004, z], [x, 0.015, z], 0.383, shadow, 8).rod(
      [x, 0.016, z],
      [x, 0.021, z],
      0.308,
      '435565',
      8
    )
    for (const d of pair) line(x, z + d * 0.088, 0.41, 0.07, iron)
  }
  // Mark a narrow pedestrian crossover without competing with ore previews.
  for (let i = 0; i < 12; i++) line(-5.514 + 0.443 * i, 4, 0.104, 0.85, '54636d', -18)
  for (const d of pair) line(-3.081, 4 + 0.62 * d, 5.552, 0.063, '917340')
  return m.node('lines', 'Yard / DS-01 floor markings', [0, 0, 0])
}

function axle() {
  const wheel = new Model().rod([0, 0, -0.37], [0, 0, 0.37], 0.09, iron)
  for (const side of pair) {
    const p = (z) => [0, 0, z * side]
    wheel
      .rod(p(0.29), p(0.51), 0.238, black, 14)
      .rod(p(0.51), p(0.54), 0.225, shadow, 14, 0.2)
      .rod(p(0.54), p(0.551), 0.129, amber, 12)
      .rod(p(0.551), p(0.57), 0.066, steel, 6)
    for (let i = 0; i < 14; i++) {
      const a = (i * 2 * Math.PI) / 14
      wheel.box(
        [0.236 * Math.cos(a), 0.236 * Math.sin(a), side * 0.4],
        [0.023, 0.065, 0.224],
        '1b222d',
        [0, 0, (i * 360) / 14]
      )
    }
    wheel.box([0, 0.158, 0.542 * side], [0.05, 0.065, 0.01], white)
  }
  return wheel
}

function payload() {
  const ore = new Model()
  for (let i = 0; i < 4; i++)
    for (let j = -1; j <= 1; j++) {
      const x = 0.18 + i * 0.224,
        z = 0.25 * j
      const y = j === 0 ? 0.61 : 0.48
      ore.rod(
        [x, 0, z],
        [x + 0.04, y + 0.072 * Math.cos(i + j * 4), z - 0.025],
        0.196,
        (i + j) % 2 ? 'ffb547' : 'd36911',
        5,
        0.148
      )
    }
  ore.rod([0.58, 0.46, 0], [0.6, 0.72, 0.02], 0.203, '+ff9e23', 5, 0.117)
  return ore
}

function tipper(id, cab, paint, wheel, load) {
  const m = new Model()
  m.box([0, 0.32, 0], [1.62, 0.21, 0.69], iron)
    .box([0.55, 0.55, 0], [0.62, 0.42, 0.83], paint)
    .box([0.55, 0.8, 0], [0.53, 0.35, 0.77], '172431')
    .box([0.62, 0.8, 0], [0.43, 0.22, 0.78], '446778')
    .box([0.53, 1, 0], [0.73, 0.084, 0.98], cab)
    .box([0.47, 1.05, 0], [0.075, 0.026, 0.96], paint)
    .box([0.87, 0.58, 0], [0.048, 0.26, 0.54], shadow)
    .box([0.84, 0.36, 0], [0.14, 0.12, 0.98], steel)
    .box([0.836, 0.8, 0], [0.043, 0.235, 0.7], '5e8691', [0, 0, 8])
    .box([0.86, 0.89, 0], [0.01, 0.027, 0.67], white)
    .box([0.46, 1.12, -0.29], [0.14, 0.133, 0.165], '+ff941e')
    .rod([0.18, 0.4, -0.32], [0.18, 1.09, -0.32], 0.041, iron)
    .rod([0.18, 0.92, -0.32], [0.18, 1.07, -0.32], 0.051, steel)
    .box([-0.788, 0.47, 0], [0.09, 0.09, 0.89], steel)
    .box([-0.025, 0.046, 0], [1.45, 0.028, 0.75], shadow)
  for (const y of [0.51, 0.58, 0.65]) m.box([0.9, y, 0], [0.022, 0.024, 0.41], steel)
  const tray = new Model()
  tray
    .box([0.505, 0.04, 0], [1.08, 0.095, 0.91], rust)
    .box([0.505, 0.096, 0], [1, 0.036, 0.86], iron)
    .box([1, 0.326, 0], [0.077, 0.65, 1.02], paint, [0, 0, -7])
    .box([1.084, 0.65, 0], [0.24, 0.049, 1.06], cab, [0, 0, -3])
    .box([-0.021, 0.221, 0], [0.079, 0.37, 0.955], paint, [0, 0, 15])
  for (const side of pair) {
    m.box([0.87, 0.53, 0.32 * side], [0.083, 0.098, 0.17], light)
      .box([0.7, 0.821, 0.399 * side], [0.054, 0.27, 0.043], paint)
      .box([0.56, 0.525, 0.459 * side], [0.78, 0.059, 0.2], paint)
      .box([-0.815, 0.428, 0.307 * side], [0.055, 0.07, 0.15], '+ff5122')
      .rod([0.77, 0.955, 0.458 * side], [0.77, 0.834, 0.53 * side], 0.019, iron, 5)
      .box([0.77, 0.815, 0.535 * side], [0.07, 0.12, 0.067], iron)
    tray
      .box([0.47, 0.286, 0.454 * side], [1.11, 0.435, 0.088], paint)
      .box([0.47, 0.519, 0.46 * side], [1.15, 0.057, 0.118], cab)
    for (let x = 0.048; x < 1; x += 0.219)
      tray.box([x, 0.284, 0.503 * side], [0.055, 0.424, 0.05], rust, [0, 0, 13])
    for (let x = 0.15; x < 0.98; x += 0.132)
      tray.box([x, 0.12, 0.28 * side], [0.044, 0.016, 0.245], steel)
  }
  const [x, y, z] = id === 'H01' ? at(PAD, 0.021) : [-3, -1.87, id === 'H02' ? 1 : -2]
  const node = (part, suffix, name, dx, dy) =>
    part.node(id + suffix, 'Vehicles / ' + id + ' ' + name, [x + dx, y + dy, z])
  return [
    node(m, '', 'cab', 0, 0),
    node(wheel, 'F', 'steer', 0.55, 0.24),
    node(wheel, 'R', 'drive', -0.55, 0.24),
    node(tray, 'T', 'tipper', -0.84, 0.5),
    node(load, 'L', 'payload', -0.84, -3),
  ]
}

// The hoist is open above the moving deck. A side gantry carries its two
// sheaves; the beacon sits clear of the evacuation path.
function lift() {
  const m = new Model().box([0, 0.045, 0], [1.95, 0.09, 1.95], black)
  const deck = new Model()
    .box([0, 0, 0], [1.37, 0.14, 1.35], steel)
    .box([0, 0.082, 0], [1.23, 0.04, 1.24], shadow)
  const lamps = new Model()
  for (const side of pair) {
    const x = 0.82 * side
    for (const z of [-0.817, 0.817]) {
      m.box([x, 0.23, z], [0.316, 0.4, 0.328], iron)
        .box([x, 1.55, z], [0.178, 2.93, 0.187], steel)
        .box([x, 0.526, z], [0.232, 0.18, 0.244], amber)
        .box([x, 2.67, z], [0.24, 0.56, 0.25], amber)
        .box([x, 2.46, z], [0.254, 0.105, 0.26], rust)
      lamps.box([x, 1.57, z * 1.12], [0.069, 1.36, 0.027], ice)
    }
    m.box([x, 2.93, 0], [0.32, 0.195, 1.93], amber)
      .box([x, 2.788, 0], [0.24, 0.119, 1.79], iron)
      .box([x, 0.22, 0], [0.13, 0.33, 1.6], iron)
      .rod([x - 0.178, 3.02, -0.26], [x + 0.178, 3.02, -0.26], 0.233, shadow, 12)
      .rod([x - 0.2, 3.02, -0.26], [x + 0.2, 3.02, -0.26], 0.161, orange, 12)
      .rod([x - 0.21, 3.02, -0.26], [x + 0.21, 3.02, -0.26], 0.085, steel, 8)
    for (const n of [-1, 1]) m.box([x, 1.68, 0], [0.093, 0.098, 1.965], iron, [n * 39, 0, 0])
    for (const y of [0.61, 1, 1.39, 1.78, 2.17]) m.box([x, y, -0.821], [0.32, 0.068, 0.19], iron)
    deck.box([0.6 * side, 0.121, 0], [0.081, 0.061, 1.29], amber)
    for (const z of [-0.26, 0.19])
      deck.box([0.164 * side, 0.111, z], [0.48, 0.019, 0.126], light, [0, -side * 40, 0])
  }
  m.box([0, 2.96, -0.805], [1.81, 0.309, 0.26], amber)
    .box([0, 2.686, -0.811], [1.31, 0.197, 0.174], iron)
    .box([0, 2.586, -0.804], [0.83, 0.055, 0.14], light)
    .rod([0, 3.1, -0.802], [0, 3.245, -0.802], 0.214, black)
    .box([0, 0.196, 0.897], [1.37, 0.212, 0.158], amber)
  for (let x = -0.54; x < 0.64; x += 0.244) {
    m.box([x, 0.196, 0.981], [0.12, 0.218, 0.021], black, [0, 0, -25])
    m.box([x, 2.96, -0.664], [0.1, 0.301, 0.023], black, [0, 0, -25])
  }
  const beacon = new Model()
    .rod([0, -0.12, 0], [0, 0.12, 0], 0.126, orange, 10)
    .box([0, 0.016, 0], [0.398, 0.196, 0.164], '+ff8b33')
    .box([0, 0.12, 0], [0.255, 0.06, 0.255], white)
  return [
    machine('lift', 'evacuation hoist', m),
    lamp('lift', lamps),
    deck.node('platform', 'Yard / lift platform', at(MACHINES.lift, 0.172)),
    beacon.node('beacon', 'Lighting / rotary beacon', [X(MACHINES.lift), 3.387, -0.802]),
  ]
}

function belt() {
  const m = new Model().box([0, 0.296, 0], [2, 0.23, 1.244], black)
  const lamps = new Model()
  for (let k = 0; k < 10; k++) {
    const x = k * 0.2 - 0.9
    m.box([x, 0.436, 0], [0.167, 0.114, 1.12], k % 3 ? iron : '435567')
    for (const side of pair) {
      m.rod([x, 0.412, 0.63 * side], [x, 0.412, 0.691 * side], 0.084, steel, 7)
      if (k === 2 || k === 7) m.box([x, 0.185, 0.55 * side], [0.16, 0.36, 0.24], iron)
    }
  }
  for (const side of pair) {
    m.box([0, 0.539, 0.628 * side], [2, 0.083, 0.097], amber)
    for (const x of [-0.46, 0.286])
      m.box([x, 0.497, 0.162 * side], [0.109, 0.012, 0.43], white, [0, 37 * side, 0])
    lamps.box([0, 0.284, 0.642 * side], [0.6, 0.057, 0.04], ice)
  }
  const plate = new Model()
    .box([0, 0, 0], [0.705, 0.13, 0.881], steel)
    .box([0, 0.07, 0], [0.641, 0.055, 0.81], white)
    .box([0, 0.109, 0], [0.145, 0.034, 0.86], '+ffb547')
  return [
    machine('belt', 'west conveyor', m),
    lamp('belt', lamps),
    plate.node('plate', 'Yard / rolled plate', at(MACHINES.belt, -1.5)),
  ]
}

function crusher() {
  const m = new Model()
    .box([0, 0.116, 0], [1.86, 0.22, 1.91], shadow)
    .box([0, 0.604, 0], [1.28, 0.816, 1.25], iron)
    .box([0.405, 1.193, 0], [0.244, 0.596, 1.147], steel, [0, 0, -8])
    .box([-0.635, 0.59, 0], [0.42, 0.466, 0.857], black)
    .box([-0.72, 0.778, 0], [0.43, 0.088, 0.904], steel)
  const lamps = new Model()
  const jaw = new Model().box([-0.196, 0, 0], [0.416, 0.478, 1.054], steel, [0, 0, 13])
  for (let i = -0.4; i < 0.5; i += 0.165) {
    jaw.box([-0.155, 0.236, i], [0.441, 0.064, 0.065], white, [0, 0, 13])
    m.box([0.36, 1.48, i], [0.283, 0.065, 0.072], white, [0, 0, -8])
  }
  for (const side of pair) {
    const p = 0.685 * side
    m.box([0, 0.89, p], [1.377, 1.35, 0.196], orange)
      .box([0, 1.562, p], [1.528, 0.129, 0.253], amber)
      .box([0, 0.348, p], [1.458, 0.25, 0.269], rust)
      .rod([0, 0.93, p], [0, 0.93, 0.821 * side], 0.525, iron, 10)
      .rod([0, 0.93, 0.821 * side], [0, 0.93, 0.931 * side], 0.406, black, 10)
      .rod([0, 0.93, 0.931 * side], [0, 0.93, 0.95 * side], 0.252, steel, 10)
      .rod([0, 0.93, 0.95 * side], [0, 0.93, 0.972 * side], 0.121, amber, 6)
    for (const dir of pair) m.box([0.582 * dir, 0.71, p * 1.093], [0.114, 0.775, 0.155], steel)
    lamps.box([0.482, 1.362, p * 1.163], [0.212, 0.09, 0.026], ice)
  }
  return [
    machine('crusher', 'jaw crusher', m),
    lamp('crusher', lamps),
    jaw.node('jaw', 'Yard / eccentric jaw', at(MACHINES.crusher, 1.256)),
  ]
}

function depot() {
  const m = new Model()
    .box([0, 0.139, 0], [1.765, 0.267, 1.92], shadow)
    .box([0, 0.57, 0], [1.511, 0.693, 1.187], iron)
    .box([0, 0.872, 0], [1.294, 0.21, 1.146], black)
    .box([-0.747, 1.032, 0], [0.166, 0.68, 1.55], steel, [0, 0, 13])
    .box([-0.82, 1.384, 0], [0.149, 0.116, 1.692], white)
    .box([0.718, 0.707, 0], [0.225, 0.715, 1.208], steel, [0, 0, -13])
  const lamps = new Model()
  for (const side of pair) {
    const p = 0.697 * side
    m.box([-0.043, 0.884, p], [1.688, 0.909, 0.195], amber, [9 * side, 0, -9])
      .box([-0.035, 1.334, p * 1.093], [1.804, 0.126, 0.24], white, [0, 0, -9])
      .box([0, 0.357, p], [1.792, 0.18, 0.245], rust)
      .box([-0.09, 0.56, p * 1.186], [1.305, 0.519, 0.21], iron)
      .box([-0.266, 0.577, p * 1.35], [0.784, 0.276, 0.064], shadow)
    for (let x = -0.54; x < 0.04; x += 0.14)
      m.box([x, 0.576, p * 1.41], [0.056, 0.241, 0.042], steel, [0, 0, -25])
    m.box([0.361, 0.554, p * 1.344], [0.365, 0.315, 0.091], steel)
    lamps.box([0.362, 0.562, p * 1.419], [0.254, 0.151, 0.039], ice)
    m.box([0.812, 0.709, p], [0.179, 1.029, 0.286], iron).box(
      [0.812, 1.165, p],
      [0.235, 0.16, 0.293],
      light
    )
    for (let x = -0.58; x < 0.61; x += 0.18)
      m.box([x, 1.08, p * 1.169], [0.08, 0.315, 0.061], rust, [0, 0, -22])
  }
  const ore = payload()
  return [
    machine('depot', 'receiving hopper', m),
    lamp('depot', lamps),
    ore.node('raw', 'Yard / waiting ore', [-0.5, -2, 0]),
  ]
}

function station() {
  const m = new Model()
    .box([0, 0.1, 0], [1.91, 0.2, 1.86], shadow)
    .rod([0, 0.17, 0], [0, 0.56, 0], 0.896, iron, 12, 0.821)
    .rod([0, 0.56, 0], [0, 1.51, 0], 0.624, shadow, 12)
    .rod([0, 1.48, 0], [0, 1.637, 0], 0.732, white, 12, 0.677)
    .rod([0, 1.637, 0], [0, 1.674, 0], 0.521, iron, 12)
  const core = new Model().rod([0, 1.675, 0], [0, 1.732, 0], 0.352, ice, 12)
  for (let i = 0; i < 8; i++) {
    const t = (i * Math.PI) / 4,
      x = Math.cos(t),
      z = Math.sin(t)
    m.box([0.692 * x, 0.977, 0.692 * z], [0.129, 0.95, 0.178], steel, [0, -i * 45, 0]).box(
      [0.745 * x, 0.491, 0.745 * z],
      [0.236, 0.23, 0.254],
      amber,
      [0, -i * 45, 0]
    )
    core.box([0.786 * x, 1.086, 0.786 * z], [0.061, 0.516, 0.067], ice, [0, -i * 45, 0])
  }
  for (const y of [0.713, 0.899, 1.085, 1.271]) core.rod([0, y, 0], [0, y + 0.091, 0], 0.666, ice, 16)
  return [machine('reactor', 'reactor', m), lamp('reactor', core)]
}

function generator() {
  const m = new Model()
    .box([0, 0.103, 0], [1.834, 0.205, 1.593], shadow)
    .box([-0.399, 0.654, 0], [0.698, 0.941, 1.24], orange)
    .rod([-0.16, 0.656, 0], [0.742, 0.656, 0], 0.531, steel, 10)
    .rod([0.727, 0.656, 0], [0.81, 0.656, 0], 0.344, shadow, 10)
  for (const x of [0.016, 0.206, 0.396, 0.586])
    m.rod([x, 0.656, 0], [x + 0.093, 0.656, 0], 0.567, iron, 10)
  for (const z of pair) {
    m.box([-0.419, 0.599, z * 0.631], [0.486, 0.47, 0.039], iron).rod(
      [-0.58, 1.099, z * 0.387],
      [-0.58, 1.48, z * 0.387],
      0.098,
      steel
    )
    for (let x = -0.61; x < -0.2; x += 0.129) m.box([x, 0.601, z * 0.659], [0.035, 0.42, 0.022], steel)
  }
  return m
}

function cutter() {
  const m = new Model()
    .box([0, 0.197, 0], [0.896, 0.343, 0.726], steel)
    .box([-0.134, 0.42, 0], [0.598, 0.274, 0.628], amber)
    .box([-0.172, 0.572, 0], [0.428, 0.084, 0.491], white)
    .rod([0.201, 0.207, -0.378], [0.201, 0.207, 0.378], 0.15, iron)
  for (const side of pair) {
    m.box([-0.05, 0.181, side * 0.396], [0.974, 0.322, 0.189], black).box(
      [0.179, 0.432, 0.26 * side],
      [0.063, 0.113, 0.138],
      light
    )
    for (const x of [-0.343, -0.052, 0.244])
      m.rod([x, 0.176, 0.426 * side], [x, 0.176, 0.504 * side], 0.11, steel)
  }
  const bit = new Model().rod([0, 0, -0.435], [0, 0, 0.435], 0.241, orange, 10)
  for (let i = 0; i < 8; i++)
    bit.box(
      [0.239 * Math.sin(i * 0.7854), 0.239 * Math.cos(i * 0.7854), 0],
      [0.104, 0.092, 0.927],
      white,
      [0, 0, -45 * i]
    )
  return [
    m.node('cutter', 'Vehicles / roadheader', [0, -2, 0]),
    bit.node('drum', 'Vehicles / rotary pick', [0, -3, 0]),
  ]
}

function seam(id, cell) {
  const base = new Model()
    .rod([0, -0.186, 0], [0, 0.518, 0], 1.067, iron, 8, 0.995)
    .rod([0, 0.518, 0], [0, 0.562, 0], 1.019, '5d3828', 8, 0.951)
    .rod([0, 0.562, 0], [0, 0.686, 0], 0.943, '34394a', 8, 0.829)
  const m = new Model()
  for (let i = 0; i < 9; i++) {
    const x = 0.577 * Math.cos(i * 0.7),
      z = 0.581 * Math.sin(i * 0.7),
      y = 0.953 + i * 0.083
    const toe = [x * 1.32, y, z * 1.32]
    base.rod(
      [x, 0.548, z],
      [x * 1.239, 0.686 + 0.178 * Math.cos(i), z * 1.231],
      0.25,
      i % 2 ? '38404c' : '2d333f',
      5,
      0.173
    )
    m.rod([x, 0.493, z], toe, 0.28, i % 2 ? amber : rust, 5, 0.222).rod(
      toe,
      [x * 1.53, y + 0.309, z * 1.48],
      0.222,
      '+ffb547',
      5,
      0
    )
  }
  m.rod([0, 0.396, 0], [0.042, 1.909, -0.018], 0.359, amber, 6, 0.327).rod(
    [0.042, 1.909, -0.018],
    [0.104, 2.28, -0.069],
    0.327,
    '+ffb547',
    6,
    0
  )
  return [
    m.node(id, 'Terrain / Iron ' + id, at(cell)),
    base.node('socket' + id, 'Terrain / Iron ' + id + ' bed', at(cell)),
  ]
}

export function art() {
  const map = scenario(),
    wheel = axle(),
    ore = payload()
  const nodes = [
    apron(map),
    perimeter(),
    signs(),
    ...lift(),
    ...belt(),
    ...crusher(),
    ...depot(),
    ...station(),
    ...cutter(),
    ...tipper('H01', white, amber, wheel, ore),
    ...tipper('H02', white, '45bfb9', wheel, ore),
    ...tipper('H03', amber, white, wheel, ore),
    ...seam('A', map.a),
    ...seam('B', map.b),
  ]
  const genset = generator()
  const lamp = new Model()
    .box([-0.313, 1.148, 0], [0.152, 0.051, 0.745], ice)
    .rod([0.801, 0.656, 0], [0.826, 0.656, 0], 0.204, ice, 10)
  // Repeated models are collapsed into a single glTF in the Studio export.
  for (let i = 1; i <= 27; i++)
    nodes.push(
      genset.node('generator' + i, 'Yard / standby set ' + i, [0, -2.8, 0]),
      lamp.node('pilot' + i, 'Lighting / generator ' + i, [0, -2.8, 0])
    )
  const lights = [
    { type: 'directional', id: 'rim', color: '#6cb0ff', position: [-3, 6, -12], intensity: 1.27 },
    { type: 'point', id: 'cut', color: '#ffad55', position: [8.4, 2.2, -0.54], intensity: 6, range: 7 },
    { type: 'point', id: 'shaft', color: '#ffb05b', position: [-5, 2, 2], intensity: 20, range: 8 },
    { type: 'point', id: 'flux', color: '#42dfcf', position: [-8, 2, 4], intensity: 15, range: 6 },
    { type: 'point', id: 'bay', color: '#ffe297', position: [1.4, 2, -0.72], intensity: 12, range: 7 },
    { type: 'point', id: 'coast', color: '#2fffe7', position: [18, 3, -2], intensity: 80, range: 13 },
  ].map((l) => ({ name: 'Lighting / ' + l.id, target: [0, 0, 0], ...l }))
  const lens = {
    vignette: 0.43,
    filmic: true,
    warmth: 0.015,
    saturation: 1.015,
    contrast: 0.993,
    antialias: true,
    exposure: 0.035,
  }
  return { nodes, lights, lens, sun: 1.15, fill: 0.46, bloom: 0.32, occlusion: 1.6 }
}
