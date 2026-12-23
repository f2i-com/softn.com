// The light of the three stages: morning, late afternoon, dusk.
const sky = (zenith, horizon, cover, intensity) => ({ preset: 'sky', intensity, rotation: 0, background: true, sky: { style: 'clouds', zenith, horizon, cover, drift: 0.4 } })
export const looks = [
  { sun: 5.2, sunColor: '#ffe6c4', sunDirection: { elevation: 31, azimuth: 118 }, background: '#dcd6cb', fog: { color: '#dccfbd', density: 0.00062 }, environment: sky('#2f66ad', '#dcd9d2', 0.28, 0.95), lens: { exposure: -0.1, saturation: 1.05 } },
  { sun: 5.4, sunColor: '#ffc58f', sunDirection: { elevation: 33, azimuth: 232 }, background: '#e6c39c', fog: { color: '#e2b78c', density: 0.0009 }, environment: sky('#35629f', '#ecc9a0', 0.36, 0.95), lens: { exposure: 0, saturation: 1 } },
  { sun: 4, sunColor: '#ffa06a', sunDirection: { elevation: 9, azimuth: 292 }, background: '#d98f6c', fog: { color: '#c98468', density: 0.0011 }, environment: sky('#3a4d86', '#f2b592', 0.46, 1.25), lens: { exposure: 0.2, saturation: 0.96 }, lamps: 1 },
]
/** Where a lamp in the sky stands, as a direction. */
export const sunWay = ({ elevation, azimuth }) => {
  const r = Math.PI / 180
  return [Math.sin(azimuth * r) * Math.cos(elevation * r), Math.sin(elevation * r), Math.cos(azimuth * r) * Math.cos(elevation * r)]
}
