import { createGrove, validateProject, type GameProject } from '@softn/game';
import { bundleGame, embeddedLevel } from './bundle';

export interface GameExample {
  name: string;
  category: 'Gameplay' | 'Physics' | 'Animation' | 'Worlds' | 'Rendering';
  description: string;
  preview: string;
  load: () => Promise<GameProject>;
}

// Only the preview URLs belong to the shell. Load a scene's geometry and
// scripts on selection. These are screenshots from the ZIPP player.
function example(name: string, category: GameExample['category'], description: string, load: GameExample['load']): GameExample {
  const slug = name.replaceAll(' ', '-');
  return { name, category, description, load, preview: new URL(`./previews/${slug}.jpg`, import.meta.url).href };
}

async function linkedTrail() {
  const { wildlightTrail, wildlightRidge } = await import('../../../examples/game-studio/Wildlight-Trail');
  return { ...wildlightTrail(), levels: [embeddedLevel('ridge', bundleGame(wildlightRidge()))] };
}

const islands = import.meta.glob<string>('../../../examples/game-studio/skybound/projects/*.game.json',
  { query: '?raw', import: 'default' });
async function island(name: 'Driftwood' | 'Bellspire') {
  const read = islands['../../../examples/game-studio/skybound/projects/' + name + '.game.json'];
  if (!read) throw new Error('Missing Skybound project ' + name);
  return validateProject(JSON.parse(await read()));
}

export const examples = [
  example('Maple Shrine', 'Gameplay', 'Player controls and collectibles',
    async () => createGrove()),
  example('Skybound', 'Gameplay', 'Repair an airship and restore the beacon with Sinder',
    () => island('Driftwood')),
  example('Bellspire', 'Worlds', 'Skybound’s second island and bell chamber puzzle',
    () => island('Bellspire')),
  example('Amber Run', 'Gameplay', 'Timed run with a saved XDB score',
    async () => (await import('../../../examples/game-studio/Amber-Run')).amberRun()),
  example('Wildlight Trail', 'Worlds', 'Linked levels and player progress',
    async () => linkedTrail()),
  example('Wildlight Ridge', 'Worlds', 'Terrain, weather and vegetation',
    async () => (await import('../../../examples/game-studio/Wildlight-Trail')).wildlightRidge()),
  example('Manta School', 'Animation', 'Swim with the rays and collect sun pearls',
    async () => (await import('../../../examples/game-studio/Manta-School')).mantaSchool()),
  example('Cloud Post', 'Worlds', 'Streaming and particle collisions',
    async () => (await import('../../../examples/game-studio/Cloud-Post')).cloudPost()),
  example('Snowcap Sprint', 'Gameplay', 'Instanced scenery and racing',
    async () => (await import('../../../examples/game-studio/Snowcap-Sprint')).snowcapSprint()),
  example('Prism Port', 'Rendering', 'Glass and screen effects',
    async () => (await import('../../../examples/game-studio/Prism-Port')).prismPort()),
  example('Lantern Vale', 'Rendering', 'Lighting, fog and reflections',
    async () => (await import('../../../examples/game-studio/Lantern-Vale')).lanternVale()),
  example('Silk Sky', 'Physics', 'Soft bodies and GPU cloth',
    async () => validateProject(JSON.parse((await import('../../../examples/game-studio/Silk-Sky.game.json?raw')).default))),
  example('Duckling Bay', 'Gameplay', 'Collectibles on the water',
    async () => (await import('../../../examples/game-studio/Duckling-Bay')).ducklingBay()),
  example('Mirror Lake', 'Rendering', 'Planar water reflections',
    async () => (await import('../../../examples/game-studio/Mirror-Lake')).mirrorLake()),
  example('Lotus Falls', 'Rendering', 'Multiple water surfaces',
    async () => (await import('../../../examples/game-studio/Lotus-Falls')).lotusFalls()),
  example('Flutter Meadow', 'Animation', 'Terrain and animated glTF',
    async () => (await import('./meadow')).createMeadow()),
  example('Motion Lab', 'Animation', 'Keyframes and motion tracks',
    async () => (await import('./workshop')).createWorkshop()),
  example('Motor Works', 'Physics', 'Pinball flippers and motors',
    async () => validateProject(JSON.parse((await import('../../../examples/game-studio/Motor-Works.game.json?raw')).default))),
  example('Skyport', 'Gameplay', 'Moving platforms and a ferry',
    async () => validateProject(JSON.parse((await import('../../../examples/game-studio/Skyport.game.json?raw')).default))),
  example('Tilt Garden', 'Physics', 'Gravity and tilting platforms',
    async () => validateProject(JSON.parse((await import('../../../examples/game-studio/Tilt-Garden.game.json?raw')).default))),
  example('Cargo Drop', 'Physics', 'Rigid bodies and cargo',
    async () => validateProject(JSON.parse((await import('../../../examples/game-studio/Cargo-Drop.game.json?raw')).default))),
  example('Glass Reef', 'Rendering', 'Refraction and custom materials',
    async () => (await import('../../../examples/game-studio/Glass-Reef')).glassReef()),
  example('Parcel Express', 'Gameplay', 'Parcel delivery',
    async () => validateProject(JSON.parse((await import('../../../examples/game-studio/Parcel-Express.game.json?raw')).default))),
  example('Dune Rally', 'Physics', 'Driving over uneven terrain',
    async () => validateProject(JSON.parse((await import('../../../examples/game-studio/Dune-Rally.game.json?raw')).default))),
  example('Stunt Lab', 'Physics', 'Breakaway joints and a stunt rig',
    async () => validateProject(JSON.parse((await import('../../../examples/game-studio/Stunt-Lab.game.json?raw')).default))),
  example('Trailrunner', 'Animation', 'Root motion and steering',
    async () => validateProject(JSON.parse((await import('../../../examples/game-studio/Trailrunner.game.json?raw')).default))),
  example('Puppet Lab', 'Physics', 'Ragdoll joints',
    async () => validateProject(JSON.parse((await import('../../../examples/game-studio/Puppet-Lab.game.json?raw')).default))),
  example('Compass Run', 'Animation', 'Motion graphs and banking',
    async () => validateProject(JSON.parse((await import('../../../examples/game-studio/Compass-Run.game.json?raw')).default))),
];

// Let players search by what they remember doing as well as SDK terminology.
const topics: Record<string, string> = {
  'Maple Shrine': 'fox coins jumping',
  'Skybound': 'adventure driftwood quay cat companion linked levels saves xdb sqlite music airship flight',
  'Bellspire': 'adventure bells dungeon linked level lighthouse',
  'Amber Run': 'fox coins time trial leaderboard sqlite backend',
  'Manta School': 'mantra swimming reef ocean underwater coral animated characters distance skeletal lod',
  'Snowcap Sprint': 'fox gates snow mountains slalom',
  'Duckling Bay': 'ducks swimming pond',
  'Stunt Lab': 'crash dummy harness ragdoll',
  'Dune Rally': 'car suspension handling vehicle',
  'Puppet Lab': 'skeleton skinned bones',
};

export function findExamples(query: string, category = 'All') {
  const words = query.trim().toLowerCase().split(/\s+/);
  return examples.filter(item => {
    const text = [item.name, item.category, item.description, topics[item.name]].join(' ').toLowerCase();
    return (category === 'All' || item.category === category) && words.every(word => text.includes(word));
  });
}
