// The courier: leather jacket with a collar of wool, breeches, tall boots, a cap with goggles, and a satchel.
import { bone, bones, blend, cone, egg, eyes, join, joint, mirror, mixed, noise, part, pbr, plus, shapes, smooth } from '../../arcade/tools/figure.mjs'
import { linear, writeGltf } from '../../arcade/tools/gltf.mjs'
import { box3, melt, within } from '../../arcade/tools/sculpt.mjs'

const leather = linear('#7d4a26'), worn = linear('#a56a3a'), dark = linear('#24170f'), wool = linear('#e2d2b0'), khaki = linear('#8d7c58'), boots = linear('#3a2114'), brass = linear('#c79a4a'), black = linear('#14110f'), canvas = linear('#6d6a45')
const between = (v, a, b, w = 0.004) => smooth(a - w, a + w, v) * smooth(b + w, b - w, v)
/** Folds that run around a limb where it bends. */
const fold = (x, y, z, much) => {
  const a = noise(x * 10 + 3, y * 23, z * 10) - 0.5, b = noise(x * 25, y * 51 + 5, z * 25) - 0.5
  return much * (Math.abs(a) * -1.5 + 0.3 + b * 0.4)
}
export function courier() {
  const sides = ['L', 'R'].map((s, i) => ({ s, m: i ? -1 : 1, hip: joint('leg' + s), knee: joint('knee' + s), ankle: joint('foot' + s), elbow: joint('elbow' + s), wrist: joint('hand' + s), arm: joint('arm' + s) }))
  const own = (group, names) => shapes[group].filter((p) => names.includes(bones[p.bone].name)), of = (x) => sides[x > 0 ? 0 : 1]
  const down = (x, y) => {
    const { elbow, wrist } = of(x), a = wrist.map((w, k) => w - elbow[k]), l = Math.hypot(...a)
    return ((x - wrist[0]) * a[0] + (y - wrist[1]) * a[1]) / l
  }
  const parts = [], add = (more) => parts.push(part(more)), hide = pbr('Leather', 0.5, 0.25, 0.4), cloth = pbr('Cloth', 0.86)
  // The jacket ends at the hips with a knitted band.
  add({
    list: shapes.trunk, box: [[-0.74, 0.84, -0.22], [0.74, 1.54, 0.22]], step: 0.0098, material: hide,
    extra(d, x, y, z) {
      const { elbow, arm } = of(x), bend = Math.exp(-((Math.hypot(x - elbow[0], y - elbow[1]) / 0.1) ** 2)), side = Math.abs(x), low = smooth(1.02, 0.94, y) * smooth(0.3, 0.2, side)
      let v = d - 0.018 - 0.016 * smooth(1.16, 1.0, y) * smooth(0.3, 0.2, side) - 0.005 * smooth(0.3, 0.42, side) + 0.013 * low - fold(x, y, z, 0.011 + 0.012 * bend + 0.007 * smooth(1.2, 1.0, y)) * smooth(1.5, 1.42, y)
      if (side < 0.26) v += 0.004 * Math.exp(-(((y - 1.36 - side * 0.12) / 0.006) ** 2)) + 0.003 * Math.exp(-((x / 0.005) ** 2)) * smooth(0.02, 0.06, z)
      v += 0.004 * Math.exp(-(((side - Math.abs(arm[0]) - 0.02) / 0.006) ** 2)) + 0.0025 * low * Math.sin(Math.atan2(z, x) * 60)
      // Pockets on the chest.
      v -= 0.006 * between(side, 0.055, 0.125, 0.004) * between(y, 1.21, 1.31, 0.004) * smooth(0.02, 0.05, z)
      v = within(v, 0.905 - y, 0.012)
      v = within(v, down(x, y) + 0.01, 0.01)
      return within(v, y - 1.5 + z * 0.12, 0.012)
    },
    colour(x, y, z) {
      const side = Math.abs(x), rub = noise(x * 34, y * 34, z * 34), c = blend(blend(leather, dark, 0.28 * noise(x * 11, y * 11 + 9, z * 11)), worn, 0.1 + smooth(0.55, 0.95, rub) * 0.22)
      const knit = Math.max(smooth(0.965, 0.955, y) * smooth(0.3, 0.2, side), smooth(-0.055, -0.048, down(x, y)) * smooth(0.3, 0.4, side))
      return blend(blend(c, brass, 0.8 * Math.exp(-((x / 0.0045) ** 2)) * smooth(0.05, 0.08, z) * smooth(1.46, 1.44, y)), linear('#3b2417'), knit)
    },
  })
  // Wool around the neck.
  add({
    list: [{ bone: bone.neck, soft: 0.03, shape: cone([0, 1.47, -0.03], [0, 1.53, -0.022], 0.1, 0.102) }], box: [[-0.15, 1.42, -0.17], [0.15, 1.6, 0.13]], step: 0.0088, material: pbr('Wool', 0.98),
    extra: (d, x, y, z) => within(within(d - 0.012 * noise(x * 62, y * 62, z * 62), y - 1.555 + Math.max(0, z) * 0.75, 0.02), Math.max(-(y - 1.44), 0.052 - Math.hypot(x, z - 0.012)), 0.014),
    colour: (x, y, z) => blend(wool, linear('#a58f66'), 0.6 * noise(x * 60, y * 60, z * 60)),
  })
  for (const { s, m, hip, knee, ankle, elbow, wrist } of sides) {
    const at = (c) => (m > 0 ? c : mirror(c))
    // Breeches are wide over the thigh and go into the boots.
    add({
      list: [...own('legs', ['leg' + s, 'knee' + s]), ...shapes.trunk.filter((p) => bones[p.bone].name === 'hips'), { bone: bone['leg' + s], soft: 0.06, shape: egg(plus(mixed(hip, knee, 0.45), at([0.035, 0, 0])), [0.085, 0.17, 0.09]) }],
      box: m > 0 ? [[-0.04, 0.3, -0.2], [0.27, 1.0, 0.2]] : [[-0.27, 0.3, -0.2], [0.04, 1.0, 0.2]], step: 0.0105, material: cloth,
      extra(d, x, y, z) {
        let v = d - 0.006 - 0.012 * smooth(0.9, 0.75, y) * smooth(0.5, 0.62, y) - fold(x, y, z, 0.012 + 0.01 * Math.exp(-(((y - knee[1]) / 0.1) ** 2))) * smooth(0.98, 0.88, y)
        v = within(v + 0.03 * smooth(knee[1] - 0.045, knee[1] - 0.075, y), 0.36 - y, 0.01)
        v = within(v, -x * m - 0.012 * smooth(0.84, 0.9, y), 0.01)
        return within(v, y - 0.96, 0.02)
      },
      colour: (x, y, z) => blend(khaki, linear('#5c4f36'), 0.7 * noise(x * 48, y * 48, z * 48)),
    })
    // Boots up to the knee.
    const foot = bone['foot' + s], sole = ankle[1] - 0.1
    add({
      list: [
        { bone: foot, soft: 0.03, shape: cone(plus(ankle, [0, -0.05, -0.036]), plus(ankle, at([0.004, -0.056, 0.128])), 0.045, 0.043) },
        { bone: foot, soft: 0.04, shape: cone(plus(ankle, [0, -0.02, -0.012]), plus(ankle, [0, 0.02, -0.012]), 0.05, 0.05) },
        { bone: bone['knee' + s], soft: 0.03, shape: cone(plus(ankle, [0, 0.02, -0.012]), plus(mixed(ankle, knee, 0.62), [0, 0, -0.018]), 0.049, 0.066) },
        { bone: bone['knee' + s], soft: 0.03, shape: cone(plus(mixed(ankle, knee, 0.62), [0, 0, -0.018]), plus(mixed(ankle, knee, 0.88), [0, 0, -0.008]), 0.066, 0.063) },
      ],
      box: [[ankle[0] - 0.1, sole - 0.02, ankle[2] - 0.13], [ankle[0] + 0.1, knee[1] + 0.02, ankle[2] + 0.22]], step: 0.0088, material: pbr('Boot', 0.38, 0.5, 0.25),
      extra: (d, x, y, z) => within(within(d - fold(x * 1.2, y, z * 1.2, 0.007 * Math.exp(-(((y - ankle[1] - 0.05) / 0.07) ** 2))) - 0.004 * between(y, knee[1] - 0.075, knee[1] - 0.05, 0.003) + 0.004 * Math.exp(-(((y - sole - 0.028) / 0.006) ** 2)), sole - y, 0.008), y - knee[1] + 0.045, 0.008),
      colour: (x, y, z) => (y < sole + 0.026 ? black : blend(blend(boots, black, 0.5 * noise(x * 20, y * 20, z * 20)), worn, 0.25 * smooth(0.65, 0.85, noise(x * 50, y * 50, z * 50)))),
    })
    // Gloves with a cuff.
    const hand = shapes.hands.filter((p) => ['hand' + s, 'elbow' + s].includes(bones[p.bone].name)), cuff = { bone: bone['elbow' + s], soft: 0.03, shape: cone(mixed(elbow, wrist, 0.8), mixed(elbow, wrist, 1.02), 0.043, 0.033) }
    add({
      list: [...hand, cuff], box: [plus(wrist, [m > 0 ? -0.1 : -0.21, -0.2, -0.11]), plus(wrist, [m > 0 ? 0.21 : 0.1, 0.12, 0.12])], step: 0.0074, material: hide,
      extra: (d, x, y) => within(d - 0.0065, -down(x, y) - 0.055, 0.01), colour: (x, y, z) => blend(linear('#8a5a30'), dark, 0.5 * noise(x * 40, y * 40, z * 40)),
    })
  }
  // The face.
  const tone = linear('#b67a55'), deep = linear('#8d5335'), lips = linear('#9d5548')
  add({
    list: shapes.head, box: [[-0.105, 1.45, -0.13], [0.105, 1.8, 0.14]], step: 0.0052, material: pbr('Skin', 0.52, 0.3, 0.35),
    extra(d, x, y, z) {
      for (const e of eyes) d = Math.max(d, 0.0128 - Math.hypot((x - e[0]) * 0.88, (y - e[1] + 0.12 * Math.abs(x)) * 2.35, z - e[2] - 0.006))
      return d
    },
    colour(x, y, z) {
      const cheek = Math.exp(-(((Math.abs(x) - 0.042) / 0.022) ** 2 + ((y - 1.648) / 0.022) ** 2)) * smooth(0.03, 0.06, z), mouth = Math.exp(-(((y - 1.616) / 0.0075) ** 2 + (x / 0.021) ** 2)) * smooth(0.06, 0.08, z)
      let c = blend(tone, deep, 0.35 * noise(x * 30, y * 30, z * 30) + 0.3 * cheek)
      c = blend(c, lips, 0.6 * mouth)
      const brow = Math.exp(-(((y - 1.6975 + (Math.abs(x) - 0.03) ** 2 * 7) / 0.0045) ** 2)) * smooth(0.008, 0.014, Math.abs(x)) * smooth(0.053, 0.045, Math.abs(x))
      return z > 0.05 ? blend(c, dark, 0.85 * brow) : c
    },
  })
  for (const e of eyes) {
    const positions = [], normals = [], colors = [], index = [], joints = [], weights = [], rows = 12, r = 0.0118
    for (let j = 0; j <= rows; j++) for (let i = 0; i <= rows; i++) {
      const a = (j / rows) * 1.6, b = (i / rows) * Math.PI * 2, n = [Math.sin(a) * Math.cos(b), Math.sin(a) * Math.sin(b), Math.cos(a)]
      positions.push(...n.map((v, k) => e[k] + v * r))
      normals.push(...n)
      colors.push(...(a < 0.17 ? [0.004, 0.004, 0.004] : a < 0.42 ? linear('#3f5a4a') : linear('#d8d2c8')), 1)
      joints.push(bone.head, 0, 0, 0)
      weights.push(1, 0, 0, 0)
      if (i < rows && j < rows) {
        const p = j * (rows + 1) + i
        index.push(p, p + rows + 1, p + 1, p + 1, p + rows + 1, p + rows + 2)
      }
    }
    parts.push({ positions, normals, colors, index, joints, weights, material: pbr('Eye', 0.12) })
  }
  // A cap over the ears, with goggles pushed up.
  const strap = (y, z) => between(y, 1.724 + z * 0.22, 1.746 + z * 0.22, 0.002)
  add({
    list: [{ bone: bone.head, soft: 0.02, shape: egg([0, 1.695, -0.014], [0.0885, 0.1, 0.108]) }], box: [[-0.12, 1.54, -0.15], [0.12, 1.83, 0.13]], step: 0.0062, material: hide,
    extra(d, x, y, z) {
      let v = melt(d, egg([0, 1.625, -0.018], [0.087, 0.06, 0.07])(x, y, z), 0.05)
      // Open for the face.
      v = within(v, -Math.max(y - 1.716 + x * x * 2, 0.012 - z), 0.008)
      v = within(v, 1.572 + 0.5 * Math.max(0, z + 0.02) - y, 0.01)
      v += 0.0028 * Math.exp(-((x / 0.004) ** 2)) + 0.0025 * Math.exp(-(((Math.abs(x) - 0.052) / 0.004) ** 2)) * smooth(1.7, 1.72, y)
      return v - 0.004 * strap(y, z)
    },
    colour: (x, y, z) => (strap(y, z) > 0.5 ? black : blend(blend(leather, dark, 0.5 * noise(x * 16, y * 16, z * 16)), worn, 0.4 * smooth(0.62, 0.85, noise(x * 42, y * 42, z * 42)))),
  })
  for (const m of [1, -1]) {
    const c = [m * 0.036, 1.757, 0.078], n = [m * 0.28, 0.42, 0.86], along = (x, y, z) => (x - c[0]) * n[0] + (y - c[1]) * n[1] + (z - c[2]) * n[2], off = (x, y, z) => { const a = along(x, y, z); return Math.hypot(x - c[0] - n[0] * a, y - c[1] - n[1] * a, z - c[2] - n[2] * a) }
    const ring = { bone: bone.head, soft: 0.004, shape: (x, y, z) => Math.hypot(off(x, y, z) - 0.029, along(x, y, z) * 0.45) - 0.0068 }, lens = { bone: bone.head, soft: 0.004, shape: (x, y, z) => Math.max(off(x, y, z) - 0.028, Math.abs(along(x, y, z) - 0.004 + off(x, y, z) ** 2 * 5) - 0.003) }
    const room = [c.map((v) => v - 0.045), c.map((v) => v + 0.045)]
    add({ list: [ring], box: room, step: 0.0042, colour: () => brass, material: { name: 'Brass', pbrMetallicRoughness: { baseColorFactor: [1, 1, 1, 1], metallicFactor: 1, roughnessFactor: 0.28 } } })
    add({ list: [lens], box: room, step: 0.0042, colour: () => linear('#2c4a4e'), material: pbr('Lens', 0.06, 1, 0.03) })
  }
  // The satchel hangs at the right hip, its strap goes over the left shoulder.
  const bag = [-0.245, 0.9, -0.02]
  add({
    list: [{ bone: bone.hips, soft: 0.01, shape: box3(bag, [0.045, 0.105, 0.14], 0.02) }], box: [[-0.32, 0.77, -0.19], [-0.17, 1.04, 0.15]], step: 0.0082, material: cloth,
    extra: (d, x, y, z) => d - 0.004 * smooth(0.0, 0.01, y - 0.885 + 2.2 * (z + 0.02) ** 2) - 0.003 * noise(x * 20, y * 20, z * 20), colour: (x, y, z) => (Math.abs(Math.abs(z + 0.02) - 0.07) < 0.011 ? leather : y > 0.885 - 2.2 * (z + 0.02) ** 2 ? canvas : blend(canvas, dark, 0.3)),
  })
  const strapLine = Array.from({ length: 25 }, (_, i) => {
    const t = i / 24, a = t * 2 * Math.PI, x = 0.19 * Math.cos(a) * -1, z = 0.128 * Math.sin(a) - 0.004
    return [x + 0.0, 1.2 + (x + 0.02) * 1.3, z * (1 + 0.12 * Math.sin(a) ** 2)]
  })
  const list = strapLine.slice(0, -1).map((a, i) => ({ bone: a[1] > 1.13 ? bone.chest : bone.hips, soft: 0.006, shape: cone(a, strapLine[i + 1], 0.0125, 0.0125) }))
  add({ list, box: [[-0.25, 0.83, -0.18], [0.25, 1.54, 0.18]], step: 0.0098, colour: (x, y, z) => blend(leather, dark, 0.4 * noise(x * 30, y * 30, z * 30)), material: hide })
  return writeGltf(join(parts), bones)
}
