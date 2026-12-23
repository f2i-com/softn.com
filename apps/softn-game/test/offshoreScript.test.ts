import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { validateProject } from '@softn/game';
import { bundled } from '../../../examples/game-studio/offshore/tools/script.mjs';
import { offshore } from '../src/offshore';

it('opens Offshore with the script that its sources make', async () => {
  const code = readFileSync(new URL('../../../examples/game-studio/offshore/Offshore.js', import.meta.url), 'utf8');
  expect(code === await bundled(), 'Offshore.js is old: run npm run games:offshore').toBe(true);
  const project = validateProject(await offshore());
  expect(project.code).toBe(code);
  expect(project.nodes.map(node => node.name)).toEqual(['Ocean', 'Surfboard', 'Surfer', 'Headland', 'Island']);
}, 30_000);
