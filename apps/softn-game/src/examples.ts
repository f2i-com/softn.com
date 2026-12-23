import { createGrove, validateProject, type GameProject } from '@softn/game';
import { gameBuilder } from './gameBuilder';
import { projectFromBundle } from './restore';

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
  const [{ wildlightTrail, wildlightRidge }, { bundleGame, embeddedLevel }] = await Promise.all([
    import('../../../examples/game-studio/Wildlight-Trail'), gameBuilder()]);
  return { ...wildlightTrail(), levels: [embeddedLevel('ridge', bundleGame(wildlightRidge()))] };
}

const skybound = 'Skybound.softn';
/** The published game holds everything the editor needs of both islands, so a built editor
 * opens that one instead of carrying 46 MB of the same models and sounds as scripts. */
export async function publishedIsland(level?: string, base: string = import.meta.env.BASE_URL) {
  const missing = new Error('This copy of Game Studio comes without the Skybound example.');
  const answer = await fetch(new URL('../examples/' + skybound, new URL(base, location.href)));
  if (answer.status === 404) throw missing;
  if (!answer.ok) throw new Error('The example could not be loaded (' + answer.status + '). Try again.');
  const bytes = new Uint8Array(await answer.arrayBuffer());
  // A server may answer an unknown address with its start page.
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw missing;
  const project = projectFromBundle(bytes);
  if (!level) return project;
  const bundle = project.levels?.find(link => link.id === level)?.bundle;
  if (!bundle) throw missing;
  return projectFromBundle(Uint8Array.from(atob(bundle), c => c.charCodeAt(0)));
}

// Only the development server and the scripts that build that game read the sources.
const islands = import.meta.env.PROD && !import.meta.env.SSR ? undefined :
  import.meta.glob<string>('../../../examples/game-studio/skybound/projects/*.game.json', { query: '?raw', import: 'default' });
async function island(name: 'Driftwood' | 'Bellspire', level?: string) {
  if (!islands) return publishedIsland(level);
  const read = islands['../../../examples/game-studio/skybound/projects/' + name + '.game.json'];
  if (!read) throw new Error('Missing Skybound project ' + name);
  return validateProject(JSON.parse(await read()));
}

export const examples = [
  example('Maple Shrine', 'Gameplay', 'Player controls and collectibles',
    async () => createGrove()),
  example('Offshore', 'Gameplay', 'Surf a heat on three realistic breaks',
    async () => validateProject(await (await import('./madeGames')).madeGame('offshore'))),
  example('Dune Rally', 'Physics', 'Drive three desert stages against the clock',
    async () => validateProject(await (await import('./madeGames')).madeGame('dune-rally'))),
  example('Snowcap Sprint', 'Gameplay', 'Snowboard down three pistes, with jumps and tricks',
    async () => validateProject(await (await import('./madeGames')).madeGame('snowcap-sprint'))),
  example('Cargo Drop', 'Physics', 'Load ships with a harbour crane before they sail',
    async () => validateProject(await (await import('./madeGames')).madeGame('cargo-drop'))),
  example('Motor Works', 'Gameplay', 'Play a pinball machine and build a car on it',
    async () => validateProject(await (await import('./madeGames')).madeGame('motor-works'))),
  example('Skybound', 'Gameplay', 'Repair an airship and restore the beacon with Sinder',
    () => island('Driftwood')),
  example('Bellspire', 'Worlds', 'Skybound’s second island and bell chamber puzzle',
    () => island('Bellspire', 'bellspire')),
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
  example('Skyport', 'Gameplay', 'Run and jump to an airship before it leaves',
    async () => validateProject(await (await import('./madeGames')).madeGame('skyport'))),
  example('Tilt Garden', 'Physics', 'Roll a glass marble through a year of gardens',
    async () => validateProject(await (await import('./madeGames')).madeGame('tilt-garden'))),
  example('Glass Reef', 'Rendering', 'Refraction and custom materials',
    async () => (await import('../../../examples/game-studio/Glass-Reef')).glassReef()),
  example('Parcel Express', 'Gameplay', 'Sort parcels through a night of conveyor belts',
    async () => validateProject(await (await import('./madeGames')).madeGame('parcel-express'))),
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
  'Offshore': 'surfing waves ocean sea surfer beach tube barrel aerial judges gamepad touch realistic glsl shader spray foam',
  'Bellspire': 'adventure bells dungeon linked level lighthouse',
  'Amber Run': 'fox coins time trial leaderboard sqlite backend',
  'Manta School': 'mantra swimming reef ocean underwater coral animated characters distance skeletal lod',
  'Snowcap Sprint': 'snowboard snowboarding ski racing gates slalom jumps tricks backflip grab snow mountains alps winter ghost replay gamepad touch realistic terrain glsl',
  'Motor Works': 'pinball flipper table arcade machine bumpers ramps multiball jackpot high score car gamepad touch lamps glsl',
  'Tilt Garden': 'marble labyrinth maze tilt board balance ball rolling japanese garden zen moss pond koi lantern seasons night ghost medals gamepad touch realistic glsl glass',
  'Cargo Drop': 'crane harbour harbor port ship container truck stacking rigid bodies swinging load wind rain night raft gamepad touch realistic water glsl',
  'Parcel Express': 'conveyor belts sorting centre warehouse logistics post mail delivery puzzle routing factory robots lorry truck christmas gamepad touch realistic glsl',
  'Skyport': 'platformer jumping running parkour side scroller moving platforms ferry lift crane zipline umbrella wind balloon airship clouds harbour ghost speedrun stars gamepad touch realistic glsl',
  'Duckling Bay': 'ducks swimming pond',
  'Stunt Lab': 'crash dummy harness ragdoll',
  'Dune Rally': 'car racing rally suspension handling vehicle handbrake drift desert canyon dust ghost replay co-driver gamepad touch realistic terrain glsl',
  'Puppet Lab': 'skeleton skinned bones',
};

export function findExamples(query: string, category = 'All') {
  const words = query.trim().toLowerCase().split(/\s+/);
  return examples.filter(item => {
    const text = [item.name, item.category, item.description, topics[item.name]].join(' ').toLowerCase();
    return (category === 'All' || item.category === category) && words.every(word => text.includes(word));
  });
}
