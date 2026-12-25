/**
 * The samples and sound files of an app's Web Audio on their way through the Worker: between
 * the app's side (guest-sound.ts), which has them as base64 a piece at a time, and the page's
 * (sound-graph.ts), which is given them as they are and before the turn that uses them.
 */
import { base64ToBytes, bytesToBase64 } from './archive';
import { measure } from './sound-length';
import type { SoundBytes } from './sound-nodes';

/** The largest sound file read. */
const MAX_FILE_BYTES = 64 * 1024 * 1024;
/** Samples kept for the app to read: 256 MB. */
const MAX_KEPT = 64 * 1024 * 1024;

export class WorkerSound {
  /** Samples of files and renderings, till the app has read them. */
  private readonly kept = new Map<number, Array<Float32Array<ArrayBuffer> | null>>();
  private size = 0;
  /** What was last sent of each piece of the app's own buffers, as a number that stands for it. */
  private readonly sent = new Map<number, Map<string, string>>();
  /** The file that comes, and how much of it has. */
  private file: { id: number; come: number; parts: Array<Uint8Array<ArrayBuffer>> } | null = null;

  constructor(private readonly post: (data: SoundBytes, transfer: Transferable[]) => void) {}

  /** What the page read or rendered, for the app. */
  keep(id: number, channels: Array<Float32Array<ArrayBuffer>>): void {
    const size = channels.reduce((sum, one) => sum + one.length, 0);
    if (this.size + size > MAX_KEPT) return;
    this.size += size;
    this.kept.set(id, channels);
    // The page has it: what the app changes of it is sent there.
    this.sent.set(id, new Map());
  }

  /** A call of the app's side. Its arguments are what an app may have written. */
  call(args: readonly unknown[]): unknown {
    const [what, ...rest] = args;
    const [id, second, third, fourth] = rest.map(Number);
    if (!Number.isSafeInteger(id)) return null;
    switch (what) {
      case 'buffer':
        this.sent.set(id, new Map());
        this.post({ what, id, channels: second, length: third, rate: fourth }, []);
        return true;

      case 'samples': {
        const data = this.floats(rest[3]);
        const pieces = this.sent.get(id);
        if (!data || !pieces) return null;
        // An app may change a buffer it has the samples of at any time, so they come with every use of it, and go on when they are others.
        const [key, mark] = [`${second}/${third}`, markOf(data)];
        if (pieces.get(key) === mark) return false;
        pieces.set(key, mark);
        this.post({ what, id, channel: second, at: third, samples: data }, [data.buffer]);
        return true;
      }

      case 'read': {
        const channels = this.kept.get(id);
        const data = channels?.[second];
        if (!channels || !data) return null;
        const piece = data.subarray(third, third + fourth);
        const text = bytesToBase64(new Uint8Array(piece.buffer, piece.byteOffset, piece.byteLength));
        // The app has them from here on.
        if (third + fourth >= data.length) this.letGo(id, second);
        return text;
      }

      case 'decode': {
        // id, rate, keep, bytes in all, from, this piece.
        const [total, from] = [fourth, Number(rest[4])];
        if (from === 0) this.file = { id, come: 0, parts: [] };
        const { file } = this;
        // One piece after another: room is made for what has come, not for what is said to come.
        if (file?.id !== id || from !== file.come) return null;
        const large = !(total > 0 && total <= MAX_FILE_BYTES);
        const piece = bytesOf(large ? '' : String(rest[5] ?? ''));
        file.come += piece.length;
        file.parts.push(piece);
        if (!large && piece.length > 0 && file.come < total) return true;
        this.file = null;
        const bytes = new Uint8Array(!large && file.come === total ? total : 0);
        let at = 0;
        for (const part of bytes.length > 0 ? file.parts : []) { bytes.set(part, at); at += part.length; }
        const held = measure(bytes, second);
        this.post({ what, id, rate: second, keep: third === 1, bytes, ...held }, [bytes.buffer, ...held.pieces.map((one) => one.buffer)]);
        return true;
      }

      case 'block': {
        const channels = rest.slice(1, 33).map((text) => this.floats(text) ?? new Float32Array(0));
        this.post({ what, id, channels }, channels.map((one) => one.buffer));
        return true;
      }

      case 'drop':
        this.sent.delete(id);
        this.kept.get(id)?.forEach((_, channel) => this.letGo(id, channel));
        return true;

      default:
        return null;
    }
  }

  private letGo(id: number, channel: number): void {
    const channels = this.kept.get(id);
    this.size -= channels?.[channel]?.length ?? 0;
    if (channels) channels[channel] = null;
    if (channels?.every((one) => one === null)) this.kept.delete(id);
  }

  private floats(text: unknown): Float32Array<ArrayBuffer> | null {
    if (typeof text !== 'string') return null;
    const bytes = bytesOf(text);
    return new Float32Array(bytes.byteOffset % 4 === 0 ? bytes.buffer : bytes.slice().buffer, 0, bytes.byteLength >> 2);
  }
}

function bytesOf(text: string): Uint8Array<ArrayBuffer> {
  // A newer browser does it by itself, many times as fast.
  const { fromBase64 } = Uint8Array as unknown as { fromBase64?: (text: string) => Uint8Array<ArrayBuffer> };
  return fromBase64 ? fromBase64.call(Uint8Array, text) : (base64ToBytes(text) as Uint8Array<ArrayBuffer>);
}

/** Two sums over samples, which two different pieces do not share. */
function markOf(data: Float32Array<ArrayBuffer>): string {
  const words = new Int32Array(data.buffer, data.byteOffset, data.length);
  let [a, b] = [0x811c9dc5, 0x9e3779b9];
  for (const word of words) {
    a = Math.imul(a ^ word, 0x01000193);
    b = Math.imul(b ^ (word >>> 15) ^ word, 0x85ebca6b) + a | 0;
  }
  return `${words.length}:${a}:${b}`;
}
