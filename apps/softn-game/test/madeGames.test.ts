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

// GLSL leaves the power of a negative number open. Desktop chips forgive a squared one, and phones drew blocks of white.
it('takes powers in its shaders only of what cannot be negative', async () => {
  const sources = import.meta.glob<string>('../../../examples/game-studio/*/src/*.js', { query: '?raw', import: 'default' });
  /** What stands between a bracket and its other half, up to the first comma if asked. */
  const inside = (text: string, from: number, one = false) => {
    let depth = 1, end = from;
    for (; end < text.length; end++) {
      depth += { '(': 1, ')': -1 }[text[end]] ?? 0;
      if (!depth || one && depth === 1 && text[end] === ',') break;
    }
    return text.slice(from, end);
  };
  /** Without a minus, but for one less something that is at most one. */
  const safe = (base: string, code = '') => {
    let text = base;
    for (let m; (m = /\b(clamp|fract|min(?=\(1\.,)|max(?=\(0?\.\d*,)|abs|length)\(/.exec(text));)
      text = text.replace(m[0] + inside(text, m.index + m[0].length) + ')', /[xsh]$/.test(m[1]) ? 'OVER' : 'PART');
    return !text.replace(/\b1\.-(\w+)$/, (all, name: string) => name === 'PART' || code.includes(name + '=clamp(') ? 'PART' : all).includes('-');
  };
  expect([safe('(side-.6)*3.2'), safe('1.-max(0.,dot(n,V))'), safe('1.-r', 'float r=length(p);')]).toEqual([false, false, false]);
  expect([safe('1.-clamp(dot(n,V),0.,1.)'), safe('max(0.,1.-r)'), safe('clamp(.5-.5*toward.z,0.,1.)'), safe('1.-min(1.,abs(dot(a,b)))'), safe('1.-facing', 'float facing=clamp(dot(n,V),.02,1.);')]).toEqual(Array(5).fill(true));
  let seen = 0;
  for (const [file, load] of Object.entries(sources)) {
    const text = await load();
    for (const m of text.matchAll(/(?<![.\w])pow\(/g)) {
      const base = inside(text, m.index + m[0].length, true);
      seen++;
      expect(safe(base, text), file.replace(/^.*game-studio\//, '') + ': pow(' + base).toBe(true);
    }
  }
  expect(seen).toBeGreaterThan(20);
});
