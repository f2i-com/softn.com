// The rider in winter clothes, and the snowboard with its bindings.
import { bone, bones, blend, clamp, cone, egg, join, joint, mirror, mixed, noise, part, pbr, plus, shapes, smooth } from '../../arcade/tools/figure.mjs'
import { linear, writeGltf } from '../../arcade/tools/gltf.mjs'
import { melt, within } from '../../arcade/tools/sculpt.mjs'
import { material, solid } from '../../arcade/tools/solid.mjs'

const red = linear('#c8242b'), cream = linear('#f1ede2'), navy = linear('#14233f'), black = linear('#121417'), yellow = linear('#f2b21b'), grey = linear('#3a4048')
const between = (v, a, b, w = 0.004) => smooth(a - w, a + w, v) * smooth(b + w, b - w, v)
/** Cloth hangs in folds that run around a limb where it bends. */
const fold = (x, y, z, much) => {
  const a = noise(x * 9 + 3, y * 21, z * 9) - 0.5, b = noise(x * 23, y * 47 + 5, z * 23) - 0.5
  return much * (Math.abs(a) * -1.5 + 0.3 + b * 0.45)
}

/** With a `coarse` of 2 its points are twice as far apart. */
export function rider(coarse = 1) {
  const sides = ['L', 'R'].map((s, i) => ({ s, m: i ? -1 : 1, hip: joint('leg' + s), knee: joint('knee' + s), ankle: joint('foot' + s), elbow: joint('elbow' + s), wrist: joint('hand' + s), arm: joint('arm' + s) }))
  const own = (group, names) => shapes[group].filter((p) => names.includes(bones[p.bone].name)), of = (x) => sides[x > 0 ? 0 : 1]
  const down = (x, y) => {
    const { elbow, wrist } = of(x), a = wrist.map((w, k) => w - elbow[k]), l = Math.hypot(...a)
    return ((x - wrist[0]) * a[0] + (y - wrist[1]) * a[1]) / l
  }

  // A jacket down to the seat, with a high collar.
  const collar = { bone: bone.neck, soft: 0.03, shape: cone([0, 1.46, -0.022], [0, 1.572, -0.004], 0.083, 0.079) }
  const coat = [...shapes.trunk, collar]
  const jacket = (d, x, y, z) => {
    const { elbow, arm } = of(x), bend = Math.exp(-((Math.hypot(x - elbow[0], y - elbow[1]) / 0.1) ** 2)), side = Math.abs(x)
    const loose = 0.021 + 0.012 * smooth(1.16, 0.84, y) * smooth(0.3, 0.2, side) + 0.006 * smooth(0.3, 0.4, side)
    let v = d - loose - fold(x, y, z, 0.013 + 0.012 * bend + 0.006 * smooth(1.2, 0.95, y)) * smooth(1.52, 1.44, y)
    // Seams: over the chest, down the front, around the upper arms.
    if (side < 0.24) v += 0.0045 * Math.exp(-(((y - 1.345 - side * 0.1) / 0.006) ** 2)) + 0.003 * Math.exp(-((x / 0.006) ** 2)) * smooth(0.02, 0.06, z)
    v += 0.004 * Math.exp(-(((side - arm[0] * Math.sign(arm[0]) - 0.115) / 0.006) ** 2))
    v = within(v, 0.815 + 0.012 * Math.cos(x * 9) - y, 0.012)
    v = within(v, down(x, y) + 0.008, 0.012)
    return within(v, y - 1.574 + z * 0.1, 0.01)
  }
  const jacketTone = (x, y, z) => {
    const side = Math.abs(x), sleeve = side - Math.abs(of(x).arm[0])
    let c = blend(red, black, 0.1 * noise(x * 40, y * 40, z * 40))
    // Navy shoulders over a cream band that goes on around the sleeves.
    const edge = 1.345 + side * 0.1
    if (sleeve < 0.1) c = blend(blend(c, cream, between(y, edge - 0.05, edge, 0.007)), navy, smooth(edge - 0.007, edge + 0.007, y))
    else c = blend(blend(c, navy, smooth(0.118, 0.112, sleeve)), cream, between(sleeve, 0.115, 0.165, 0.007))
    c = blend(c, black, 0.85 * Math.exp(-((x / 0.004) ** 2)) * smooth(0.05, 0.08, z) * smooth(1.56, 1.54, y))
    c = blend(c, black, smooth(-0.036, -0.03, down(x, y)) * smooth(0.3, 0.4, side))
    return c
  }

  // Wide trousers that fall over the boots.
  const legs = ({ s, knee, ankle }) => [...own('legs', ['leg' + s, 'knee' + s]), ...shapes.trunk.filter((p) => bones[p.bone].name === 'hips'),
    { bone: bone['knee' + s], soft: 0.05, shape: cone(plus(mixed(knee, ankle, 0.3), [0, 0, -0.01]), plus(ankle, [0, 0.045, -0.004]), 0.052, 0.068) }]
  // Each leg is a piece of its own, so that no cloth hangs between them.
  const trousers = ({ knee, m }) => (d, x, y, z) => {
    const bend = Math.exp(-(((y - knee[1]) / 0.12) ** 2)), low = smooth(0.34, 0.14, y)
    let v = d - 0.002 - 0.028 * smooth(0.95, 0.7, y) - fold(x, y, z, 0.013 + 0.013 * bend + 0.014 * low) * smooth(0.98, 0.86, y)
    v += 0.004 * Math.exp(-(((Math.abs(x) - Math.abs(knee[0]) - 0.03) / 0.005) ** 2)) * smooth(0.2, 0.4, y)
    v = within(v, 0.098 + 0.01 * Math.sin(z * 30) - y, 0.012)
    v = within(v, -x * m - 0.012 * smooth(0.84, 0.9, y), 0.01)
    return within(v, y - 0.97, 0.02)
  }
  const trouserTone = (x, y, z) => blend(blend(navy, black, 0.25 * noise(x * 50, y * 50, z * 50)), cream, 0.92 * between(Math.abs(x) - Math.abs(of(x).knee[0]), 0.052, 0.5, 0.003) * between(z, -0.022, 0.022, 0.007) * smooth(0.96, 0.9, y))

  const parts = [
    part({ list: coat, extra: jacket, box: [[-0.74, 0.77, -0.24], [0.74, 1.62, 0.24]], step: 0.0108 * coarse, colour: jacketTone, material: pbr('Cloth', 0.82) }),
    ...sides.map((side) => part({ list: legs(side), extra: trousers(side), box: side.m > 0 ? [[-0.04, 0.05, -0.24], [0.26, 1.0, 0.24]] : [[-0.26, 0.05, -0.24], [0.04, 1.0, 0.24]], step: 0.0108 * coarse, colour: trouserTone, material: pbr('Cloth', 0.82) })),
  ]
  for (const { s, m, ankle: a, wrist, elbow } of sides) {
    const at = (c) => (m > 0 ? c : mirror(c)), foot = bone['foot' + s]
    // Soft boots with a thick sole.
    const boot = [
      { bone: foot, soft: 0.03, shape: cone(plus(a, [0, -0.045, -0.036]), plus(a, at([0.004, -0.052, 0.122])), 0.052, 0.049) },
      { bone: foot, soft: 0.05, shape: cone(plus(a, [0, -0.02, -0.012]), plus(a, [0, 0.03, -0.012]), 0.058, 0.061) },
      { bone: bone['knee' + s], soft: 0.03, shape: cone(plus(a, [0, 0.03, -0.012]), plus(a, [0, 0.17, -0.02]), 0.061, 0.066) },
    ]
    const sole = a[1] - 0.1
    parts.push(part({
      list: boot, box: [[a[0] - 0.09, sole - 0.02, a[2] - 0.13], [a[0] + 0.09, a[1] + 0.2, a[2] + 0.21]], step: 0.0088 * coarse,
      extra: (d, x, y, z) => within(within(d - 0.004 * Math.exp(-(((y - sole - 0.03) / 0.008) ** 2)) + 0.004 * Math.exp(-(((y - a[1] + 0.012) / 0.006) ** 2)), sole - y, 0.01), y - a[1] - 0.15 - z * 0.05, 0.012),
      colour: (x, y, z) => (y < sole + 0.032 ? blend(cream, grey, 0.35) : blend(blend(black, grey, 0.35 * noise(x * 60, y * 60, z * 60)), red, between(y, a[1] + 0.055, a[1] + 0.075, 0.002))), material: pbr('Leather', 0.55),
    }))
    const hand = shapes.hands.filter((p) => ['hand' + s, 'elbow' + s].includes(bones[p.bone].name))
    const cuff = { bone: bone['elbow' + s], soft: 0.03, shape: cone(mixed(elbow, wrist, 0.72), mixed(elbow, wrist, 1.02), 0.05, 0.036) }
    parts.push(part({
      list: [...hand, cuff], box: [plus(wrist, [m > 0 ? -0.1 : -0.21, -0.2, -0.11]), plus(wrist, [m > 0 ? 0.21 : 0.1, 0.12, 0.12])], step: 0.0076 * coarse, extra: (d, x, y) => within(d - 0.0095, -down(x, y) - 0.075, 0.01),
      colour: (x, y, z) => (down(x, y) < -0.02 ? blend(red, black, 0.2) : blend(black, grey, 0.5 * noise(x * 70, y * 70, z * 70))), material: pbr('Leather', 0.55),
    }))
  }

  // The face is warm behind a neck tube that reaches over the nose.
  const tube = [...shapes.head, { bone: bone.head, soft: 0.05, shape: egg([0, 1.61, 0.03], [0.07, 0.07, 0.072]) }]
  parts.push(part({
    list: tube, box: [[-0.115, 1.5, -0.12], [0.115, 1.7, 0.15]], step: 0.0072 * coarse, extra: (d, x, y, z) => within(d - 0.007 - fold(x * 1.4, y * 1.6, z * 1.4, 0.007), y - 1.668 - z * 0.1, 0.01),
    colour: (x, y, z) => blend(yellow, linear('#8a5a10'), 0.25 * noise(x * 60, y * 90, z * 60)), material: pbr('Cloth', 0.82),
  }))
  parts.push(part({ list: shapes.head, box: [[-0.09, 1.62, -0.05], [0.09, 1.75, 0.13]], step: 0.009 * coarse, extra: (d, x, y) => within(d, 1.645 - y, 0.004), colour: () => linear('#b67a55'), material: pbr('Cloth', 0.82) }))
  const top = [{ bone: bone.head, soft: 0.02, shape: egg([0, 1.712, -0.016], [0.106, 0.114, 0.129]) }]
  const strap = (y, z) => between(y, 1.673 + z * -0.1, 1.703 + z * -0.1, 0.002) * smooth(0.062, 0.056, z)
  const helmet = (d, x, y, z) => {
    let v = melt(d, egg([0, 1.638, -0.02], [0.098, 0.075, 0.09])(x, y, z), 0.05)
    // Open for the face, and cut off over the collar.
    v = within(v, -Math.max(y - 1.722 + x * x * 1.6, 0.026 - z), 0.01)
    v = within(v, 1.612 + 0.25 * (z + 0.03) ** 2 - y, 0.012)
    // Slots let the heat out.
    for (const side of [0.034, -0.034]) v = Math.max(v, 0.0105 - Math.hypot((x - side) * 1.35, Math.max(0, Math.abs(z + 0.02) - 0.03), Math.min(0, y - 1.79)))
    v -= 0.0035 * strap(y, z)
    return v
  }
  const front = [{ bone: bone.head, soft: 0.01, shape: egg([0, 1.689, 0.052], [0.092, 0.05, 0.07]) }]
  parts.push(
    part({ list: top, box: [[-0.13, 1.57, -0.17], [0.13, 1.85, 0.14]], step: 0.0062 * coarse, extra: helmet, colour: (x, y, z) => (strap(y, z) > 0.5 ? black : blend(blend(cream, red, between(Math.abs(x), 0.014, 0.024, 0.0015) * smooth(1.7, 1.72, y)), black, smooth(1.632, 1.628, y))), material: pbr('Shell', 0.34, 1, 0.1) }),
    part({ list: front, box: [[-0.11, 1.62, 0.0], [0.11, 1.76, 0.14]], step: 0.0056 * coarse, extra: (d, x, y, z) => within(d, 0.032 - z, 0.006), colour: () => black, material: pbr('Leather', 0.55) }),
  )
  // The lens is a mirror in warm colours.
  const lens = (d, x, y, z) => within(within(d, Math.hypot(x / 0.083, (y - 1.69) / 0.0375) * 0.04 - 0.04, 0.003), 0.05 - z, 0.003)
  parts.push(part({ list: [{ bone: bone.head, soft: 0.01, shape: egg([0, 1.689, 0.0535], [0.094, 0.055, 0.0725]) }], box: [[-0.1, 1.63, 0.03], [0.1, 1.75, 0.14]], step: 0.005 * coarse, extra: lens, colour: (x, y) => blend(linear('#ff8a1f'), linear('#b01f5c'), clamp((y - 1.66) / 0.06)), material: { name: 'Lens', pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 0.85, roughnessFactor: 0.12 } } }))
  return writeGltf(join(parts), bones)
}

