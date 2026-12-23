/** The light of the hall through one night. `gifts` is the share of parcels that are presents, `snow` and `rain` are seen through the gates. */
const studio = (intensity, rotation = 40) => ({ preset: 'studio', intensity, rotation, background: false })
export const looks = [
  { name: 'Evening', sun: 2.5, sunColor: '#fff0da', sunDirection: { elevation: 63, azimuth: -34 }, background: '#0c1014', fill: 0.2, environment: studio(0.5), lens: { exposure: 0.02, saturation: 1.06, warmth: 0.02 }, lamps: 1, gifts: 0 },
  { name: 'Deep night', sun: 1.35, sunColor: '#b4ccff', sunDirection: { elevation: 66, azimuth: 30 }, background: '#080c13', fill: 0.14, environment: studio(0.3, 120), lens: { exposure: 0.14, saturation: 1.1, warmth: -0.05 }, lamps: 1.7, gifts: 0 },
  { name: 'Before dawn', sun: 1.6, sunColor: '#a9dcd8', sunDirection: { elevation: 58, azimuth: 52 }, background: '#0a1118', fill: 0.2, environment: studio(0.44, 200), lens: { exposure: 0.1, saturation: 1, warmth: -0.06 }, lamps: 1.1, gifts: 0 },
  { name: 'Dawn', sun: 3.6, sunColor: '#ff9a55', sunDirection: { elevation: 29, azimuth: -68 }, background: '#1c1512', fill: 0.26, environment: studio(0.5, 300), lens: { exposure: -0.02, saturation: 1.06, warmth: 0.05 }, lamps: 0.9, gifts: 0 },
  { name: 'Holiday', sun: 1.7, sunColor: '#ffce94', sunDirection: { elevation: 60, azimuth: -28 }, background: '#120d0c', fill: 0.18, environment: studio(0.46, 60), lens: { exposure: 0.06, saturation: 1.1, warmth: 0.05 }, lamps: 1.5, gifts: 0.72, tree: true },
]
