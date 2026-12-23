/** The valley is a square of this many metres, in tiles of 64 cells. */
export const side = 768, tiles = 4, cells = 64
/** Metres from one edge of a road to the other. */
export const wide = 8.4

/** Three roads through one valley. Points are x and z in metres, `crests` are jumps as shares of the way. */
export const routes = [
  {
    id: 'wash', name: 'Salt Wash', sky: 'morning',
    points: [[-322, 330], [-318, 262], [-286, 204], [-222, 178], [-166, 206], [-112, 238], [-52, 214], [-34, 152], [-78, 104], [-150, 92], [-196, 48], [-172, -12], [-104, -28], [-42, 6], [22, 26], [84, -6], [96, -72], [54, -122], [66, -186], [128, -218], [196, -206]],
    crests: [0.187, 0.626, 0.921],
  },
  {
    id: 'canyon', name: 'Red Canyon', sky: 'afternoon',
    points: [[28, -330], [-34, -322], [-84, -292], [-92, -236], [-140, -204], [-198, -222], [-232, -272], [-290, -286], [-330, -246], [-318, -186], [-262, -156], [-250, -106], [-298, -70], [-334, -20], [-316, 40], [-262, 66], [-258, 118], [-306, 150], [-342, 196]],
    crests: [0.056, 0.242, 0.65],
  },
  {
    id: 'dunes', name: 'Dune Sea', sky: 'dusk',
    points: [[318, -300], [276, -248], [288, -184], [334, -132], [318, -72], [252, -52], [196, -84], [160, -36], [182, 28], [244, 48], [262, 104], [208, 136], [146, 112], [96, 142], [104, 206], [166, 226], [226, 204], [282, 226], [276, 286], [214, 312], [146, 292], [86, 316], [26, 338]],
    crests: [0.203, 0.34, 0.658, 0.836, 0.93],
  },
]

/** A smooth way through the points, as x, z and metres from the start every `step` metres. */
export function wayOf({ points }, step = 3) {
  const fine = [], n = points.length
  for (let i = 0; i < n - 1; i++) {
    const [a, b, c, d] = [points[Math.max(0, i - 1)], points[i], points[i + 1], points[Math.min(n - 1, i + 2)]]
    for (let k = 0; k < 24; k++) {
      const t = k / 24, t2 = t * t, t3 = t2 * t
      fine.push([0, 1].map((q) => 0.5 * (2 * b[q] + (c[q] - a[q]) * t + (2 * a[q] - 5 * b[q] + 4 * c[q] - d[q]) * t2 + (3 * b[q] - a[q] - 3 * c[q] + d[q]) * t3)))
    }
  }
  fine.push(points[n - 1])
  const x = [fine[0][0]], z = [fine[0][1]]
  let left = step
  for (let i = 1; i < fine.length; i++) {
    let [px, pz] = fine[i - 1]
    const [qx, qz] = fine[i]
    let far = Math.hypot(qx - px, qz - pz)
    while (far >= left) {
      const t = left / far
      px += (qx - px) * t
      pz += (qz - pz) * t
      x.push(px)
      z.push(pz)
      far -= left
      left = step
    }
    left -= far
  }
  return { x, z, step, count: x.length, long: (x.length - 1) * step }
}
