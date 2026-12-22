import { expect, it } from 'vitest';
import { createProject, makeNode, maxSoundBytes, maxSounds, validateProject, type GameProject } from '@softn/game';
import { addSounds, audioType, freeName, removeSound, renameSound, soundUsers } from '../src/soundFiles';

const bytes = (text: string, length = 30) => Uint8Array.from({ length }, (_, i) => i < text.length ? text.charCodeAt(i) : 0);
const wav = (length?: number) => bytes('RIFF    WAVEfmt ', length);
const project = (): GameProject => ({ ...createProject('Clips'), sounds: { bell: 'data:audio/wav;base64,AAAA', step: 'data:audio/ogg;base64,AAAA' },
  music: { clip: 'bell', volume: 0.5 }, code: "game.playSound('step')",
  nodes: [makeNode('box', 'door', { name: 'Door', sound: { clip: 'bell', on: 'start', volume: 1 } }), makeNode('box', 'wall')],
  graph: { nodes: [{ id: 'ring', kind: 'sound', clip: 'bell', x: 0, y: 0 }] } });

it('knows a sound by its bytes', () => {
  expect([wav(), bytes('OggS'), bytes('    ftypM4A '), bytes('\x1a\x45\xdf\xa3'), bytes('ID3'), bytes('\xff\xfb'), bytes('\xff\xf1'), bytes('<html>'), bytes('RIFF    AVI ')]
    .map(audioType)).toEqual(['wav', 'ogg', 'mp4', 'webm', 'mpeg', 'mpeg', undefined, undefined, undefined]);
});

it('adds files under free names and says what to do when one does not fit', () => {
  const start = createProject('Empty');
  const first = addSounds(start, [{ name: 'Door bell.WAV', bytes: wav() }, { name: 'door bell.ogg', bytes: bytes('OggS') }, { name: '01 – Größe.mp3', bytes: bytes('ID3') }]);
  expect(first).toMatchObject({ added: ['Door-bell', 'door-bell', 'Gro-e'], error: undefined });
  expect(() => validateProject({ ...start, ...first.change })).not.toThrow();
  // Only the start of a long file is read. Its size is that of the file.
  const large = addSounds({ ...start, ...first.change }, [{ name: 'ok.wav', bytes: wav() }, { name: 'long.wav', bytes: wav(maxSoundBytes), size: 33.5 * 1024 * 1024 },
    { name: 'broken.mp3', bytes: bytes('ID3'), damaged: true }, { name: 'after.wav', bytes: wav() }]);
  expect(large.added).toEqual(['ok', 'after']);
  expect(large.error).toBe('Added ok and after.\nlong.wav is 33.5 MB and there is room for 1.4 MB. A WAV file is large. Save it as MP3 or Ogg.\nbroken.mp3 is damaged and cannot be played.');
  const many = addSounds(start, Array.from({ length: maxSounds + 2 }, (_, i) => ({ name: 's' + i + '.wav', bytes: wav() })));
  expect(many.added).toHaveLength(maxSounds);
  expect(many.error).toBe(`Added ${maxSounds} sounds.\nA project holds up to ${maxSounds} sounds, so s${maxSounds}.wav and s${maxSounds + 1}.wav were not added.`);
  expect(addSounds(start, Array.from({ length: 5 }, (_, i) => ({ name: i + '.txt', bytes: bytes('hello') }))).error!.split('\n')).toHaveLength(4);
  expect(addSounds(start, [{ name: 'notes.txt', bytes: bytes('hello') }])).toMatchObject({ change: undefined, error: expect.stringContaining('notes.txt is not') });
  expect(freeName('…', { sound: '' })).toBe('sound-2');
});

it('fills the budget to the last byte that validation accepts', () => {
  const start = createProject('Full'), head = 'data:audio/wav;base64,'.length;
  const most = Math.floor((maxSoundBytes - head) / 4) * 3;
  const { change, error } = addSounds(start, [{ name: 'a.wav', bytes: wav(most) }]);
  expect(error).toBeUndefined();
  expect(() => validateProject({ ...start, ...change })).not.toThrow();
  expect(addSounds(start, [{ name: 'a.wav', bytes: wav(most + 1) }]).error).toBeTruthy();
});

it('renames and removes a clip wherever it is used', () => {
  const p = project();
  expect(soundUsers(p, 'bell')).toEqual(['Music', 'Door', 'Logic']);
  expect(soundUsers(p, 'step')).toEqual(['Script']);
  const renamed = { ...p, ...renameSound(p, 'bell', 'chime') };
  expect(Object.keys(renamed.sounds!)).toEqual(['chime', 'step']);
  expect(soundUsers(renamed, 'chime')).toEqual(['Music', 'Door', 'Logic']);
  expect(soundUsers(renamed, 'bell')).toEqual([]);
  expect(renamed.nodes[1]).toBe(p.nodes[1]);
  for (const name of ['step', 'a b', '', 'bell']) expect(renameSound(p, 'bell', name)).toBeUndefined();
  const library = { ...p, prefabs: [{ id: 'door', name: 'Door', nodes: [p.nodes[0]] }] } as GameProject;
  expect(renameSound(library, 'bell', 'chime')!.prefabs![0].nodes[0].sound!.clip).toBe('chime');
  expect(removeSound(library, 'bell').prefabs![0].nodes[0].sound).toBeUndefined();
  // Removing the clip would change the prefab, so the question names it.
  expect(soundUsers({ ...library, nodes: [], music: undefined, graph: undefined }, 'bell')).toEqual(['the prefab Door']);
  const removed = { ...p, ...removeSound(p, 'bell') };
  expect(removed).toMatchObject({ music: undefined, sounds: { step: expect.any(String) } });
  expect(removed.nodes[0].sound).toBeUndefined();
  // The Logic block stays, so its wires do too.
  expect(removed.graph).toBe(p.graph);
  expect(() => validateProject(removed)).not.toThrow();
  expect(removeSound({ ...p, sounds: { bell: p.sounds!.bell } }, 'bell').sounds).toBeUndefined();
});
