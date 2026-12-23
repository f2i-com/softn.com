// Three places to surf. `plan` is how a wave goes on, second by second: how fast it
// peels, and how much earlier than usual its lip comes over.
export const breaks = [
  {
    id: 'sandbar', par: 5, name: 'Sandbar', size: '2 m', note: 'Soft and slow. Learn your turns.', rivals: [['Ines', 4.2, 3.6], ['Toma', 3.4, 2.9]],
    high: 2.1, pace: 6, run: 7.2, chop: 0.1, pigment: '#0f3442', accent: '#58b0ba',
    plan: [[0, 5.6, -0.1], [7, 5.9, 0], [10, 6, 0.55], [14, 6, 0.6], [17, 5.7, 0], [24, 5.8, 0.1], [27, 6, 0.7], [31, 6, 0.7], [34, 5.8, 0], [38, 5.9, 0.4], [42, 6, 3.4]], ends: 38,
    look: {
      sun: 4.6, fill: 0.5, sunColor: '#fff3df', background: '#c9d8dc', sunDirection: { elevation: 33, azimuth: 148 },
      environment: { preset: 'sky', intensity: 1, rotation: 0, background: true, sky: { style: 'clouds', zenith: '#3f7dba', horizon: '#cfe0e6', cover: 0.24, drift: 0.4 } },
      fog: { color: '#c8d7da', density: 0.00082 },
      lens: { exposure: -0.1 },
    },
  },
  {
    id: 'ledge', par: 11, name: 'The Ledge', size: '3 m', note: 'Hollow. Two long tubes on a good one.', rivals: [['Ines', 6.8, 6.1], ['Toma', 6.2, 5.4]],
    high: 3.4, pace: 7.5, run: 8.6, chop: 0.16, pigment: '#0a2b3d', accent: '#469fb6',
    plan: [[0, 7, -0.15], [6, 7.4, 0], [8, 7.7, 0.7], [13, 7.7, 0.85], [16, 7.2, 0], [22, 7.3, 0.1], [24, 7.7, 0.9], [30, 7.8, 0.95], [33, 7.3, 0.1], [38, 7.3, 0.4], [42, 7.5, 3.6]], ends: 38,
    look: {
      sun: 5, fill: 0.4, sunColor: '#fff0d8', background: '#c3d3dc', sunDirection: { elevation: 24, azimuth: 152 },
      environment: { preset: 'sky', intensity: 0.95, rotation: 0, background: true, sky: { style: 'clouds', zenith: '#326cae', horizon: '#c6d8e2', cover: 0.38, drift: 0.5 } },
      fog: { color: '#bfd0d9', density: 0.00072 },
      lens: { exposure: -0.1 },
    },
  },
  {
    id: 'reef', par: 19, name: 'Outer Reef', size: '5 m', note: 'Heavy water at sundown. No second chances.', rivals: [['Ines', 8.1, 7.3], ['Toma', 7.7, 6.9]],
    high: 5, pace: 9, run: 10.4, chop: 0.24, pigment: '#0b2538', accent: '#7ba3cc',
    plan: [[0, 8.2, -0.2], [5, 8.8, 0], [7, 9.2, 0.75], [13, 9.3, 0.95], [16, 8.7, 0.1], [21, 8.8, 0.2], [23, 9.3, 0.95], [31, 9.4, 1.05], [34, 8.8, 0.2], [37, 8.8, 0.5], [41, 9, 3.8]], ends: 37,
    look: {
      sun: 4.4, fill: 0.42, sunColor: '#ffc081', background: '#e8b98c', sunDirection: { elevation: 9, azimuth: 158 },
      environment: { preset: 'sky', intensity: 0.9, rotation: 0, background: true, sky: { style: 'clouds', zenith: '#3b5580', horizon: '#eec39a', cover: 0.46, drift: 0.6 } },
      fog: { color: '#dcb595', density: 0.0009 },
      lens: { exposure: 0.32 },
    },
  },
]
export const wavesInAHeat = 3

/** The plan of a wave at a moment: how fast it peels and how early it throws. */
export function planned(place, t, out) {
  const { plan } = place,
    last = plan.length - 1
  let i = 0
  while (i < last - 1 && t > plan[i + 1][0]) i++
  const a = plan[i], b = plan[i + 1],
    k = Math.min(1, Math.max(0, (t - a[0]) / (b[0] - a[0]))),
    e = k * k * (3 - 2 * k)
  out.sweep = a[1] + (b[1] - a[1]) * e
  out.steep = a[2] + (b[2] - a[2]) * e
  return out
}
