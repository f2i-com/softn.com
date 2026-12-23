// The light of the four seasons, and of the one board that is played at night.
const sky = (style, zenith, horizon, cover, intensity) => ({ preset: 'sky', intensity, rotation: 0, background: false, sky: { style, zenith, horizon, cover, drift: 0.2 } })
export const looks = [
  { sun: 4.4, sunColor: '#ffe4c0', sunDirection: { elevation: 44, azimuth: -58 }, background: '#2a211b', fill: 0.25, environment: sky('clouds', '#7fa9d6', '#f2e9e2', 0.4, 0.85), lens: { exposure: -0.05, saturation: 1.06, warmth: 0.02 }, moss: ['#1c2f0c', '#728f2f'], murk: '#1c3d33', shade: 1 },
  { sun: 5.2, sunColor: '#fff3d8', sunDirection: { elevation: 57, azimuth: -48 }, background: '#241f17', fill: 0.22, environment: sky('clouds', '#4f8fd0', '#dfeee2', 0.25, 0.9), lens: { exposure: -0.12, saturation: 1.1, warmth: 0 }, moss: ['#17300b', '#5f8a26'], murk: '#123a2c', shade: 1 },
  { sun: 4.9, sunColor: '#ffbd7a', sunDirection: { elevation: 28, azimuth: -66 }, background: '#2b1c12', fill: 0.25, environment: sky('clouds', '#7c93b8', '#ffd7a6', 0.45, 0.72), lens: { exposure: -0.02, saturation: 1.08, warmth: 0.05 }, moss: ['#2b3210', '#87832c'], murk: '#2a3a26', shade: 0.9 },
  { sun: 3, sunColor: '#dde8ff', sunDirection: { elevation: 34, azimuth: -52 }, background: '#1c2028', fill: 0.3, environment: sky('clouds', '#8fa9cc', '#e9edf4', 0.7, 0.9), lens: { exposure: -0.18, saturation: 0.98, warmth: -0.05 }, moss: ['#33451c', '#8c9f55'], murk: '#1c3442', shade: 0.5 },
  { sun: 1.15, sunColor: '#86a8f0', sunDirection: { elevation: 48, azimuth: 38 }, background: '#0b0d14', fill: 0.1, environment: sky('clouds', '#16223f', '#2a3450', 0.5, 0.8), lens: { exposure: 0.75, saturation: 1.04, warmth: 0 }, moss: ['#26401a', '#7d9c40'], murk: '#0b1a26', shade: 0.6 },
]
export const lookOf = (board) => looks[board.night ? 4 : board.season]
/** The marbles that can be won: how the glass is drawn, and its two colours. */
export const marbles = [
  { name: 'Clear stream', style: 0, inner: '#1463d8', outer: '#f4f8ff', at: 0 },
  { name: 'Red ribbon', style: 1, inner: '#d11d1d', outer: '#fff3dc', at: 2 },
  { name: 'Lotus', style: 2, inner: '#e0357c', outer: '#fff0f5', at: 4 },
  { name: 'Young bamboo', style: 1, inner: '#2f9a37', outer: '#f2e24a', at: 6 },
  { name: 'Deep sea', style: 3, inner: '#0c3f7c', outer: '#7fe0e6', at: 9 },
  { name: 'Tiger', style: 2, inner: '#e58a14', outer: '#2b1408', at: 12 },
  { name: 'First light', style: 3, inner: '#7a1fa8', outer: '#ffc05a', at: 16 },
]
