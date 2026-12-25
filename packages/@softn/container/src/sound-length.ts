/**
 * How much sound a file holds, before a browser reads it.
 *
 * decodeAudioData() gives all of a file at once and cannot be stopped, and a file of a few
 * kilobytes may hold hours: a frame of silence takes a dozen bytes. So its frames are counted
 * here first, in the Worker. What a header claims is not believed: each kind is walked so that
 * the count is never far below what a reader could make of the file, and for a file as a
 * program writes it, it is close to what is there.
 *
 * Of AAC only a decoder can tell: a block of sound has no length written on it, and any number
 * may lie in one packet. A file of it that could hold too much is cut into pieces which could
 * not, for the page to read one by one first (sound-graph.ts) and to stop where it is enough.
 *
 * Kinds that no browser has in common are none here, as canPlayType() says of them.
 */
/** MAX_FILE_SAMPLES of sound-nodes.ts, said again: this file is in the worker of every app, and an import would bring the table of nodes with it, which comes with the first sound. */
export const FILE_SAMPLES = 128 * 1024 * 1024;

type Bytes = Uint8Array<ArrayBuffer>;
/** Samples a file holds at most, all its channels together: none for what is no sound. */
export interface Held { samples: number | null; /** To be read first, as only that says how much there is. */ pieces: Bytes[] }

