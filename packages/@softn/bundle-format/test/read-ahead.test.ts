// @vitest-environment node
/**
 * Entries inflated ahead by the browser's own inflater: the same bytes the reader makes in
 * script, on the same terms, and never a way past one of its checks.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { deflateSync } from 'fflate';
import { openBundleArchive, readBundleEntries } from '../src/zip';
import { concat, craftZip, dec, enc } from './craft';

/** Bytes that compress, but not to nothing: a stream of several slices. */
function prose(length: number, seed = 7): Uint8Array {
  const out = new Uint8Array(length);
  let x = seed;
  for (let i = 0; i < length; i++) {
    x = (Math.imul(x, 1103515245) + 12345) >>> 0;
    out[i] = 97 + ((x >>> 16) % 23);
  }
  return out;
}

const packed = (data: Uint8Array) => ({ data, method: 8, payload: deflateSync(data) });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('reading ahead', () => {
  it('holds what a read would have produced, charged alike, and leaves a stored or tiny entry to its read', async () => {
    const [one, two] = [prose(300_000), prose(90_000, 11)];
    const zip = craftZip([
      { name: 'one.bin', ...packed(one) },
      { name: 'two.bin', ...packed(two) },
      { name: 'stored.bin', data: prose(50_000, 3) },
      { name: 'tiny.txt', ...packed(enc('hello')) },
    ]).bytes;
    const archive = openBundleArchive(zip);
    await archive.readAhead();
    expect(['one.bin', 'two.bin', 'stored.bin', 'tiny.txt'].map((name) => archive.isRead(name))).toEqual([true, true, false, false]);
    expect(archive.heldBytes()).toBe(one.length + two.length);
    expect(archive.readAll()).toEqual(readBundleEntries(zip));
    // Each entry is its own buffer: one is handed to a worker by transferring it.
    expect(archive.read('one.bin')!.buffer.byteLength).toBe(one.length);
  });

  it('reads only the names it is given', async () => {
    const zip = craftZip([{ name: 'a', ...packed(prose(40_000)) }, { name: 'b', ...packed(prose(40_000, 5)) }]).bytes;
    const archive = openBundleArchive(zip);
    await archive.readAhead(['b', 'none of its files']);
    expect([archive.isRead('a'), archive.isRead('b')]).toEqual([false, true]);
  });

  it('settles nothing about an entry that is not what the archive declares: its read says so, as ever', async () => {
    const data = prose(120_000);
    const payload = deflateSync(data);
    const broken = payload.slice();
    broken.fill(0xff, 9_000, 9_200);
    for (const entry of [
      { name: 'x', payload, method: 8, data: data.subarray(0, 16) },
      { name: 'x', payload, method: 8, data: concat(data, enc('more than there is')) },
      { name: 'x', payload, method: 8, data, crc: 1 },
      { name: 'x', payload: broken, method: 8, data },
    ]) {
      const zip = craftZip([entry]).bytes;
      const said = (() => { try { openBundleArchive(zip).read('x'); return 'nothing'; } catch (error) { return String(error); } })();
      expect(said).toMatch(/Corrupt bundle/);
      const archive = openBundleArchive(zip);
      await archive.readAhead();
      expect(archive.isRead('x')).toBe(false);
      expect(archive.heldBytes()).toBe(0);
      expect(() => archive.read('x')).toThrow(said.replace(/^Error: /, ''));
    }
  });

  it('is handed a little of a stream at a time, and no more once it runs past its size', async () => {
    let fed = 0;
    const Native = DecompressionStream;
    vi.stubGlobal('DecompressionStream', class {
      readable; writable;
      constructor(format: CompressionFormat) {
        const inner = new Native(format);
        const counted = new TransformStream<Uint8Array, Uint8Array>({ transform(chunk, out) { fed = Math.max(fed, chunk.length); total += chunk.length; out.enqueue(chunk); } });
        this.writable = counted.writable;
        this.readable = counted.readable.pipeThrough(inner as never);
      }
      static [Symbol.hasInstance]() { return true; }
    });
    let total = 0;
    // 600 MB of zeros in as many KB, declared as sixteen bytes.
    const block = deflateSync(new Uint8Array(100 * 1024 * 1024));
    const zip = craftZip([{ name: 'bomb', payload: concat(block, block, block), method: 8, data: new Uint8Array(16) }]).bytes;
    const archive = openBundleArchive(zip);
    await archive.readAhead();
    expect(archive.isRead('bomb')).toBe(false);
    expect(fed).toBeLessThanOrEqual(64 * 1024);
    expect(total).toBeLessThanOrEqual(3 * 64 * 1024);
  });

  it('stops at the first entry it cannot bring, and leaves bytes behind a stream to the reader that takes them', async () => {
    const data = prose(60_000);
    const zip = craftZip([
      { name: 'padded', data, method: 8, payload: concat(deflateSync(data), enc('left behind by a tool')) },
      { name: 'after', ...packed(prose(60_000, 9)) },
    ]).bytes;
    const archive = openBundleArchive(zip);
    await archive.readAhead();
    expect([archive.isRead('padded'), archive.isRead('after')]).toEqual([false, false]);
    expect(archive.readAll().get('padded')).toEqual(data);
  });

  it('does nothing where the browser has no such inflater', async () => {
    const zip = craftZip([{ name: 'a', ...packed(prose(40_000)) }]).bytes;
    vi.resetModules();
    vi.stubGlobal('DecompressionStream', class { constructor() { throw new TypeError("Unsupported compression format: 'deflate-raw'"); } });
    const fresh = await import('../src/zip');
    const archive = fresh.openBundleArchive(zip);
    await archive.readAhead();
    expect(archive.isRead('a')).toBe(false);
    expect(archive.read('a')).toEqual(prose(40_000));
  });

  it('is over when the archive is let go of meanwhile', async () => {
    const zip = craftZip([{ name: 'a', ...packed(prose(400_000)) }, { name: 'b', ...packed(prose(400_000, 3)) }]).bytes;
    const archive = openBundleArchive(zip);
    const ahead = archive.readAhead();
    archive.release();
    await ahead;
    expect(archive.heldBytes()).toBe(0);
    expect(archive.isRead('a')).toBe(false);
  });
});

describe('the checksum', () => {
  it('is the same for every length, and still sees one wrong bit wherever it is', () => {
    for (let length = 0; length <= 40; length++) {
      const data = prose(length, length + 1);
      // The archive is written with a checksum taken a byte at a time (craft.ts).
      expect(readBundleEntries(craftZip([{ name: 'n', data }]).bytes).get('n')).toEqual(data);
      for (let at = 0; at < length; at++) {
        const wrong = data.slice();
        wrong[at] ^= 0x80;
        expect(() => readBundleEntries(craftZip([{ name: 'n', data, payload: wrong }]).bytes)).toThrow(/checksum mismatch/);
      }
    }
    expect(dec(readBundleEntries(craftZip([{ name: 'n', data: enc('café') }]).bytes).get('n'))).toBe('café');
  });
});
