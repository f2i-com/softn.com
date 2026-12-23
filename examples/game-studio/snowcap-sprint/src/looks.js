// The light of the three runs: morning, afternoon, and the blue hour with its lamps.
const sky = (zenith, horizon, cover, intensity, drift = 0.4) => ({ preset: 'sky', intensity, rotation: 0, background: true, sky: { style: 'clouds', zenith, horizon, cover, drift } })
export const looks = [
  { sun: 4.4, sunColor: '#ffe9cf', sunDirection: { elevation: 24, azimuth: 118 }, background: '#c9dcec', fog: { color: '#c3d6e8', density: 0.00034 }, environment: sky('#2261b4', '#cfe0ee', 0.22, 0.92), lens: { exposure: -0.35, saturation: 1.06 }, mark: '#9db6da' },
  { sun: 4.6, sunColor: '#ffdcb0', sunDirection: { elevation: 27, azimuth: 238 }, background: '#cfdbe6', fog: { color: '#cbd6e2', density: 0.0004 }, environment: sky('#2b5f9f', '#dde2e6', 0.42, 0.9), lens: { exposure: -0.35, saturation: 1.03 }, mark: '#a3b3cd', flakes: 0.4 },
  { sun: 0.55, sunColor: '#8fb0ff', sunDirection: { elevation: 34, azimuth: 60 }, background: '#4a5a8e', fog: { color: '#4d5c8c', density: 0.0007 }, environment: sky('#101f4e', '#c98a78', 0.3, 0.62), lens: { exposure: 0.35, saturation: 1.04 }, mark: '#4a5684', lamps: 1, flakes: 0.8 },
]
/** Where a lamp in the sky stands, as a direction. */
export const sunWay = ({ elevation, azimuth }) => {
  const r = Math.PI / 180
  return [Math.sin(azimuth * r) * Math.cos(elevation * r), Math.sin(elevation * r), Math.cos(azimuth * r) * Math.cos(elevation * r)]
}
