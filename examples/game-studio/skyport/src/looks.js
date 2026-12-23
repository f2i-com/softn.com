// The light of the day: morning, noon, late sun, dusk, and a night with a storm.
const sky = (zenith, horizon, cover, intensity, drift = 0.5) => ({ preset: 'sky', intensity, rotation: 0, background: true, sky: { style: 'clouds', zenith, horizon, cover, drift } })
/** `glow` and `shade` are the sunny and the other side of clouds, `haze` is what one sees far away. */
export const looks = [
  { sun: 5, sunColor: '#ffdcae', sunDirection: { elevation: 25, azimuth: 60 }, fog: { color: '#c3d8ea', density: 0.0016 }, environment: sky('#2f74c2', '#cfe1ef', 0.18, 0.95), lens: { exposure: -0.02, saturation: 1.14 },
    glow: '#ffe0b4', shade: '#7f9cc8', haze: '#bcd4e8', moss: [0.1, 0.165, 0.04] },
  { sun: 5.6, sunColor: '#fff2dc', sunDirection: { elevation: 48, azimuth: 38 }, fog: { color: '#b4d2ee', density: 0.0013 }, environment: sky('#1a5fb8', '#bfdaf0', 0.24, 0.95), lens: { exposure: -0.08, saturation: 1.16 },
    glow: '#fff4e0', shade: '#84a8d8', haze: '#aecdeb', moss: [0.085, 0.18, 0.035] },
  { sun: 5.6, sunColor: '#ffac5c', sunDirection: { elevation: 16, azimuth: 108 }, fog: { color: '#e8b684', density: 0.0019 }, environment: sky('#4a78ae', '#f4c48c', 0.3, 1), lens: { exposure: -0.12, saturation: 1.1 },
    glow: '#ffb469', shade: '#8580a6', haze: '#dfac80', moss: [0.15, 0.15, 0.035] },
  { sun: 1.7, sunColor: '#ff9a66', sunDirection: { elevation: 8, azimuth: 118 }, fog: { color: '#6a6890', density: 0.0022 }, environment: sky('#24356e', '#d49a86', 0.32, 1), lens: { exposure: 0.32, saturation: 0.98 },
    glow: '#c9785a', shade: '#46558c', haze: '#7d7a9e', moss: [0.08, 0.12, 0.06], lamps: 1 },
  { sun: 1.7, sunColor: '#a9c2ff', sunDirection: { elevation: 36, azimuth: 28 }, fog: { color: '#1b2744', density: 0.0034 }, environment: sky('#0d1733', '#33446e', 0.72, 1.15, 1.6), lens: { exposure: 0.6, saturation: 0.92 },
    glow: '#435685', shade: '#18223c', haze: '#212e50', moss: [0.06, 0.1, 0.06], lamps: 1.25, rain: 1, wet: 0.6 },
]
