// The light of the three shifts: a clear morning, a windy evening, and a night of rain under lamps.
const sky = (zenith, horizon, cover, intensity, drift = 0.4) => ({ preset: 'sky', intensity, rotation: 0, background: true, sky: { style: 'clouds', zenith, horizon, cover, drift } })
export const looks = [
  { sun: 4.6, sunColor: '#ffe6c4', sunDirection: { elevation: 31, azimuth: 62 }, background: '#c3d6e2', fog: { color: '#bdd0dc', density: 0.0011 }, environment: sky('#2f6fb0', '#cfe0e6', 0.3, 0.95), lens: { exposure: -0.3, saturation: 1.05 }, chop: 0.75, sway: 0, wet: 0, rain: 0, lamps: 0 },
  { sun: 5, sunColor: '#ffb06a', sunDirection: { elevation: 11, azimuth: 236 }, background: '#e6b48c', fog: { color: '#d8a888', density: 0.0014 }, environment: sky('#3b5a92', '#f0b684', 0.46, 0.85, 1.1), lens: { exposure: -0.15, saturation: 1.05 }, chop: 1.5, sway: 0.35, wet: 0, rain: 0, lamps: 0.35 },
  { sun: 0.28, sunColor: '#8ea6d8', sunDirection: { elevation: 40, azimuth: 120 }, background: '#141c2a', fog: { color: '#17202e', density: 0.0038 }, environment: sky('#0a101c', '#2b2c33', 0.85, 0.42, 1.4), lens: { exposure: 0.5, saturation: 1.02 }, chop: 1.7, sway: 1, wet: 1, rain: 1, lamps: 1 },
]
/** The lamps of the harbour: where they hang, where they point, and how bright they are at night. */
export const floods = [
  { id: 'flood-ship', name: 'Floodlight over the ship', at: [-4, 22.5, -4], to: [1, 0, -12], power: 620, angle: 52, shadow: true },
  { id: 'flood-quay', name: 'Floodlight over the quay', at: [5, 13.8, 9.5], to: [0, 0, 2], power: 330, angle: 58, shadow: true },
  { id: 'flood-bow', name: 'Lamp mast', at: [34, 21, 13], to: [16, 0, -9], power: 520, angle: 40 },
  { id: 'flood-stern', name: 'Lamp mast', at: [-34, 21, 13], to: [-17, 0, -9], power: 520, angle: 40 },
]
