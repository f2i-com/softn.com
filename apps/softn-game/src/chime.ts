export const soundWaves = ['chime', 'square', 'noise'] as const;
export type SoundWave = typeof soundWaves[number];

/** A short sound as a WAV file: each note is a pitch in hertz and a length in seconds.
 * A note of zero hertz is a rest. */
export function chime(notes: [number, number][], wave: SoundWave = 'chime') {
  const rate = 11025, samples: number[] = [];
  if (!Array.isArray(notes) || !notes.length || notes.length > 64 || !soundWaves.includes(wave) ||
      notes.some(note => !Array.isArray(note) || note.length !== 2 || !(note[0] >= 0 && note[0] <= 5000) || !(note[1] >= .01 && note[1] <= 4)) ||
      notes.reduce((sum, [, seconds]) => sum + seconds, 0) > 8)
    throw new Error('A sound is 1 to 64 notes of [hertz from 0 to 5000, seconds], up to 8 seconds, as ' + soundWaves.join(', ') + '.');
  let seed = 1, held = 0;
  for (const [pitch, seconds] of notes) {
    const count = Math.round(rate * seconds), hold = Math.max(1, Math.round(rate / Math.max(pitch, 1) / 2));
    for (let i = 0; i < count; i++) {
      const t = i / rate, fade = pitch ? Math.min(1, i / 60) * Math.exp(-5 * i / count) : 0, turn = 2 * Math.PI * pitch * t;
      if (wave === 'noise' && i % hold === 0) held = ((seed = Math.imul(seed, 48271) % 2147483647) >>> 0) % 2000 / 1000 - 1;
      const level = wave === 'noise' ? held : wave === 'square' ? Math.sign(Math.sin(turn)) * .5 : (Math.sin(turn) + .25 * Math.sin(2 * turn)) / 1.25;
      samples.push(Math.round(128 + 90 * fade * level));
    }
  }
  const text = (value: string) => Array.from(value, c => c.charCodeAt(0));
  const number = (value: number, bytes: number) => Array.from({ length: bytes }, (_, i) => value >>> 8 * i & 255);
  const bytes = [...text('RIFF'), ...number(36 + samples.length, 4), ...text('WAVEfmt '), ...number(16, 4), ...number(1, 2), ...number(1, 2),
    ...number(rate, 4), ...number(rate, 4), ...number(1, 2), ...number(8, 2), ...text('data'), ...number(samples.length, 4), ...samples];
  let binary = '';
  for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.slice(i, i + 8192));
  return 'data:audio/wav;base64,' + btoa(binary);
}
