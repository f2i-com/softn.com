import { readFileSync } from 'node:fs';
/**
 * The examples a tool's description gives are ones the tool can answer.
 *
 * A model copies the example it is shown. read_docs showed
 * "language-support#state": a guide that has no such section, so the copy
 * came back as an error, and a guide about Python logic, which a JavaScript
 * project's prompt is careful never to mention (logicLanguage.test.tsx) and
 * whose index does not list it.
 */

import { describe, expect, it } from 'vitest';
import { docIndexText, readDocs } from '../src/lib/agent/knowledge';
import { AGENT_TOOLS, surfaceNames } from '../src/lib/agent/tools';
import { buildLevel, buildModel, editSprites } from '../src/lib/agent/gameBuild';
import {
  createFlatProject, createProject, flatPieces, flatTouches, followModes, graphActions, graphConditions, graphEvents, hudKinds, hudPlaces, kitSprites, levelPieces,
  levelTiles, lookStyles, lookTimes, particleStyles, partShapes, soundWaves, surfaceKinds, toneCurves, validateProject, weatherPresets,
} from '../../shared/gameStudio';

/** Every quoted guide slug, with or without a section, in a description. */
function topicsIn(description: string): string[] {
  return [...description.matchAll(/"([a-z][a-z0-9-]*(?:#[a-z0-9-]+)?)"/g)].map((match) => match[1]);
}

describe('the read_docs tool', () => {
  const spec = AGENT_TOOLS.find((tool) => tool.name === 'read_docs')!;

  it('gives as examples a guide and a section it can read, from the guides every project is offered', async () => {
    const topics = topicsIn(spec.description);
    expect(topics.length).toBeGreaterThan(0);
    expect(topics.some((topic) => topic.includes('#'))).toBe(true);
    for (const topic of topics) {
      const answer = await readDocs(topic);
      expect(answer.ok, `${topic}: ${answer.text.slice(0, 120)}`).toBe(true);
      // The index of a JavaScript project leaves the Python guides out.
      expect(docIndexText(false)).toContain(`- ${topic.split('#')[0]}:`);
    }
  });
});

describe('the edit_game tool', () => {
  const { properties } = AGENT_TOOLS.find((tool) => tool.name === 'edit_game')!.inputSchema;

  it('names every rule block, display item and camera the engine has', () => {
    // These two play a clip of an imported model, which this tool cannot add.
    const imported = ['animation', 'motion'];
    for (const kind of [...graphEvents, ...graphConditions, ...graphActions].filter((name) => !imported.includes(name))) {
      expect(properties.graph.description).toMatch(new RegExp('[ |]' + kind + '\\b'));
    }
    for (const word of [...hudKinds, ...hudPlaces]) expect(properties.hud.description).toContain(word);
    expect(properties.camera.properties!.follow).toMatchObject({ properties: { mode: { enum: [...followModes, 'fixed'] } } });
  });

  it('names every material, 2D object, effect and tone curve', () => {
    expect([...surfaceNames].sort()).toEqual([...surfaceKinds].sort());
    const node = (properties.nodes.items as { properties: Record<string, { description: string; enum?: string[] }> }).properties;
    expect(node.piece.enum).toEqual(flatPieces);
    for (const touch of flatTouches) expect(node.flat.description).toContain('"' + touch + '"');
    for (const style of particleStyles) expect(node.particles.description).toContain('"' + style + '"');
    for (const curve of toneCurves) expect(properties.lens.description).toContain('"' + curve + '"');
    for (const preset of weatherPresets) expect(properties.weather.description).toContain('"' + preset + '"');
    for (const wave of soundWaves) expect(properties.sounds.description).toContain(wave);
  });
});

describe('the tools that build', () => {
  const tool = (name: string) => AGENT_TOOLS.find((each) => each.name === name)!;
  /** The JSON of an example, from its first brace to the one that closes it. */
  function example(text: string) {
    const from = text.indexOf('{', text.indexOf('Example'));
    let depth = 0;
    for (let i = from; i < text.length; i++) {
      if (text[i] === '{') depth++;
      else if (text[i] === '}' && !--depth) return JSON.parse(text.slice(from, i + 1));
    }
    throw new Error('no example');
  }

  it('offers every style, time and shape there is', () => {
    const { style, time } = tool('upgrade_graphics').inputSchema.properties;
    expect(style.enum).toEqual(lookStyles);
    expect(time.enum).toEqual(lookTimes);
    expect(JSON.stringify(tool('model_object').inputSchema)).toContain(JSON.stringify(partShapes));
    for (const sheet of kitSprites) expect(tool('edit_sprites').inputSchema.properties.sheets.description).toMatch(new RegExp('\\b' + sheet + '\\b'));
    // The clips a player picks by itself are written in one place of the simulation.
    const clips = readFileSync(new URL('../../../packages/@softn/game/src/flat.ts', import.meta.url), 'utf8').split('const names=side ?')[1].split("[...names,'idle']")[0];
    const named = tool('edit_sprites').description.split('Clips the player picks by itself: ')[1].match(/[a-z]+(?:-[a-z]+)?/g)!.filter(word => !['from', 'the', 'side', 'and', 'above'].includes(word));
    for (const clip of named) expect(clips).toContain("'" + clip + "'");
    for (const clip of ['run', 'jump', 'fall', 'climb', 'swim', 'walk-up', 'walk-down', 'walk-side']) expect(named).toContain(clip);
    const letters = tool('build_level').description;
    for (const char of [...Object.keys({ ...levelTiles.side, ...levelTiles.top }), ...Object.keys(levelPieces)]) expect(letters).toContain(' ' + char + ' ');
  });

  it('gives examples that work', () => {
    const { project, added } = buildModel(createProject(), example(tool('model_object').description));
    validateProject(project);
    expect(added).toEqual(['well', 'well-roof', 'well-posts']);
    // All three stand where the well was put.
    for (const node of project.nodes) expect(node.position).toEqual([4, 0, -3]);
    const flat = editSprites(createFlatProject('blank'), example(tool('edit_sprites').description));
    expect(validateProject(flat).sprites).toMatchObject({ gem: { width: 6, height: 5 }, slime: { width: 16 } });
    const rows = JSON.parse(tool('build_level').inputSchema.properties.rows.description.match(/\[.*\]/)![0]);
    const level = buildLevel(flat, { rows });
    validateProject(level.project);
    expect(level.counts).toEqual(['1 Coin', '1 Player', '1 Slime', '1 Goal']);
  });
});
