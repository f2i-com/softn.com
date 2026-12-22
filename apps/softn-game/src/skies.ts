import type { GameEnvironment, GameProject, GameSky, SunDirection } from '@softn/game';

export interface SkyChoice {
  name: string;
  preset: GameEnvironment['preset'];
  /** Strength of the light the sky itself gives. */
  intensity: number;
  sky: GameSky;
  sun: number;
  fill: number;
  sunDirection: SunDirection;
  sunColor: string;
}

/** A sky and the light that belongs to it. Every value can be changed afterwards. */
export const skies: SkyChoice[] = [
  { name:'Clear day', preset:'alpine', intensity:.8, sun:2.4, fill:.8, sunColor:'#fff4e2', sunDirection:{elevation:42,azimuth:-50},
    sky:{style:'clear',zenith:'#256cc6',horizon:'#cde4f4',cover:.45,drift:1} },
  { name:'Clouds', preset:'alpine', intensity:.8, sun:2.2, fill:.9, sunColor:'#fff4e2', sunDirection:{elevation:36,azimuth:-50},
    sky:{style:'clouds',zenith:'#2468c2',horizon:'#c9dff0',cover:.5,drift:1} },
  { name:'Sunset', preset:'sunset', intensity:.8, sun:2.2, fill:.6, sunColor:'#ffab66', sunDirection:{elevation:9,azimuth:-128},
    sky:{style:'clouds',zenith:'#2b3a73',horizon:'#f2a274',cover:.42,drift:.6} },
  { name:'Night', preset:'night', intensity:.9, sun:.8, fill:.45, sunColor:'#b9ccff', sunDirection:{elevation:34,azimuth:-130},
    sky:{style:'clouds',zenith:'#060b1f',horizon:'#1d2f52',cover:.3,drift:.5} },
];

export function chooseSky(choice: SkyChoice, project: GameProject): Partial<GameProject> {
  const { preset, intensity, sky, sun, fill, sunDirection, sunColor } = choice;
  return {
    environment:{ preset, intensity, rotation:0, background:true, sky:{...sky} }, background:sky.horizon,
    sun, fill, sunDirection:{...sunDirection}, sunColor, ...project.fog && { fog:{ ...project.fog, color:sky.horizon } },
  };
}

/** The choice whose light and sky style this is, even after its colours were changed. */
export const chosenSky = ({ environment }: GameProject) => skies.find(({ preset, sky }) =>
  environment?.sky?.style === sky.style && environment.preset === preset)?.name;
