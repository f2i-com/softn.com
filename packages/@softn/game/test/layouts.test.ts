/**
 * The objects a running game holds many of still have a layout made for them.
 *
 * ZIPP reads a property fast where objects share a layout, and three.js takes every one it keeps
 * before a game starts. The container makes the hot ones first, from a list made by playing the
 * examples. A property added to one of these classes, or moved in it, leaves the list behind:
 * nothing breaks, and every frame takes longer.
 */
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { THREE_LAYOUTS } from '../../container/src/guest-three-layouts';
import { layoutsOf, propertyList, propertyLists } from '../../../../scripts/build/three-layouts.mjs';
import { validateProject } from '../src/project';
import { createGameSession } from '../src/session';

it.each(['Stunt-Lab', 'Silk-Sky', 'Rally-Chassis'])('there is a layout for each class %s holds many of', async (name) => {
  const file = new URL(`../../../../examples/game-studio/${name}.game.json`, import.meta.url);
  const session = createGameSession(validateProject(JSON.parse(readFileSync(file, 'utf8'))), {}, { mode: 'headless', clock: 'manual', seed: 42 });
  await session.ready;
  await session.advance(60, []);
  const held = new Map<string, number>();
  propertyLists([session.game], (object: object) => {
    const kind: string | undefined = Object.getPrototypeOf(object)?.constructor?.name;
    const list = propertyList(object);
    // What a project's own file says of a node is not a class.
    if (kind && kind !== 'Object' && list) held.set(`${kind}: ${list}`, (held.get(`${kind}: ${list}`) ?? 0) + 1);
    return [];
  });
  session.dispose();
  const many = [...held].filter(([, count]) => count >= 12).map(([list]) => list);
  expect(many.map((list) => list.split(':')[0])).toEqual(expect.arrayContaining(['Mesh', 'MeshStandardMaterial', 'Vector3', 'Quaternion']));
  const made = new Set(THREE_LAYOUTS.split(',').flatMap(layoutsOf));
  expect(many.filter((list) => !made.has(list.slice(list.indexOf(' ') + 1))), 'run: node scripts/build/three-layouts.mjs').toEqual([]);
});
