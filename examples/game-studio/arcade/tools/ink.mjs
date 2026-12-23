// Pictures from plain shapes. Each shape is a distance to its edge, below zero inside, so edges are smooth at any size.
const mix = (a, b, t) => a + (b - a) * t
export const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
export const circle = (x, y, r) => Object.assign((px, py) => Math.hypot(px - x, py - y) - r, { box: [x - r, y - r, x + r, y + r] })
/** A line with round ends through points, thick as `r`. */
export function line(points, r, closed = false) {
  const list = closed ? [...points, points[0]] : points, xs = points.map((p) => p[0]), ys = points.map((p) => p[1])
  return Object.assign((x, y) => {
    let best = 1e9
    for (let i = 0; i + 1 < list.length || i === 0; i++) {
      const [ax, ay] = list[i], [bx, by] = list[i + 1] ?? list[i], dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy, t = l ? Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / l)) : 0, ex = x - ax - dx * t, ey = y - ay - dy * t, d = ex * ex + ey * ey
      if (d < best) best = d
    }
    return Math.sqrt(best) - r
  }, { box: [Math.min(...xs) - r, Math.min(...ys) - r, Math.max(...xs) + r, Math.max(...ys) + r] })
}
export function area(points, round = 0) {
  const n = points.length, edge = line(points, 0, true)
  return Object.assign((x, y) => {
    let inside = false
    for (let i = 0, j = n - 1; i < n; j = i++) {
      const [ax, ay] = points[i], [bx, by] = points[j]
      if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside
    }
    return (inside ? -1 : 1) * edge(x, y) - round
  }, { box: [edge.box[0] - round, edge.box[1] - round, edge.box[2] + round, edge.box[3] + round] })
}
/** Only the edge of a shape, `r` to each side. */
export const rim = (shape, r) => Object.assign((x, y) => Math.abs(shape(x, y)) - r, { box: shape.box.map((v, i) => v + (i < 2 ? -r : r)) })
export const both = (a, b) => Object.assign((x, y) => Math.max(a(x, y), b(x, y)), { box: a.box })
export const without = (a, b) => Object.assign((x, y) => Math.max(a(x, y), -b(x, y)), { box: a.box })

// Letters of straight strokes with cut corners, on a grid of four by six.
const strokes = {
  A: '06 02 20 42 46|04 44', B: '00 06 36 45 44 33 03|33 42 41 30 00', C: '41 30 10 01 05 16 36 45', D: '00 06 26 44 42 20 00', E: '40 00 06 46|03 33', F: '40 00 06|03 33', G: '41 30 10 01 05 16 36 45 43 23', H: '00 06|40 46|03 43', I: '00 06', J: '40 45 36 16 05', K: '00 06|40 03 46', L: '00 06 46', M: '06 00 23 40 46', N: '06 00 46 40', O: '10 30 41 45 36 16 05 01 10', P: '06 00 30 41 42 33 03', Q: '10 30 41 45 36 16 05 01 10|24 46', R: '06 00 30 41 42 33 03|23 46', S: '41 30 10 01 02 13 33 44 45 36 16 05', T: '00 40|20 26', U: '00 05 16 36 45 40', V: '00 26 40', W: '00 16 23 36 40', X: '00 46|40 06', Y: '00 23 40|23 26', Z: '00 40 06 46',
  0: '10 30 41 45 36 16 05 01 10', 1: '01 20 26', 2: '01 10 30 41 42 06 46', 3: '01 10 30 41 42 33 44 45 36 16 05|13 33', 4: '36 30 04 44', 5: '40 00 03 33 44 45 36 06', 6: '41 30 10 01 05 16 36 45 44 33 03', 7: '00 40 16', 8: '13 02 01 10 30 41 42 33 13 04 05 16 36 45 44 33', 9: '05 16 36 45 41 30 10 01 02 13 43', '+': '21 25|03 43', '-': '03 43', '!': '00 04|06 06',
}
/** The strokes of words as lists of [x, y], one high, with their middle at 0. */
export function writing(text, gap = 1.7) {
  const out = []
  let at = 0
  for (const letter of text) {
    for (const path of strokes[letter]?.split('|') ?? []) out.push(path.split(' ').map((p) => [at + +p[0], 3 - +p[1]]))
    at += (widths[letter] ?? 4) + gap
  }
  return out.map((path) => path.map(([x, y]) => [(x - (at - gap) / 2) / 6, y / 6]))
}
const widths = { I: 0, 1: 2, '!': 0, ' ': 2 }
/** Words as one shape, with their middle at (x, y). `size` is the height, `fat` the thickness of a stroke. */
export function words(text, x, y, size, { fat = 0.13, gap = 1.7, turn = 0, wide = 1 } = {}) {
  const s = size / 6, glyphs = [], c = Math.cos((turn * Math.PI) / 180), q = Math.sin((turn * Math.PI) / 180)
  let at = 0
  for (const letter of text) {
    if (letter !== ' ') glyphs.push([letter, at])
    at += (widths[letter] ?? 4) + gap
  }
  const all = at - gap, lines = glyphs.flatMap(([letter, left]) => strokes[letter].split('|').map((path) => line(path.split(' ').map((p) => {
    const u = (left + +p[0] - all / 2) * s * wide, v = (+p[1] - 3) * s
    return [x + u * c - v * q, y + u * q + v * c]
  }), size * fat * 0.5)))
  const box = [0, 1, 2, 3].map((k) => Math[k < 2 ? 'min' : 'max'](...lines.map((l) => l.box[k])))
  return Object.assign((px, py) => {
    let best = 1e9
    for (const l of lines) if (px > l.box[0] - 0.2 && px < l.box[2] + 0.2 && py > l.box[1] - 0.2 && py < l.box[3] + 0.2) best = Math.min(best, l(px, py))
    return best
  }, { box, wide: all * s * wide })
}
/** A picture of `wide` by `high` points that shows the box [x0, y0, x1, y1]. */
export function picture(wide, high, [x0, y0, x1, y1]) {
  const rgba = new Uint8Array(wide * high * 4).fill(255), dx = (x1 - x0) / wide, dy = (y1 - y0) / high, soft = Math.max(dx, dy) * 0.75
  const each = (box, more, f) => {
    const i0 = Math.max(0, Math.floor((box[0] - more - x0) / dx)), i1 = Math.min(wide - 1, Math.ceil((box[2] + more - x0) / dx)), j0 = Math.max(0, Math.floor((box[1] - more - y0) / dy)), j1 = Math.min(high - 1, Math.ceil((box[3] + more - y0) / dy))
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) f(x0 + (i + 0.5) * dx, y0 + (j + 0.5) * dy, (j * wide + i) * 4)
  }
  return {
    wide, high, rgba,
    /** `colour` is '#rrggbb' or a function of the place that gives [r, g, b]. `blur` makes the edge soft. */
    fill(shape, colour, strength = 1, blur = 0) {
      const fixed = typeof colour === 'string' ? rgb(colour) : null, w = Math.max(soft, blur)
      each(shape.box, w, (x, y, k) => {
        const a = Math.min(1, Math.max(0, 0.5 - shape(x, y) / (2 * w))) * strength
        if (a <= 0) return
        const c = fixed ?? colour(x, y)
        for (let n = 0; n < 3; n++) rgba[k + n] = Math.round(mix(rgba[k + n], c[n], a))
      })
      return this
    },
    /** Every point, from a function that gives four numbers from 0 to 255. */
    paint(f) {
      each([x0, y0, x1, y1], 0, (x, y, k) => rgba.set(f(x, y).map(Math.round), k))
      return this
    },
  }
}
