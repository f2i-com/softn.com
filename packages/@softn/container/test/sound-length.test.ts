/**
 * How much sound a file holds, counted before a browser reads it. The files are written here by
 * hand, frame by frame and with nothing in them; the counts were compared with what Chromium and
 * Firefox make of files of each kind that ffmpeg wrote.
 */
import { describe, expect, it } from 'vitest';
import { samplesIn } from '../src/sound-length';

type Part = number | string | readonly Part[];
const flat = (one: Part): number[] => (typeof one === 'number' ? [one] : typeof one === 'string' ? [...one].map((c) => c.charCodeAt(0)) : one.flatMap(flat));
const bytes = (...parts: Part[]): number[] => flat(parts);
const file = (...parts: Part[]): Uint8Array => new Uint8Array(bytes(...parts));
const times = (many: number, part: Part): Part => Array.from({ length: many }, () => part);
const big = (value: number, many: number): number[] => Array.from({ length: many }, (_, at) => Math.floor(value / 256 ** (many - 1 - at)) & 255);
const little = (value: number, many: number): number[] => big(value, many).reverse();
const seconds = (samples: number | null, channels: number): number => Math.round((samples ?? NaN) / channels / 48_000);

const crc8 = (b: number[]): number => b.reduce((sum, one) => { let s = sum ^ one; for (let i = 0; i < 8; i++) s = s & 128 ? ((s << 1) ^ 7) & 255 : s << 1; return s; }, 0);
const wav = (channels: number, rate: number, bits: number, size: number, tag = 1): Part => ['RIFF', 0, 0, 0, 0, 'WAVEfmt ', little(16, 4), little(tag, 2), little(channels, 2), little(rate, 4), little(0, 4), little(0, 2), little(bits, 2), 'data', little(size, 4), times(size, 0)];
/** 128 kbit/s at 44.1 kHz, two channels: 417 bytes for 1152 frames. */
const mp3 = (many: number): Part => times(many, [0xff, 0xfb, 0x90, 0x00, times(413, 0)]);
/** Two channels at 44.1 kHz in 200 bytes. */
const adts = (many: number): Part => times(many, [0xff, 0xf1, 0x50, 0x80, 200 >> 3, (200 & 7) << 5, 0xfc, times(193, 0)]);
/** 65,535 frames of eight channels at 48 kHz in a dozen bytes. */
const flacHead = [0xff, 0xf8, 0x7a, 0x70, 0, 0xff, 0xfe];
const flac = (many: number): Part => ['fLaC', 0x80, 0, 0, 34, times(10, 0), big((48_000 << 4) | (7 << 1), 3), times(21, 0), times(many, [flacHead, crc8(flacHead), 0, 0, 0, 0])];
const pageOf = (first: boolean, ...packets: Part[]): Part => ['OggS', 0, first ? 2 : 0, times(8, 0), little(7, 4), times(8, 0), packets.length, packets.map((one) => bytes(one).length), packets];
const opusHead: Part = ['OpusHead', 1, 2, 0, 0, little(48_000, 4), 0, 0, 0];
/** Six pieces of 20 ms in two bytes. */
const long = [(31 << 3) | 3, 6];
const box = (kind: string, ...within: Part[]): Part => { const b = bytes(...within); return [big(b.length + 8, 4), kind, b]; };
const mp4 = (packets: number): Part => {
  const esds = box('esds', 0, 0, 0, 0, 3, 25, 0, 0, 0, 4, 17, times(13, 0), 5, 2, 0x12, 0x10);
  const entry = box('mp4a', times(8, 0), times(8, 0), big(2, 2), big(16, 2), 0, 0, 0, 0, big(44_100, 2), 0, 0, esds);
  // The number of packets before what they are.
  return [box('ftyp', 'M4A '), box('moov', box('trak', box('mdia', box('minf', box('stbl', box('stsz', 0, 0, 0, 0, big(1, 4), big(packets, 4)), box('stsd', 0, 0, 0, 0, big(1, 4), entry))))))];
};
const element = (id: number[], ...within: Part[]): Part => { const b = bytes(...within); return [id, 1, big(b.length, 7), b]; };
const webm = (blocks: number): Part => [element([0x1a, 0x45, 0xdf, 0xa3], 0), [0x18, 0x53, 0x80, 0x67], 1, times(7, 255), element([0x16, 0x54, 0xae, 0x6b], element([0xae], element([0xd7], 1), element([0x86], 'A_OPUS'), element([0x63, 0xa2], opusHead))),
  element([0x1f, 0x43, 0xb6, 0x75], times(blocks, element([0xa3], 0x81, 0, 0, 0x80, long)))];

