import { createProject, validateProject, type GameProject } from '@softn/game';
import { expect, it } from 'vitest';
import { chosenSky, chooseSky, skies } from '../src/skies';

it('makes a valid project out of every sky, with its own light', () => {
  const start = createProject();
  const seen = skies.map(choice => {
    const project = validateProject({ ...start, ...chooseSky(choice, start) });
    expect(chosenSky(project)).toBe(choice.name);
    expect(project.background).toBe(project.environment!.sky!.horizon);
    expect(project.fog).toBeUndefined();
    return JSON.stringify([project.sunDirection, project.sunColor, project.sun, project.environment!.sky]);
  });
  expect(new Set(seen).size).toBe(skies.length);
  expect(chosenSky(start)).toBeUndefined();
});

it('matches existing fog to the horizon and leaves its density', () => {
  const foggy: GameProject = { ...createProject(), fog: { color: '#112233', density: 0.03 } };
  expect(chooseSky(skies[2], foggy).fog).toEqual({ color: skies[2].sky.horizon, density: 0.03 });
  expect(foggy.fog!.color).toBe('#112233');
});

it('keeps its place in the picker after an author changes the colours, and never shares its values', () => {
  const project = { ...createProject(), ...chooseSky(skies[1], createProject()) } as GameProject;
  project.environment!.sky!.zenith = '#ff00ff';
  project.sunDirection!.elevation = 3;
  expect(chosenSky(project)).toBe('Clouds');
  expect(skies[1].sky.zenith).not.toBe('#ff00ff');
  expect(skies[1].sunDirection.elevation).not.toBe(3);
});