const MPEG_RATES = [44100, 48000, 32000];
const MPEG_BITS: Record<string, readonly number[]> = {
  '1/1': [32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448], '1/2': [32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
  '1/3': [32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], '2/1': [32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
  '2/2': [8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160], '2/3': [8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};
const AAC_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
const FLAC_RATES = [0, 88200, 176400, 192000, 8000, 16000, 22050, 24000, 32000, 44100, 48000, 96000];
/** What a byte of AAC makes at most: a block of four bytes is 1024 samples, and may be doubled in rate and again in channels. */
const AAC_BYTE = 1024;
/** Bytes of AAC that make no more than a file may hold, for its rate. */
const aacBytes = (own: number, rate: number): number => FILE_SAMPLES / (AAC_BYTE * Math.max(1, rate / own));
/** Boxes a file of the MP4 kind may begin with. */
const MP4_FIRST = /^(?:ftyp|styp|moov|mdat|free|skip|wide|pnot|udta|junk|pict|uuid)$/;
/** Boxes that hold others, and in which a reader finds the tables of a track. */
const MP4_WITHIN = /^(?:moov|trak|mdia|minf|stbl|moof|traf|edts|dinf|tref|udta|mvex|ilst|meta|strk|strd|gmhd)$/;

/** What a file holds at the rate it is wanted in. */
export function measure(file: Bytes, rate: number): Held {
  let start = 0;
  // Any number of ID3 tags before it are passed over by all readers: of what is right for a tag, and is none otherwise.
  while (textAt(file, start, 3) === 'ID3' && start + 10 < file.length && file[start + 3] < 255 && file[start + 4] < 255 && !((file[start + 6] | file[start + 7] | file[start + 8] | file[start + 9]) & 128)) {
    const size = [6, 7, 8, 9].reduce((sum, at) => sum * 128 + file[start + at], 0);
    start += 10 + size + (file[start + 5] & 16 ? 10 : 0);
  }
  const it = start === 0 ? file : file.subarray(start);
  const first = textAt(it, 0, 4);
  const pieces: Bytes[] = [];
  const sum = first === 'RIFF' || first === 'RF64' || first === 'BW64' ? wave(it, rate)
    // Of the other order of bytes: for some readers it is a sound, for others none.
    : first === 'RIFX' ? null
      : first === 'fLaC' ? flac(it, rate, big(it, 18, 3) >> 4)
        : first === 'OggS' ? ogg(it, rate)
          : first === '\x1aE\xdf\xa3' ? webm(it, rate)
            : MP4_FIRST.test(textAt(it, 4, 4)) ? mp4(it, rate, pieces)
              : bare(it, rate, pieces);
  return sum !== null && sum > 0 && Number.isFinite(sum) ? { samples: Math.ceil(sum), pieces } : { samples: null, pieces: [] };
}

function textAt(b: Uint8Array, at: number, many: number): string {
  return String.fromCharCode(...b.subarray(at, at + many));
}
const big = (b: Uint8Array, at: number, many: number): number => {
  let n = 0;
  for (let i = 0; i < many; i++) n = n * 256 + (b[at + i] ?? 0);
  return n;
};
const little = (b: Uint8Array, at: number, many: number): number => {
  let n = 0;
  for (let i = many - 1; i >= 0; i--) n = n * 256 + (b[at + i] ?? 0);
  return n;
};
/** Frames of a rate as those of another. A rate of nothing makes any sound endless. */
const as = (frames: number, own: number, rate: number): number => frames * Math.max(1, rate / own);

/** WAV: of its bytes each is a sample at most, or two of the packed kinds. */
function wave(b: Uint8Array, rate: number): number | null {
  if (textAt(b, 8, 4) !== 'WAVE') return null;
  let most: number | null = null;
  for (let at = 12; at + 8 <= b.length;) {
    const size = little(b, at + 4, 4);
    if (textAt(b, at, 4) === 'fmt ') {
      const tag = little(b, at + 8, 2);
      const kind = tag === 0xfffe ? little(b, at + 32, 2) : tag;
      const bytes = Math.max(1, little(b, at + 22, 2) >> 3);
      const own = little(b, at + 12, 4);
      const samples = kind === 1 || kind === 3 ? b.length / bytes : kind === 6 || kind === 7 ? b.length : kind === 2 || kind === 17 ? b.length * 2 : null;
      const sum = samples !== null ? as(samples, own, rate) : kind === 0x55 ? mpeg(b, rate) : null;
      if (sum === null) return null;
      most = Math.max(most ?? 0, sum);
    }
    at += 8 + size + (size & 1);
  }
  return most;
}

/** Frames without a file around them: MP3, AAC, or a FLAC whose first bytes are those of some AAC too. Or boxes no reader has a name for, before those of an MP4. */
function bare(b: Bytes, rate: number, pieces: Bytes[]): number {
  if (!beginsAsMp3(b)) {
    // AAC, or something a reader may find AAC in.
    let [from, load] = [0, 0];
    for (let at = 0; at < b.length;) {
      const found = adts(b, at);
      const next = found && (at + found.bytes >= b.length ? found : adts(b, at + found.bytes));
      const step = found && next && next.own === found.own ? Math.min(found.bytes, b.length - at) : 1;
      const share = step / aacBytes(step > 1 && found ? found.own : AAC_RATES[AAC_RATES.length - 1], rate);
      if (load + share > 1) { pieces.push(b.slice(from, at)); [from, load] = [at, 0]; }
      load += share;
      at += step;
    }
    if (pieces.length > 0) pieces.push(b.slice(from));
  }
  return Math.max(mpeg(b, rate), flac(b, rate, 0), mp4(b, rate, pieces) ?? 0);
}

/** Frames of MP3 one after another from the start, as many as every reader is sure by: or all there are. */
function beginsAsMp3(b: Uint8Array): boolean {
  let at = 0;
  while (at < b.length && b[at] === 0) at++;
  for (let many = 0; many < 8; many++) {
    if (many > 0 && at >= b.length - 4) return true;
    const found = b[at] === 0xff && b[at + 1] >= 0xe0 && b[at + 1] & 6 ? mpegFrame(b, at, 0) : null;
    if (!found) return false;
    at += found[0];
  }
  return true;
}

/**
 * MP3 (and its two older kinds) and raw AAC. Frames say how long they are, so from every place
 * where one could begin the most is taken that could follow: whatever a reader takes for the
 * first, it finds no more.
 */
function mpeg(b: Uint8Array, rate: number): number {
  const ahead = new Float64Array(16_384);
  let most = 0;
  for (let at = b.length - 5; at >= 0; at--) {
    if (b[at] === 0xff && b[at + 1] >= 0xe0) {
      const found = b[at + 1] & 6 ? mpegFrame(b, at, rate) : aacFrame(b, at, rate);
      if (found) most = Math.max(most, found[1] + (at + found[0] < b.length ? ahead[(at + found[0]) & 16_383] : 0));
    }
    ahead[at & 16_383] = most;
  }
  return most;
}

function mpegFrame(b: Uint8Array, at: number, rate: number): [bytes: number, samples: number] | null {
  const version = (b[at + 1] >> 3) & 3;
  const layer = 4 - ((b[at + 1] >> 1) & 3);
  const [bits, ratio] = [b[at + 2] >> 4, (b[at + 2] >> 2) & 3];
  if (version === 1 || bits === 0 || bits === 15 || ratio === 3) return null;
  const own = MPEG_RATES[ratio] / (version === 3 ? 1 : version === 2 ? 2 : 4);
  const speed = MPEG_BITS[`${version === 3 ? 1 : 2}/${layer}`][bits - 1] * 1000;
  const pad = (b[at + 2] >> 1) & 1;
  const frames = layer === 1 ? 384 : layer === 3 && version !== 3 ? 576 : 1152;
  const bytes = layer === 1 ? (Math.floor((12 * speed) / own) + pad) * 4 : Math.floor(((frames / 8) * speed) / own) + pad;
  return [bytes, as(frames, own, rate) * (b[at + 3] >> 6 === 3 ? 1 : 2)];
}

function aacFrame(b: Uint8Array, at: number, rate: number): [bytes: number, samples: number] | null {
  const found = adts(b, at);
  return found && [found.bytes, as(1024 * ((b[at + 6] & 3) + 1), found.own, rate) * aacChannels(((b[at + 2] & 1) << 2) | (b[at + 3] >> 6))];
}
function adts(b: Uint8Array, at: number): { bytes: number; own: number } | null {
  if (b[at] !== 0xff || (b[at + 1] & 0xf6) !== 0xf0) return null;
  const own = AAC_RATES[(b[at + 2] >> 2) & 15];
  const bytes = ((b[at + 3] & 3) << 11) | (b[at + 4] << 3) | (b[at + 5] >> 5);
  return own && bytes >= 7 ? { bytes, own } : null;
}
/** One channel may become two (parametric stereo); 0 is told of elsewhere in the file. */
const aacChannels = (told: number): number => (told === 0 || told === 7 ? 8 : Math.max(2, told));

/** FLAC: a frame does not say how long it is, but its head has a sum over it which a reader checks. Each such head counts. */
function flac(b: Uint8Array, rate: number, told: number): number {
  let sum = 0;
  for (let at = b.indexOf(0xff); at >= 0 && at + 5 < b.length; at = b.indexOf(0xff, at + 1)) {
    if ((b[at + 1] & 0xfe) !== 0xf8) continue;
    const [size, ratio, channels] = [b[at + 2] >> 4, b[at + 2] & 15, b[at + 3] >> 4];
    if (size === 0 || ratio === 15 || channels > 10 || b[at + 3] & 1) continue;
    // Its number, written as a letter of UTF-8 is.
    const ones = Math.clz32(~(b[at + 4] << 24));
    let end = at + 4 + Math.max(1, ones);
    let frames = size === 1 ? 192 : size < 6 ? 576 << (size - 2) : 256 << (size - 8);
    if (size === 6 || size === 7) { frames = big(b, end, size - 5) + 1; end += size - 5; }
    let own = FLAC_RATES[ratio] || told;
    if (ratio > 11) { own = big(b, end, ratio === 12 ? 1 : 2) * [1000, 1, 10][ratio - 12]; end += ratio === 12 ? 1 : 2; }
    if (end >= b.length || crc8(b, at, end) !== b[end]) continue;
    // Without a rate it is no head, but bytes that look like one.
    sum += as(frames, own || 8000, rate) * (channels > 7 ? 2 : channels + 1);
  }
  return sum;
}
function crc8(b: Uint8Array, from: number, to: number): number {
  let sum = 0;
  for (let at = from; at < to; at++) {
    sum ^= b[at];
    for (let bit = 0; bit < 8; bit++) sum = sum & 128 ? ((sum << 1) ^ 7) & 255 : sum << 1;
  }
  return sum;
}

/** What a packet of a stream holds at most: known once its first is read. */
interface Stream { most: (packet: Uint8Array) => number; channels: number; rate: number; flac?: boolean }

/** What the first packet of a stream begins with. */
const HEADS = new Set([0x4f, 0x01, 0x7f]);
/** A stream by its first packet, as Ogg has it and as a WebM keeps it beside. */
function streamOf(b: Uint8Array): Stream | null {
  if (textAt(b, 0, 8) === 'OpusHead') return { most: opus, channels: b[9] || 1, rate: 48_000 };
  // Two packets overlap by half: one gives half the longest at most.
  if (textAt(b, 0, 7) === '\x01vorbis') return { most: () => 2 ** ((b[28] >> 4) - 1), channels: b[11], rate: little(b, 12, 4) };
  if (textAt(b, 0, 5) === '\x7fFLAC') return { most: () => big(b, 19, 2), channels: ((b[29] >> 1) & 7) + 1, rate: big(b, 27, 3) >> 4, flac: true };
  return null;
}
function opus(packet: Uint8Array): number {
  const kind = packet[0] >> 3;
  const one = kind < 12 ? [480, 960, 1920, 2880][kind & 3] : kind < 16 ? [480, 960][kind & 1] : [120, 240, 480, 960][kind & 3];
  const many = (packet[0] & 3) === 0 ? 1 : (packet[0] & 3) < 3 ? 2 : (packet[1] ?? 0) & 63;
  return Math.min(5760, one * many);
}

/** Ogg: every page counts, wherever it lies, for the packets that begin on it. */
function ogg(b: Uint8Array, rate: number): number | null {
  // One serial may have several heads, one after another or where a reader sees none: the most counts.
  const streams = new Map<number, Stream[]>();
  let [sum, seen] = [0, 0];
  for (let at = 0; at >= 0 && at + 27 < b.length; at = b.indexOf(0x4f, at + 1)) {
    if (textAt(b, at, 4) !== 'OggS') continue;
    const [serial, parts] = [little(b, at + 14, 4), b[at + 26]];
    let from = at + 27 + parts;
    let begins = !(b[at + 5] & 1);
    // Pages do not lie in one another. Where they seem to, there is no end to them.
    if ((seen += parts) > b.length) return null;
    for (let part = 0; part < parts; part++) {
      const size = b[at + 27 + part];
      if (begins && size > 0 && from < b.length) {
        const packet = b.subarray(from, from + 255);
        const first = HEADS.has(b[from]) ? streamOf(packet) : null;
        const known = streams.get(serial) ?? [];
        if (first) streams.set(serial, [...known, first]);
        if (known.length > 64) return null;
        if (known.length > 0) sum += Math.max(...known.map((one) => as(one.most(packet), one.rate, rate) * one.channels));
      }
      from += size;
      begins = size < 255;
    }
  }
  const packed = [...streams.values()].flat().filter((one) => one.flac);
  // More than one frame may lie in a packet.
  return streams.size > 0 ? Math.max(sum, ...packed.map((one) => flac(b, rate, one.rate))) : null;
}

/** WebM: its elements lie in one another, and each block of a sound track counts. Gone through twice: a track may be told of after its blocks. */
function webm(b: Uint8Array, rate: number): number | null {
  const tracks: Array<{ id: number; kind: string; beside: Uint8Array | null }> = [];
  let track = tracks[0];
  const read = inWebm(b, (id, from, size) => {
    if (id === 0xae) tracks.push((track = { id: 0, kind: '', beside: null }));
    else if (!track) return;
    else if (id === 0xd7) track.id = big(b, from, Math.min(size, 8));
    else if (id === 0x86) track.kind = textAt(b, from, Math.min(size, 32));
    else if (id === 0x63a2) track.beside = b.subarray(from, from + size);
  });
  if (!read) return null;
  const streams = new Map<number, Stream>();
  for (const { id, kind, beside } of tracks) {
    if (!kind.startsWith('A_')) continue;
    // An Opus or a Vorbis is known by what lies beside it. Another kind of sound is not for a WebM, and no two tracks have one number.
    const lies = !beside || tracks.filter((one) => one.id === id).length > 1 ? -1 : kind.startsWith('A_OPUS') ? 0 : kind.startsWith('A_VORBIS') ? indexOf(beside, '\x01vorbis') : -1;
    const stream = lies < 0 ? null : streamOf((beside as Uint8Array).subarray(lies));
    if (!stream) return null;
    streams.set(id, stream);
  }
  let sum = 0;
  inWebm(b, (id, from, size) => {
    if (id !== 0xa3 && id !== 0xa1) return;
    const [of, bytes] = webmNumber(b, from, false);
    const stream = streams.get(of);
    if (!stream) return;
    const packet = b.subarray(from + bytes + 3, from + size);
    // Several may lie in one block.
    const many = b[from + bytes + 2] & 6 ? packet[0] + 1 : 0;
    sum += as(many ? many * (stream.most === opus ? 5760 : stream.most(packet)) : stream.most(packet), stream.rate, rate) * stream.channels;
  });
  return sum;
}
const WEBM_WITHIN = [0x18538067, 0x1f43b675, 0xa0, 0x1654ae6b, 0xae, 0xe1];
/** Each element of a WebM. False for one whose bytes are packed again: not in a WebM, and not to be counted. */
function inWebm(b: Uint8Array, see: (id: number, from: number, size: number) => void): boolean {
  for (let at = 0; at < b.length;) {
    const [id, long] = webmNumber(b, at, true);
    const [size, wide] = long ? webmNumber(b, at + long, false) : [0, 0];
    if (!wide) { at++; continue; }
    if (id === 0x6d80) return false;
    at += long + wide;
    see(id, at, size);
    if (!WEBM_WITHIN.includes(id)) at += size;
  }
  return true;
}
function webmNumber(b: Uint8Array, at: number, keep: boolean): [value: number, bytes: number] {
  const bytes = Math.clz32(b[at] << 24) + 1;
  if (bytes > 8) return [0, 0];
  // The mark of its length is taken off first: eight bytes are more than a number here holds.
  return [(keep ? b[at] : b[at] & (255 >> bytes)) * 256 ** (bytes - 1) + big(b, at + 1, bytes - 1), bytes];
}
function indexOf(b: Uint8Array, text: string, from = 0): number {
  for (let at = b.indexOf(text.charCodeAt(0), from); at >= 0; at = b.indexOf(text.charCodeAt(0), at + 1)) if (textAt(b, at, text.length) === text) return at;
  return -1;
}

/** What the packets of an MP4's track may be, in frames, and what of the others is no sound. */
const MP4_KINDS: Readonly<Record<string, number>> = { mp4a: 1024, Opus: 5760, '.mp3': 1152, alac: 4096, fLaC: 65_535 };
const MP4_NO_SOUND = /^(?:mp4s|text|tx3g|sbtl|tmcd|rtp |c[67]08|wvtt|stpp|met[tx])$/;
/** An AAC as its file has it. `type` is none for one that has no like among raw frames. */
interface Aac { own: number; channels: number; frames: number; type: number | null; place: number; config: number }
interface Track {
  id: number; packets: number; each: number; aac: Aac | null; mp3: boolean;
  /** It is a picture's, and has what is of no kind of sound. */
  picture: boolean; odd: boolean;
  /** Where its tables lie: how long its packets are (and in how many bits, if few), where they are, and how many together. */
  sizes: number; bits: number; offsets: number; runs: number;
  /** Packets of its parts. */
  parts: Array<[at: number, size: number]>;
}

/** MP4: its tables say how many packets a track has, as a whole or a part at a time, in any order. */
function mp4(b: Bytes, rate: number, pieces: Bytes[]): number | null {
  const tracks: Track[] = [];
  /** The size of a track's packets where its parts do not say. */
  const usual = new Map<number, number>();
  let [parts, moof, wrong, flacs] = [0, 0, false, 0];
  let part = { id: 0, base: 0, next: 0, size: 0 };
  const walk = (start: number, to: number, track: Track | undefined, deep: number): void => {
    if (deep > 12) wrong = true;
    for (let at = start; at + 8 <= to && !wrong;) {
      const kind = textAt(b, at + 4, 4);
      let [size, head] = [big(b, at, 4), 8];
      if (size === 1) [size, head] = [big(b, at + 8, 8), 16];
      if (size === 0) size = to - at;
      if (size < head) return;
      const [from, end] = [at + head, Math.min(to, at + size)];
      if (kind === 'cmov') wrong = true;
      else if (kind === 'trak') {
        tracks.push({ id: 0, packets: 0, each: 0, aac: null, mp3: false, picture: false, odd: false, sizes: 0, bits: 0, offsets: 0, runs: 0, parts: [] });
        walk(from, end, tracks[tracks.length - 1], deep + 1);
      } else if (MP4_WITHIN.test(kind)) {
        if (kind === 'moof') moof = at;
        if (kind === 'traf') part = { id: 0, base: moof, next: moof, size: 0 };
        walk(from, end, track, deep + 1);
        // Some have four bytes before what is in them.
        if (kind === 'meta') walk(from + 4, end, track, deep + 1);
      } else if (kind === 'tkhd' && track) track.id = big(b, from + (b[from] === 1 ? 20 : 12), 4);
      else if (kind === 'hdlr' && track && !/^(?:url |alis|md(?:ir|ta))$/.test(textAt(b, from + 8, 4))) track.picture = textAt(b, from + 8, 4) === 'vide';
      else if (kind === 'stsd' && track) {
        const many = big(b, from + 4, 4);
        for (let one = 0, its = from + 8; one < many && its + 16 <= end; one++) {
          const long = big(b, its, 4);
          if (long < 16) break;
          flacs = Math.max(flacs, entry(b.subarray(its, Math.min(end, its + long)), track, rate));
          its += long;
        }
      } else if ((kind === 'stsz' || kind === 'stz2') && track) {
        track.packets += big(b, from + 8, 4);
        [track.sizes, track.bits] = [track.sizes === 0 ? from : -1, kind === 'stz2' ? b[from + 7] : 0];
      } else if ((kind === 'stco' || kind === 'co64') && track) track.offsets = track.offsets === 0 ? (kind === 'stco' ? from : -from) : NaN;
      else if (kind === 'stsc' && track) track.runs = track.runs === 0 ? from : NaN;
      else if (kind === 'trex') usual.set(big(b, from + 4, 4), big(b, from + 16, 4));
      else if (kind === 'tfhd') {
        const flags = big(b, from + 1, 3);
        let its = from + 8;
        part.id = big(b, from + 4, 4);
        if (flags & 1) { part.base = part.next = big(b, its, 8); its += 8; }
        its += (flags & 2 ? 4 : 0) + (flags & 8 ? 4 : 0);
        part.size = flags & 16 ? big(b, its, 4) : usual.get(part.id) ?? 0;
      } else if (kind === 'trun') {
        const many = big(b, from + 4, 4);
        parts += many;
        const flags = big(b, from + 1, 3);
        const wide = [0x100, 0x200, 0x400, 0x800].filter((flag) => flags & flag).length * 4;
        const its = from + 8 + (flags & 1 ? 4 : 0) + (flags & 4 ? 4 : 0);
        // More packets than there are bytes, or than their box has room for.
        if (parts > b.length || its + many * wide > end) { wrong = true; return; }
        if (flags & 1) part.next = part.base + (big(b, from + 8, 4) | 0);
        const of = tracks.find((one) => one.id === part.id);
        for (let one = 0; of?.aac && one < many; one++) {
          const long = flags & 0x200 ? big(b, its + one * wide + (flags & 0x100 ? 4 : 0), 4) : part.size;
          of.parts.push([part.next, long]);
          part.next += long;
        }
      }
      at += size;
    }
  };
  walk(0, b.length, undefined, 0);
  for (const one of tracks) if (one.odd && !one.picture) one.each = Infinity;
  if (wrong || !tracks.some((one) => one.each > 0)) return null;
  const most = tracks.reduce((sum, one) => sum + one.packets * one.each, 0) + parts * Math.max(...tracks.map((one) => one.each));
  for (const track of tracks) if (track.aac && !proof(b, track, track.aac, rate, pieces)) return null;
  // More than one frame may lie in a packet of these.
  return Math.max(most, flacs > 0 ? flac(b, rate, flacs) : 0, tracks.some((one) => one.mp3) ? mpeg(b, rate) : 0);
}

/** One of the kinds of sound a track has: counted for it. Answers the rate of a FLAC. */
function entry(b: Uint8Array, track: Track, rate: number): number {
  const what = textAt(b, 4, 4);
  let [own, channels, frames] = [big(b, 32, 2), Math.max(2, big(b, 24, 2)), MP4_KINDS[what] ?? 0];
  let flacs = 0;
  if (frames === 0) {
    // A picture's track, or a text's, is of no kind of sound. What else there is may be one, and is not known.
    if (!MP4_NO_SOUND.test(what)) track.odd = true;
    return 0;
  }
  if (what === 'Opus') own = 48_000;
  if (what === 'alac') {
    // Its own box has the name of the kind, and says how long a packet is.
    const lies = indexOf(b.subarray(8), 'alac');
    if (lies >= 0) frames = Math.max(frames, big(b, lies + 16, 4));
  }
  if (what === 'fLaC') {
    // Wherever something looks like its description: which one a reader takes is not known.
    frames = 0;
    for (let lies = indexOf(b, 'dfLa'); lies >= 0; lies = indexOf(b, 'dfLa', lies + 1)) {
      const its = big(b, lies + 22, 3) >> 4;
      [own, flacs, frames] = [flacs === 0 ? its : Math.min(own, its), Math.max(flacs, its), Math.max(frames, big(b, lies + 14, 2))];
      channels = Math.max(channels, ((b[lies + 24] >> 1) & 7) + 1);
    }
    if (frames === 0) own = 0;
  }
  if (what === '.mp3') track.mp3 = true;
  let each = as(frames || 1, own, rate) * channels;
  if (what === 'mp4a') {
    each = 0;
    for (let lies = indexOf(b, 'esds'); lies >= 0; lies = indexOf(b, 'esds', lies + 1)) {
      const its = esds(b, lies);
      if (its === 'mp3') {
        track.mp3 = true;
        each = Math.max(each, as(1152, own, rate) * channels);
      }
      else if (!its || track.aac) each = Infinity;
      else {
        track.aac = its;
        each = Math.max(each, as(its.frames, its.own, rate) * its.channels);
      }
    }
    if (each === 0) each = Infinity;
  }
  track.each = Math.max(track.each, each);
  return flacs;
}
/** An AAC's own account of itself, in descriptions each with its length: or of an MP3 which goes by the same name. */
function esds(b: Uint8Array, lies: number): Aac | 'mp3' | null {
  for (let at = lies + 8; at < b.length;) {
    const tag = b[at++];
    while (b[at] & 128) at++;
    at++;
    if (tag === 3) at += 3;
    else if (tag === 4) {
      if (b[at] === 0x69 || b[at] === 0x6b) return 'mp3';
      if (b[at] !== 0x40 && (b[at] < 0x66 || b[at] > 0x68)) return null;
      at += 13;
    } else if (tag === 5) {
      const bits = big(b, at, 6);
      let read = 0;
      const take = (many: number): number => { read += many; return Math.floor(bits / 2 ** (48 - read)) % 2 ** many; };
      const kind = take(5);
      let type = kind === 31 ? 32 + take(6) : kind;
      const place = take(4);
      const own = place === 15 ? take(24) : AAC_RATES[place] ?? 0;
      const config = take(4);
      if (type === 5 || type === 29) {
        // Told beside, a second half of what is heard. The first is what the packets are.
        if (take(4) === 15) type = 32;
        else type = take(5);
      }
      const plain = type >= 1 && type <= 4 && place < 13 && config > 0 && config < 8 && take(1) === 0;
      return { own, channels: aacChannels(config), frames: type > 31 ? 4096 : 1024, type: plain ? type : null, place, config };
    } else return null;
  }
  return null;
}

/** Whether an AAC track holds no more than it says, or how that is found out: its packets as raw frames, in pieces. */
function proof(b: Bytes, track: Track, aac: Aac, rate: number, pieces: Bytes[]): boolean {
  const room = aacBytes(aac.own, rate);
  const packets = [...track.parts];
  if (track.packets > 0) {
    const { sizes, bits, runs, packets: many } = track;
    if (!(sizes > 0 && runs > 0 && track.offsets)) return false;
    const [all, step] = [Math.abs(track.offsets), track.offsets < 0 ? 8 : 4];
    const [one, chunks, kinds] = [bits ? 0 : big(b, sizes + 4, 4), big(b, all + 4, 4), big(b, runs + 4, 4)];
    const each = bits ? bits / 8 : 4;
    if (many > b.length || (one === 0 && many * each > b.length) || chunks * step > b.length) return false;
    const sizeOf = (nth: number): number => one || (each < 1 ? (b[sizes + 12 + (nth >> 1)] >> (nth & 1 ? 0 : 4)) & 15 : big(b, sizes + 12 + each * nth, each));
    for (let chunk = 0, run = 0, nth = 0; chunk < chunks && nth < many; chunk++) {
      while (run + 1 < kinds && big(b, runs + 8 + 12 * (run + 1), 4) <= chunk + 1) run++;
      let at = big(b, all + 8 + step * chunk, step);
      for (let its = big(b, runs + 12 + 12 * run, 4); its > 0 && nth < many; its--, nth++) {
        const size = sizeOf(nth);
        packets.push([at, size]);
        at += size;
      }
    }
  }
  let bytes = 0;
  for (const [at, size] of packets) {
    // One that is not all there is not read.
    if (at < 0 || at + size > b.length) continue;
    bytes += size;
    // One longer than AAC has, or more than there are bytes, as they lie in one another: made by nobody who wants it heard.
    if (size > 8184 || bytes > b.length) return false;
  }
  if (bytes <= room) return true;
  if (aac.type === null) return false;
  let [piece, load]: [Array<[number, number]>, number] = [[], 0];
  const cut = (): void => {
    const out = new Uint8Array(load);
    let to = 0;
    for (const [at, size] of piece) {
      const long = size + 7;
      out.set([0xff, 0xf1, (((aac.type as number) - 1) << 6) | (aac.place << 2) | (aac.config >> 2), ((aac.config & 3) << 6) | (long >> 11), (long >> 3) & 255, ((long & 7) << 5) | 31, 252], to);
      out.set(b.subarray(at, at + size), to + 7);
      to += long;
    }
    pieces.push(out);
    [piece, load] = [[], 0];
  };
  for (const [at, size] of packets) {
    if (at < 0 || at + size > b.length) continue;
    if (load + size + 7 > room) cut();
    piece.push([at, size]);
    load += size + 7;
  }
  if (piece.length > 0) cut();
  return true;
}
