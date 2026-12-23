import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { validateProject } from '@softn/game';
import { bundled } from '../../../examples/game-studio/arcade/tools/script.mjs';
import { madeGame } from '../src/madeGames';

it.each([
  ['offshore', 'Offshore', ['Ocean', 'Surfboard', 'Surfer', 'Headland', 'Island']],
  ['dune-rally', 'Dune-Rally', ['Desert plain', 'Mesas', 'Rally car', 'Wheel 1', 'Start', 'Finish']],
  ['snowcap-sprint', 'Snowcap-Sprint', ['Snow 1', 'Range 1', 'Rider', 'Snowboard', 'Spruce 1', 'Red gate', 'Hut']],
  ['motor-works', 'Motor-Works', ['Playfield 1', 'Ramps', 'Left flipper', 'Bumper 1', 'Drop target 4', 'Spinner', 'Chassis', 'Ball 1']],
  ['tilt-garden', 'Tilt-Garden', ['Ground 1', 'Water', 'Marble 1', 'Veranda', 'Tea bowl', 'Paper lamp']],
  ['parcel-express', 'Parcel-Express', ['Floor', 'Parcel', 'Rubber of the belts', 'Top of a sorter', 'Tunnel', 'Cage', 'Robot']],
  ['skyport', 'Skyport', ['Courier', 'Stone', 'Sea of clouds', 'Cloud', 'Airship', 'Umbrella', 'Ferry', 'Big wheel', 'Token']],
  ['cargo-drop', 'Cargo-Drop', ['Water', 'Quay', 'Ship', 'Crane', 'Spreader', 'Container 1', 'Truck 2', 'Raft', 'Tank container']],
] as const)('opens %s with the script that its sources make', async (folder, name, parts) => {
  const code = readFileSync(new URL(`../../../examples/game-studio/${folder}/${name}.js`, import.meta.url), 'utf8');
  expect(code === await bundled(folder), `${name}.js is old: run npm run games:build -- ${folder}`).toBe(true);
  const project = validateProject(await madeGame(folder));
  expect(project.code).toBe(code);
  expect(project.nodes.map(node => node.name)).toEqual(expect.arrayContaining([...parts]));
}, 30_000);
