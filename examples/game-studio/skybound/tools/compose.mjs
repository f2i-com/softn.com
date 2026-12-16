/** Original score, ambience and foley for Skybound. Rebuild with Node 24 and
 * FFmpeg 8 (libmp3lame). No recorded samples, SoundFonts or network inputs. */
import { spawnSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'

const out = new URL('../assets/music/', import.meta.url)
mkdirSync(out, { recursive: true })
const rate = 22050
const tau = 2 * Math.PI
const { sin, exp, min, max } = Math
let seed = 17017
const noise = () => (seed = Math.imul(seed, 1664525) + 1013904223 >>> 0) / 2147483648 - 1
const hz = key => 440 * 2 ** ((key - 69) / 12)

function render(name, seconds, loop, play, loudness = .67, room = .26) {
  const n = Math.round(seconds * rate)
  const raw = new Float64Array(n)
  // Fold note tails back into the loop so sustained chords carry across the seam.
  function put(start, duration, sample) {
    const first = Math.round(start * rate)
    for (let i = 0; i < duration * rate; i++) {
      if (!loop && first + i >= n) break
      const t = i / rate
      raw[(first + i) % n] += sample(t) * min(1, t / .002, (duration - t) / .015)
    }
  }
  function note(voice, key, at, duration, velocity = 1) {
    const frequency = hz(key)
    const sustain = voice === 'flute' || voice === 'strings'
    const vibrato = 4.9 + noise() * .4
    put(at, duration, t => {
      const w = tau * t * frequency
      let x
      if (voice === 'bell') {
        // Brass cup. The hum and tierce are deliberately inharmonic.
        x = (.28 * sin(w * .501) + sin(w) + .22 * sin(w * 1.002) +
          .31 * sin(w * 1.201) * exp(-2 * t) + .5 * sin(w * 2.001) * exp(-1.2 * t) +
          .22 * sin(w * 2.711) * exp(-3 * t) + .14 * sin(w * 4.93) * exp(-5 * t)) * exp(-3 * t / duration)
      } else if (voice === 'harp') {
        x = (sin(w + .33 * sin(w * 2) * exp(-14 * t)) + .12 * sin(w * 1.003) +
          .36 * sin(2.001 * w) * exp(-3 * t) + .19 * sin(3.005 * w) * exp(-6 * t) +
          .12 * sin(5.013 * w) * exp(-10 * t) + .05 * noise() * exp(-84 * t)) * exp(-4.5 * t / duration)
      } else if (voice === 'flute') {
        const v = w + .16 * sin(tau * t * vibrato) * min(1, t * 5) + .33 * exp(-23 * t)
        x = (sin(v) + .14 * sin(2 * v) + .078 * sin(3 * v) + .042 * noise() * exp(-6 * t)) *
          min(1, t * 14, (duration - t) * 6) * (.93 + .07 * sin(31 * t))
      } else if (voice === 'strings') {
        x = (.43 * sin(w) + .33 * sin(w * 1.002) + .31 * sin(w * .9977) + .17 * sin(w * 2.004) +
          .13 * sin(w * 3) + .052 * sin(w * 4.001)) * min(1, t * 2.5, (duration - t) * 2.5)
      } else if (voice === 'drum') {
        x = (sin(w + 8 * (1 - exp(-44 * t))) + .32 * sin(w * 1.47) * exp(-9 * t)) * exp(-11 * t)
      } else {
        x = noise() * exp(-35 * t)
      }
      return velocity * x * (sustain ? .84 : 1)
    })
  }
  play({ put, note })
  // Short diffuse reflections and two longer echoes against the rock faces.
  const wet = raw.slice()
  for (const [delay, level] of [[.019, .64], [.033, -.38], [.052, .39], [.092, .43], [.159, .36], [.323, .22], [.478, .19]]) {
    const d = Math.round(delay * rate)
    for (let i = loop ? 0 : d; i < n; i++) wet[i] += wet[(i + n - d) % n] * room * level
  }
  let peak = .001
  for (const v of wet) peak = max(peak, Math.abs(v))
  const pcm = Buffer.alloc(n * 2)
  for (let i = 0; i < n; i++) {
    const fade = loop ? 1 : min(1, (n - i) / (rate * .05))
    pcm.writeInt16LE(Math.round(30000 * loudness * fade * Math.tanh(1.32 * wet[i] / peak)), i * 2)
  }
  const encoding = spawnSync('ffmpeg', ['-v', 'error', '-f', 's16le', '-ar', String(rate), '-ac', '1', '-i', '-',
    '-map_metadata', '-1', '-fflags', '+bitexact', '-c:a', 'libmp3lame', '-b:a', loop ? '32k' : '48k',
    '-write_xing', '0', '-id3v2_version', '0', '-f', 'mp3', '-'], { input: pcm, windowsHide: true })
  if (encoding.status !== 0) throw encoding.error || new Error(String(encoding.stderr))
  writeFileSync(new URL(name + '.mp3', out), encoding.stdout)
}

const D = [38, 57, 62, 66, 69, 76], A = [33, 52, 57, 61, 64, 71]
const G = [31, 50, 55, 59, 62, 69], Bm = [35, 54, 59, 62, 66, 73]
const Em = [40, 52, 59, 64, 67, 71]
const changes = [D, G, Bm, A, G, Em, A, D]
const motif = [62, 69, 76] // D4 · A4 · E5

// "Letters from Driftwood", a lilting 6/8. The second chorus leaves space
// for gulls, Sinder and the workshop bells before the whistle answers.
const pulse = .34
render('quay', pulse * 96, true, ({ note }) => {
  const letters = [
    [0, 62, 2.8], [3, 69, 2.8], [6, 76, 4.6], [10, 74, 2.3],
    [12, 71, 3.6], [15.5, 69, 1.5], [17, 66, 1.3], [18, 64, 4.2],
    [23, 62, 1.4], [24, 67, 3.3], [27, 69, 2], [29, 71, 1.6],
    [30.5, 76, 2.9], [33, 74, 1.4], [34.5, 71, 1.4], [36, 69, 4],
    [40, 61, 2], [42, 62, 4.2], [64, 66, 1.9], [66, 64, 4],
    [71, 67, 1.4], [72, 71, 2.4], [75, 74, 3.3], [78, 76, 3.2],
    [81, 74, 1.2], [82, 71, 1.3], [83, 67, 1.2], [84, 69, 5], [90, 74, 4],
  ]
  for (let bar = 0; bar < 16; bar++) {
    const chord = changes[bar % 8]
    const start = bar * 6 * pulse
    note('strings', chord[0], start, 2.65, .57)
    note('strings', chord[2], start, 2.43, .22)
    const pattern = bar % 2 ? [0, 2, 3, 5, 4, 2] : [0, 1, 2, 4, 3, 1]
    pattern.forEach((k, i) => note('harp', chord[k], start + pulse * i + .006 * (i % 2), 1.32,
      i === 0 ? .76 : i === 3 ? .52 : .32 + noise() * .075))
  }
  for (const [at, key, beats] of letters) note('flute', key, at * pulse, beats * pulse, .46)
  motif.forEach((key, i) => note('bell', key, (48 + i * 3) * pulse, 2.4, .46))
}, .64, .36)

// "Slipstream". Four simultaneous eight-bar stems. A bell response,
// a hand drum and the whistle join the underlying strings at the wind gates.
const beat = .47
for (const stem of ['sail', 'drums', 'flute', 'chimes']) {
  render(stem, 32 * beat, true, ({ note }) => {
    for (let bar = 0; bar < 8; bar++) {
      const chord = changes[bar]
      const start = 4 * bar * beat
      if (stem === 'sail') {
        for (const k of [0, 2, 3]) note('strings', chord[k], start, beat * 5, k ? .42 : .83)
        ;[0, 2, 3, 2, 4, 3, 2, 1].forEach((k, i) => note('harp', chord[k], start + i * beat / 2, .72, .6))
      } else if (stem === 'drums') {
        for (const at of [0, 1.5, 2, 3.5]) note('drum', at % 1 ? 50 : 38, start + at * beat, .5, at % 1 ? .53 : 1)
        for (let i = 0; i < 8; i++) note('brush', 0, start + i * beat / 2, .15, i % 2 ? .25 : .08)
      } else if (stem === 'chimes') {
        note('bell', chord[4] + 12, start + beat / 2, 1.2, .5)
        note('bell', chord[3] + 12, start + beat * 2, 1.44, .7)
      }
    }
    if (stem === 'flute') {
      ;[62, 69, 76, 74, 71, 66, 69, 64, 67, 71, 76, 74, 73, 69, 74, 69].forEach((key, i) =>
        note('flute', key, i * beat * 2, beat * (i % 2 ? 1.62 : 2.16), .7))
    }
  }, stem === 'flute' ? .47 : .59)
}
render('tower', 18, true, ({ note }) => {
  for (let i = 0; i < 3; i++) {
    note('strings', [38, 35, 33][i], i * 6, 7, 1)
    note('strings', 57, i * 6, 7.4, .56)
    note('harp', motif[i] - 12, i * 6 + .4, 4.8, .66)
    note('bell', motif[i] + 12, i * 6 + 3, 4, .19)
  }
}, .44, .62)
render('finale', 18, true, ({ note }) => {
  changes.forEach((chord, bar) => {
    const t = bar * 2.25
    for (const k of [0, 1, 3, 4]) note('strings', chord[k], t, 3, k ? .44 : .9)
    for (let i = 0; i < 6; i++) note('harp', chord[i], t + i * .13, 2, .56)
    note('drum', 38, t, .9, .6)
  })
  motif.forEach((key, i) => note('bell', key, i * .75, 3.6, .82))
  ;[74, 71, 67, 66, 69, 71, 73, 69, 64, 67, 71, 74, 76, 71, 67, 69, 73, 76, 74].forEach((key, i) =>
    note('flute', key, 2.25 + i * .75, i === 18 ? 2.5 : .84, .77))
}, .73, .42)

function air(put, length, loop) {
  let low = 0, high = 0
  put(0, length, t => {
    low += .046 * (noise() - low)
    high += .002 * (low - high)
    const gust = loop ? .55 + .23 * sin(1.44 * t) + .13 * sin(2.5 * t) : sin(Math.PI * t / length)
    return (low - high) * gust * min(1, t * 4, (length - t) * 4)
  })
}
render('breeze', 9, true, ({ put }) => air(put, 9, true), .4)
render('wind', 1.6, false, ({ put, note }) => {
  air(put, 1.6, false)
  for (let i = 0; i < 4; i++) note('harp', [62, 69, 76, 81][i], .18 + i * .08, 1, .13)
}, .64)
for (const [i, name] of ['arch', 'feather', 'sun'].entries()) {
  render(name, 2.9, false, ({ note }) => note('bell', motif[i], 2 / rate, 2.84), .86, .55)
}
render('tune', 4.4, false, ({ note }) => {
  motif.forEach((key, i) => note('bell', key, .68 * i, 2.92))
}, .87, .45)
render('meow', .82, false, ({ put }) => {
  let phase = 0
  put(0, .72, t => {
    const pitch = 365 + 254 * sin(Math.PI * (t / .72) ** .7) + 8 * sin(48 * t) - 52 * t
    phase += tau * pitch / rate
    const nasal = sin(phase * 2) * .52 + sin(phase * 3) * .39 + sin(phase * 5) * .16
    return sin(t * Math.PI / .72) ** .6 * (sin(phase) + nasal * min(1, t * 8, (.72 - t) * 5) + .036 * noise())
  })
}, .55)
render('part', 1.12, false, ({ note }) => {
  for (let i = 0; i < 3; i++) note('harp', motif[i] + 12, i * .08, .87)
}, .75)
render('repair', 2.6, false, ({ put, note }) => {
  for (let i = 0; i < 13; i++) {
    const at = .1 * i - .003 * i * i
    note('drum', 49 + i, at, .12, .66)
    note('brush', 0, at, .18, .47)
  }
  air(put, 2, false)
  for (let i = 0; i < 5; i++) note('harp', D[i + 1], 1.02 + i * .1, 1.16)
}, .8)
for (const [name, key, level] of [['foot', 47, .27], ['step', 44, .25], ['clunk', 37, .72], ['jump', 53, .44]]) {
  render(name, .43, false, ({ note }) => {
    note('drum', key, 0, .32)
    note('drum', key + 5, .038, .23, .6)
    note('brush', key, .026, .15, .33)
    if (name === 'clunk') note('bell', 39, .035, .26, .49)
    if (name === 'jump') note('harp', 69, .049, .33, .44)
  }, level, .17)
}
render('talk', .55, false, ({ note }) => {
  note('harp', 69, .01, .3)
  note('harp', 76, .095, .38)
}, .48)
