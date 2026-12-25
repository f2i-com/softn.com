/**
 * How much sound a file holds, before a browser reads it.
 *
 * decodeAudioData() gives all of a file at once and cannot be stopped, and a file of a few
 * kilobytes may hold hours: a frame of silence takes a dozen bytes. So its frames are counted
 * here first, in the Worker. What a header claims is not believed: each kind is walked so that
 * the count is never far below what a reader could make of the file, and for a file as a
 * program writes it, it is close to what is there.
 *
 * Kinds that no browser has in common are none here, as canPlayType() says of them.
 */

const MPEG_RATES = [44100, 48000, 32000];
const MPEG_BITS: Record<string, readonly number[]> = {
  '1/1': [32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448], '1/2': [32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
  '1/3': [32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], '2/1': [32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
  '2/2': [8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160], '2/3': [8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};
const AAC_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
const FLAC_RATES = [0, 88200, 176400, 192000, 8000, 16000, 22050, 24000, 32000, 44100, 48000, 96000];
/** Boxes a file of the MP4 kind may begin with. */
const MP4_FIRST = /^(?:ftyp|styp|moov|mdat|free|skip|wide|pnot|udta|junk|pict|uuid)$/;
const MP4_WITHIN = /^(?:moov|trak|mdia|minf|stbl|moof|traf)$/;

/** Samples of a file, all its channels together, at the rate it is wanted in. None for what is no file of a known kind. */
export function samplesIn(file: Uint8Array, rate: number): number | null {
  let start = 0;
  // Any number of ID3 tags before it are passed over by all readers.
  while (textAt(file, start, 3) === 'ID3' && start + 10 < file.length) {
    const size = [6, 7, 8, 9].reduce((sum, at) => sum * 128 + (file[start + at] & 127), 0);
    start += 10 + size + (file[start + 5] & 16 ? 10 : 0);
  }
  const it = start === 0 ? file : file.subarray(start);
  const first = textAt(it, 0, 4);
  const sum = first === 'RIFF' || first === 'RF64' ? wave(it, rate)
    : first === 'fLaC' ? flac(it, rate)
      : first === 'OggS' ? ogg(it, rate)
        : first === '\x1aE\xdf\xa3' ? webm(it, rate)
          : MP4_FIRST.test(textAt(it, 4, 4)) ? mp4(it, rate)
            // The first bytes of a raw FLAC are those of some AAC too.
            : Math.max(mpeg(it, rate), flac(it, rate));
  return sum !== null && sum > 0 && Number.isFinite(sum) ? Math.ceil(sum) : null;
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
  const own = AAC_RATES[(b[at + 2] >> 2) & 15];
  const bytes = ((b[at + 3] & 3) << 11) | (b[at + 4] << 3) | (b[at + 5] >> 5);
  if (b[at + 1] < 0xf0 || !own || bytes < 7) return null;
  return [bytes, as(1024 * ((b[at + 6] & 3) + 1), own, rate) * aacChannels(((b[at + 2] & 1) << 2) | (b[at + 3] >> 6))];
}
/** One channel may become two (parametric stereo); 0 is told of elsewhere in the file. */
const aacChannels = (told: number): number => (told === 0 || told === 7 ? 8 : Math.max(2, told));

/** FLAC: a frame does not say how long it is, but its head has a sum over it which a reader checks. Each such head counts. */
function flac(b: Uint8Array, rate: number): number {
  const told = textAt(b, 0, 4) === 'fLaC' ? big(b, 18, 3) >> 4 : 0;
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
    sum += as(frames, own, rate) * (channels > 7 ? 2 : channels + 1);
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
interface Stream { most: (packet: Uint8Array) => number; channels: number; rate: number }

/** What the first packet of a stream begins with. */
const HEADS = new Set([0x4f, 0x01, 0x7f]);
/** A stream by its first packet, as Ogg has it and as a WebM keeps it beside. */
function streamOf(b: Uint8Array): Stream | null {
  if (textAt(b, 0, 8) === 'OpusHead') return { most: opus, channels: b[9] || 1, rate: 48_000 };
  // Two packets overlap by half: one gives half the longest at most.
  if (textAt(b, 0, 7) === '\x01vorbis') return { most: () => 2 ** ((b[28] >> 4) - 1), channels: b[11], rate: little(b, 12, 4) };
  if (textAt(b, 0, 5) === '\x7fFLAC') return { most: () => big(b, 19, 2), channels: ((b[29] >> 1) & 7) + 1, rate: big(b, 27, 3) >> 4 };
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
  const streams = new Map<number, Stream>();
  let sum = 0;
  for (let at = 0; at >= 0 && at + 27 < b.length; at = b.indexOf(0x4f, at + 1)) {
    if (textAt(b, at, 4) !== 'OggS') continue;
    const [serial, parts] = [little(b, at + 14, 4), b[at + 26]];
    let from = at + 27 + parts;
    let begins = !(b[at + 5] & 1);
    for (let part = 0; part < parts; part++) {
      const size = b[at + 27 + part];
      if (begins && size > 0 && from < b.length) {
        const packet = b.subarray(from, from + 255);
        const first = HEADS.has(b[from]) ? streamOf(packet) : null;
        if (first) streams.set(serial, first);
        const stream = first ? undefined : streams.get(serial);
        if (stream) sum += as(stream.most(packet), stream.rate, rate) * stream.channels;
      }
      from += size;
      begins = size < 255;
    }
  }
  return streams.size > 0 ? sum : null;
}

/** WebM: its elements lie in one another, and each block of a sound track counts. */
function webm(b: Uint8Array, rate: number): number | null {
  const WITHIN = [0x18538067, 0x1f43b675, 0xa0, 0x1654ae6b, 0xae, 0xe1];
  const tracks = new Map<number, Stream>();
  let track = { id: 0, kind: '' };
  let sum = 0;
  const number = (at: number, keep: boolean): [value: number, bytes: number] => {
    const bytes = Math.clz32(b[at] << 24) + 1;
    if (bytes > 8) return [0, 0];
    // The mark of its length is taken off first: eight bytes are more than a number here holds.
    return [(keep ? b[at] : b[at] & (255 >> bytes)) * 256 ** (bytes - 1) + big(b, at + 1, bytes - 1), bytes];
  };
  const name = (): void => {
    // An Opus or a Vorbis is known by what lies beside it. Another kind of sound is not for a WebM.
    if (track.kind.startsWith('A_') && !/^A_(?:OPUS|VORBIS)/.test(track.kind)) sum = Infinity;
  };
  for (let at = 0; at < b.length;) {
    const [id, long] = number(at, true);
    const [size, wide] = long ? number(at + long, false) : [0, 0];
    if (!wide) { at++; continue; }
    const from = at + long + wide;
    if (WITHIN.includes(id)) {
      if (id === 0xae) track = { id: 0, kind: '' };
      at = from;
      continue;
    }
    if (id === 0xd7) track.id = big(b, from, Math.min(size, 8));
    else if (id === 0x86) { track.kind = textAt(b, from, Math.min(size, 32)); name(); }
    // Its bytes are packed again: not in a WebM, and not to be counted.
    else if (id === 0x6d80) return null;
    else if (id === 0x63a2) {
      const beside = b.subarray(from, from + size);
      const head = track.kind.startsWith('A_OPUS') ? 0 : indexOf(beside, '\x01vorbis');
      const stream = head < 0 ? null : streamOf(beside.subarray(head));
      if (stream) tracks.set(track.id, stream);
    } else if (id === 0xa3 || id === 0xa1) {
      const [of, bytes] = number(from, false);
      const stream = tracks.get(of);
      const laced = b[from + bytes + 2] & 6;
      const packet = b.subarray(from + bytes + 3, from + size);
      if (stream) sum += as(laced ? (packet[0] + 1) * (stream.most === opus ? 5760 : stream.most(packet)) : stream.most(packet), stream.rate, rate) * stream.channels;
    }
    at = from + size;
  }
  return tracks.size > 0 ? sum : null;
}
function indexOf(b: Uint8Array, text: string): number {
  for (let at = b.indexOf(text.charCodeAt(0)); at >= 0; at = b.indexOf(text.charCodeAt(0), at + 1)) if (textAt(b, at, text.length) === text) return at;
  return -1;
}

/** MP4: its tables say how many packets a track has, as a whole or a part at a time, in any order. */
function mp4(b: Uint8Array, rate: number): number | null {
  const KINDS: Record<string, number> = { mp4a: 1024, Opus: 5760, '.mp3': 1152, alac: 4096, fLaC: 65_535 };
  const tracks: Array<{ packets: number; each: number }> = [];
  let parts = 0;
  for (let at = 0; at + 8 <= b.length;) {
    const kind = textAt(b, at + 4, 4);
    let [size, head] = [big(b, at, 4), 8];
    if (size === 1) [size, head] = [big(b, at + 8, 8), 16];
    if (size === 0) size = b.length - at;
    if (size < head) break;
    if (kind === 'cmov') return null;
    if (kind === 'trak') tracks.push({ packets: 0, each: 0 });
    if (MP4_WITHIN.test(kind)) { at += head; continue; }
    const track = tracks[tracks.length - 1];
    if (kind === 'stsd' && track) {
      const entry = b.subarray(at + 16, at + size);
      const what = textAt(entry, 4, 4);
      let [own, channels, frames] = [big(entry, 32, 2), Math.max(2, big(entry, 24, 2)), KINDS[what] ?? 0];
      const lies = indexOf(entry, 'dfLa');
      if (what === 'fLaC' && lies >= 0) frames = big(entry, lies + 14, 2);
      if (what === 'Opus') own = 48_000;
      if (what === 'mp4a') [own, channels, frames] = aacConfig(entry, indexOf(entry, 'esds')) ?? [own, channels, frames];
      // A picture's track, or a text's, is of no kind of sound.
      if (frames > 0) track.each = Math.max(track.each, as(frames, own, rate) * channels);
    } else if ((kind === 'stsz' || kind === 'stz2') && track) track.packets += big(b, at + 16, 4);
    else if (kind === 'trun') parts += big(b, at + 12, 4);
    at += size;
  }
  if (!tracks.some((one) => one.each > 0)) return null;
  return tracks.reduce((sum, one) => sum + one.packets * one.each, 0) + parts * Math.max(...tracks.map((one) => one.each));
}
/** An AAC's own account of itself, in descriptions each with its length. */
function aacConfig(b: Uint8Array, esds: number): [rate: number, channels: number, frames: number] | null {
  if (esds < 0) return null;
  for (let at = esds + 8; at < b.length;) {
    const tag = b[at++];
    while (b[at] & 128) at++;
    at++;
    if (tag === 3) at += 3;
    else if (tag === 4) at += 13;
    else if (tag === 5) {
      const bits = big(b, at, 6);
      const take = (from: number, many: number): number => Math.floor(bits / 2 ** (48 - from - many)) % 2 ** many;
      const wide = take(0, 5) === 31 ? 11 : 5;
      const place = take(wide, 4);
      const own = place === 15 ? take(wide + 4, 24) : AAC_RATES[place] ?? 0;
      return [own, aacChannels(take(wide + (place === 15 ? 28 : 4), 4)), wide === 11 ? 4096 : 1024];
    } else return null;
  }
  return null;
}
