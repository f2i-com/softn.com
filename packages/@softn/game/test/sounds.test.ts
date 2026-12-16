import { expect, it } from 'vitest';
import { archiveScene, createProject, validateProject } from '../src/project';

it('retains local clips in an exported scene and validates the sound bank budget', () => {
  const wav = 'data:audio/wav;base64,UklGRg==';
  const project = { ...createProject(), sounds: { greeting: wav } };
  expect(archiveScene(project).scene.sounds).toEqual(project.sounds);
  for (const sounds of [
    null, [], { greeting: 'http://example.invalid/a.mp3' }, { greeting: 'data:audio/svg+xml;base64,UklGRg==' },
    { bad: 'data:audio/mpeg;base64,?' }, { '../bad': wav }, { a: wav + 'x' },
    Object.fromEntries(Array.from({ length: 65 }, (_, i) => ['clip' + i, wav])),
    { a: 'data:audio/wav;base64,' + 'x'.repeat(1024 * 1024), b: 'data:audio/wav;base64,' + 'x'.repeat(1024 * 1024) },
  ]) expect(() => validateProject({ ...project, sounds })).toThrow(/sound|audio/);
});