describe('how long a sound file is', () => {
  it('is counted from its frames, whatever kind it is', () => {
    expect(samplesIn(file(wav(2, 48_000, 16, 48_000 * 4)), 48_000)).toBeGreaterThanOrEqual(96_000);
    expect(seconds(samplesIn(file(wav(2, 48_000, 16, 48_000 * 4)), 48_000), 2)).toBe(1);
    expect(seconds(samplesIn(file(wav(1, 8000, 8, 24_000)), 48_000), 1)).toBe(3);
    expect(seconds(samplesIn(file(mp3(383)), 48_000), 2)).toBe(10);
    expect(seconds(samplesIn(file(['ID3', 3, 0, 0, 0, 0, 0, 5, 1, 2, 3, 4, 5], mp3(383)), 48_000), 2)).toBe(10);
    expect(seconds(samplesIn(file(adts(431)), 48_000), 2)).toBe(10);
    expect(seconds(samplesIn(file(mp4(431)), 48_000), 2)).toBe(10);
    expect(seconds(samplesIn(file(pageOf(true, opusHead), pageOf(false, 'OpusTags'), pageOf(false, ...times(100, long) as Part[])), 48_000), 2)).toBe(12);
    expect(seconds(samplesIn(file(webm(100)), 48_000), 2)).toBe(12);
  });

  it('is what a reader would make of it, however small the file: hours in a hundred kilobytes', () => {
    const bomb = file(flac(8000));
    expect(bomb.length).toBeLessThan(100_000);
    expect(samplesIn(bomb, 48_000)).toBe(8000 * 65_535 * 8);
    // What only looks like the head of a frame is none.
    expect(samplesIn(file(flac(1), times(50, [...flacHead, crc8(flacHead) ^ 1])), 48_000)).toBe(65_535 * 8);
    // Its tables claim what they like: it is their number that is read.
    expect(samplesIn(file(mp4(4e9)), 48_000)).toBeGreaterThan(8e12);
    // A second's worth of samples said to take a day.
    expect(samplesIn(file(wav(1, 1, 8, 1000)), 48_000)).toBeGreaterThan(48e6);
    // A long frame laid over short ones hides none of them, and a page of another's bytes no page.
    const short = [0xff, 0xe3, 0x18, 0x00, times(68, 0)];
    expect(samplesIn(file([0xff, 0xfb, 0x90, 0x00], times(5, short), times(53, 0)), 48_000)).toBeGreaterThanOrEqual(samplesIn(file(times(5, short)), 48_000) ?? NaN);
    const pages: Part[] = Array.from({ length: 20 }, () => pageOf(false, ...times(10, long) as Part[]));
    expect(samplesIn(file(pageOf(true, opusHead), 'OggS', 0, 0, times(20, 0), 255, times(255, 255), pages), 48_000)).toBe(200 * 5760 * 2);
  });

  it('is not known of what is no sound, or of a kind browsers do not share', () => {
    const none: Part[] = [[], 'RIFF', ['RIFF', 0, 0, 0, 0, 'AVI LIST'], wav(1, 48_000, 16, 100, 0x161), 'OggS', ['fLaC', times(60, 0)], times(5000, 0), times(5000, 255), 'FORM    AIFFCOMM', [[0x1a, 0x45, 0xdf, 0xa3], times(500, 0)], box('ftyp', 'isom'), '<!doctype html>', wav(1, 0, 16, 100)];
    expect(none.map((one) => samplesIn(file(one), 48_000))).toEqual(none.map(() => null));
  });
});