/** How far a foot is from the middle of the board, and the way its toes point. */
export const stance = { rear: { z: -0.265, turn: 96 }, front: { z: 0.255, turn: 74 } }
/** A board with two like ends, 1.58 m long. The nose points to +Z and the toes to +X. */
export function board() {
  const s = solid(), long = 1.58, across = 16, half = long / 2, base = material('Base', { rough: 0.3, coat: 0.9, coatRough: 0.12 }), steel = material('Edge', { rough: 0.3, metal: 0.9 }), plastic = material('Binding', { rough: 0.5 })
  const wide = (z) => {
    const a = Math.abs(z), tip = 0.6
    if (a < tip) return 0.124 + 0.022 * (a / tip) ** 2
    return 0.146 * Math.sqrt(Math.max(0, 1 - ((a - tip) / (half - tip)) ** 2.5))
  }
  const lift = (z) => {
    const a = Math.abs(z)
    return a < 0.56 ? 0.004 * (1 - (a / 0.56) ** 2) : 0.105 * ((a - 0.56) / (half - 0.56)) ** 1.9
  }
  // Rows stand closer together where the ends are round.
  const spread = (v) => half * Math.sign(v * 2 - 1) * (1 - (1 - Math.abs(v * 2 - 1)) ** 1.45)
  // The paint has slanted bars. Rows run along them, with one on each side of every line of paint.
  const slant = 0.85, bars = { top: [-0.5, -0.47, -0.44, -0.34, 0.3, 0.335, 0.5], base: [-0.5, -0.3, -0.05, 0.05, 0.3, 0.5] }
  const rows = (cuts) => [...Array.from({ length: 73 }, (_, i) => spread(i / 72)), ...cuts.flatMap((c) => [c - 0.0004, c + 0.0004])].sort((a, b) => a - b)
  const at = (up, list) => (u, v) => {
    const d = list[Math.round(v * (list.length - 1))], k = slant * smooth(0.76, 0.52, Math.abs(d))
    let x = 0
    for (let i = 0; i < 12; i++) x = (u * 2 - 1) * Math.max(0.0005, wide(clamp(d + k * x, -half, half)))
    const z = clamp(d + k * x, -half, half)
    return [x * -up, lift(z) + (up > 0 ? 0.0115 : 0), z]
  }
  const paintTop = ([x, , z]) => {
    // Broad slanted bars, as on an old ski poster.
    const d = z + x * slant
    return d > 0.5 ? yellow : d > 0.335 ? red : d > 0.3 ? cream : d > -0.34 ? navy : d > -0.44 ? yellow : d > -0.47 ? cream : d > -0.5 ? navy : red
  }
  const paintBase = ([x, , z]) => {
    const d = Math.abs(z - x * slant)
    return d > 0.5 ? navy : d > 0.3 ? yellow : d > 0.05 ? red : cream
  }
  // A normal is worked out from the shape without its thickness.
  const upright = (up) => (u, v, [, , z]) => {
    const e = 0.004, tilt = (lift(Math.min(half, z + e)) - lift(Math.max(-half, z - e))) / (2 * e), l = Math.hypot(1, tilt)
    return [0, up / l, (-up * tilt) / l]
  }
  for (const [up, paint, list] of [[1, paintTop, rows(bars.top)], [-1, paintBase, rows(bars.base)]]) s.sheet(base, paint, across, list.length - 1, at(up, list), upright(up))
  const rim = []
  for (const side of [1, -1]) for (let i = 0; i < 90; i++) {
    const z = spread(i / 90) * side
    rim.push([side * Math.max(0.0005, wide(z)), lift(z) + 0.0055, z])
  }
  s.tube(steel, '#aeb4ba', rim, 0.0062, 8, true)
  for (const { z, turn } of [stance.rear, stance.front]) s.at([0, 0.0145, z], (q) => {
    // Made for toes along +Z, and then turned.
    const dark = '#1b1e22'
    q.at([0, 0.008, 0.012], (g) => g.box(plastic, dark, [0.112, 0.018, 0.25], 0.007))
    for (const m of [1, -1]) q.at([m * 0.06, 0.034, -0.01], (g) => g.box(plastic, dark, [0.009, 0.06, 0.19], 0.004), [0, 0, m * -5])
    // The highback stands behind the heel.
    q.sheet(plastic, dark, 14, 14, (u, v) => {
      const a = (u - 0.5) * 2.5 * (1 - 0.18 * v), r = 0.078 - 0.006 * v
      return [Math.sin(a) * r * -1, 0.02 + v * 0.235 * (1 - 0.25 * Math.abs(u - 0.5) ** 2 * 4), -0.026 - Math.cos(a) * r - v * -0.03]
    })
    q.sheet(plastic, dark, 14, 14, (u, v) => {
      const a = (0.5 - u) * 2.5 * (1 - 0.18 * v), r = 0.084 - 0.006 * v
      return [Math.sin(a) * r * -1, 0.02 + v * 0.235 * (1 - 0.25 * Math.abs(u - 0.5) ** 2 * 4), -0.026 - Math.cos(a) * r - v * -0.03]
    })
    // Two straps over the boot.
    for (const [from, high, r, colour] of [[0.03, 0.112, 0.013, red], [0.115, 0.085, 0.011, black]]) {
      const line = Array.from({ length: 13 }, (_, i) => {
        const a = (i / 12) * Math.PI
        return [Math.cos(a) * 0.063, 0.03 + Math.sin(a) ** 0.7 * (high - 0.03), from + Math.sin(a) * 0.012]
      })
      for (const w of [-1, 0, 1]) q.tube(plastic, colour, line.map(([x, y, k]) => [x, y, k + w * r]), 0.0072, 6)
    }
    for (const m of [1, -1]) q.at([m * 0.066, 0.06, 0.03], (g) => g.box(plastic, '#c9ccd0', [0.012, 0.024, 0.036], 0.003))
  }, [0, turn, 0])
  return s.gltf()
}
