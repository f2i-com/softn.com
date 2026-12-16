// Echo Basin, original mono PCM score and foley. Everything here runs in
// Node while authoring. The game only plays the resulting embedded clips.
const TAU = 2 * Math.PI
const wave = (cycles) => Math.sin(TAU * cycles)
const bell = (pitch, t) =>
  wave(pitch * t) + 0.18 * wave(pitch * 2.007 * t) + 0.052 * wave(pitch * 4.06 * t)
const bend = (pitch, drop, decay, t) => wave(pitch * t + drop * decay * (1 - Math.exp(-t / decay)))
const fade = (t, rise, fall) => (1 - Math.exp(-t / rise)) * Math.exp(-t / fall)

function wav(buffer, hz) {
  const length = buffer.length * 2,
    out = Buffer.alloc(length + 44)
  out.write('RIFF', 0)
  out.writeUInt32LE(36 + length, 4)
  out.write('WAVEfmt ', 8)
  out.writeUInt32LE(16, 16)
  out.writeUInt16LE(1, 20)
  out.writeUInt16LE(1, 22)
  out.writeUInt32LE(hz, 24)
  out.writeUInt32LE(hz * 2, 28)
  out.writeUInt16LE(2, 32)
  out.writeUInt16LE(16, 34)
  out.write('data', 36)
  out.writeUInt32LE(length, 40)
  for (let i = 0; i < buffer.length; i++) {
    const edge = Math.min(1, i / (hz * 0.003), (buffer.length - 1 - i) / (hz * 0.027))
    out.writeInt16LE(Math.round(30500 * edge * Math.tanh(buffer[i])), 44 + 2 * i)
  }
  return 'data:audio/wav;base64,' + out.toString('base64')
}

// The impulse response is simulated by short, progressively duller wall
// reflections. Use a distinct seed for each gravel take.
function track(seconds, score, rate = 16000, seed = 7) {
  const samples = new Float32Array(Math.round(seconds * rate))
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
  function voice(start, length, fn) {
    const first = Math.round(start * rate),
      end = Math.min(samples.length, first + Math.round(length * rate))
    for (let i = first; i < end; i++) samples[i] += fn((i - first) / rate)
  }
  function note(start, hz, level, tail = 0.35, rise = 0.013) {
    voice(start, tail * 8, (t) => level * fade(t, rise, tail) * bell(hz, t))
  }
  function gravel(start, length, hits, gain) {
    for (let i = 0; i < hits; i++) {
      const onset = start + random() * length,
        tone = 345 + random() * 1780
      const fall = 0.011 + 0.048 * random(),
        vol = gain * (0.24 + 0.76 * random())
      let grit = 0
      voice(onset, 0.29, (t) => {
        grit = 0.43 * grit + 0.57 * (random() * 2 - 1)
        return vol * fade(t, 0.001, fall) * (grit + 0.48 * bend(tone, tone * 0.4, 0.008, t))
      })
    }
  }
  function room(amount) {
    const dry = samples.slice()
    for (const [delay, att] of [
      [0.053, 0.46],
      [0.089, 0.35],
      [0.171, 0.29],
      [0.239, 0.18],
      [0.358, 0.135],
    ]) {
      let wall = 0
      const offset = Math.round(delay * rate)
      for (let i = offset; i < samples.length; i++) {
        wall += 0.36 * (dry[i - offset] - wall)
        samples[i] += wall * att * amount
      }
    }
  }
  score(voice, note, gravel, room)
  return wav(samples, rate)
}

export function soundBank() {
  return {
    // The intake fan and the harmonic bed run on different periods. D and
    // open fifths leave room for the cave's answering three-note figure.
    air: track(
      9,
      (voice, note) => {
        voice(0, 9, (t) => {
          const envelope = Math.min(1, t * 1.5, (9 - t) * 1.5)
          return (
            envelope *
            (0.21 * wave(73.333 * t + 0.023 * wave(t / 3)) +
              0.142 * wave(110 * t) +
              0.078 * wave(220.222 * t) +
              0.102 * wave(146.777 * t) * wave(t / 9))
          )
        })
        note(0.6, 293.66, 0.087, 1.63, 0.65)
        note(2.2, 440, 0.056, 1.88, 0.64)
        note(4.93, 329.63, 0.081, 1.38, 0.52)
        note(6.15, 220, 0.058, 1.2, 0.48)
      },
      12000
    ),
    motor: track(
      3,
      (voice) => {
        voice(0, 3, (t) => {
          const pump = 0.72 + 0.2 * wave(4 * t) + 0.08 * wave(9 * t)
          const shaft = 55 * t + 0.033 * wave(3 * t) + 0.141 * wave(t / 3)
          return (
            pump *
            (0.385 * wave(shaft) +
              0.174 * wave(shaft * 2) +
              0.125 * wave(shaft * 3) +
              0.07 * wave(shaft * 6))
          )
        })
      },
      12000
    ),
    drill: track(2, (voice, note, gravel) => {
      voice(0, 2, (t) => 0.162 * bend(88, 60, 0.21, t) * (0.61 + 0.39 * wave(11 * t)))
      gravel(0, 1.91, 66, 0.247)
    }),
    cut: track(0.79, (voice, note, gravel, room) => {
      voice(0, 0.7, (t) => 1.25 * bend(58, 155, 0.041, t) * fade(t, 0.002, 0.103))
      gravel(0, 0.263, 21, 0.461)
      note(0.066, 164.81, 0.325, 0.12)
      room(0.64)
    }),
    reverse: track(0.515, (voice, note, gravel, room) => {
      for (const onset of [0, 0.265])
        voice(onset, 0.161, (t) => 0.61 * fade(t, 0.007, 0.05) * bend(739, 88, 0.043, t))
      room(0.183)
    }),
    unload: track(0.85, (voice, note, gravel, room) => {
      voice(0, 0.72, (t) => 0.72 * bend(69, 140, 0.038, t) * fade(t, 0.003, 0.111))
      gravel(0.056, 0.252, 23, 0.261)
      note(0.29, 111, 0.36, 0.105)
      room(0.6)
    }),
    load: track(0.48, (voice, note, gravel) => {
      gravel(0.004, 0.133, 14, 0.31)
      voice(0.041, 0.43, (t) => 0.77 * bend(82, 136, 0.028, t) * fade(t, 0.004, 0.093))
    }),
    plate: track(0.648, (voice, note, gravel, room) => {
      note(0, 220, 0.529, 0.1, 0.003)
      note(0.005, 880, 0.265, 0.13, 0.003)
      note(0.029, 1320, 0.097, 0.104, 0.002)
      gravel(0, 0.032, 3, 0.12)
      room(0.46)
    }),
    ship: track(0.52, (voice, note) => {
      note(0, 440, 0.329, 0.096)
      note(0.086, 659.25, 0.21, 0.083)
    }),
    tap: track(0.133, (voice, note, gravel) => {
      note(0, 330, 0.427, 0.024, 0.001)
      gravel(0, 0.008, 4, 0.125)
    }),
    reject: track(0.372, (voice, note) => {
      note(0, 246.94, 0.482, 0.063, 0.005)
      note(0.095, 164.81, 0.507, 0.072, 0.004)
    }),
    cross: track(2.16, (voice, note, gravel, room) => {
      // A rising liquid reply. The overtones are slightly inharmonic.
      for (const [time, hz] of [
        [0, 293.66],
        [0.153, 440],
        [0.358, 659.25],
      ]) {
        note(time, hz, 0.48, 0.42, 0.024)
        note(time + 0.024, hz * 1.006, 0.205, 0.33, 0.035)
      }
      voice(0, 1.97, (t) => 0.512 * fade(t, 0.04, 0.502) * bend(73.42, 204, 0.077, t))
      room(0.86)
    }),
    reveal: track(2.325, (voice, note, gravel, room) => {
      voice(0, 2, (t) => 0.56 * fade(t, 0.077, 0.41) * bend(55, 144, 0.14, t))
      note(0.22, 146.83, 0.47, 0.5, 0.109)
      note(0.49, 220, 0.326, 0.52, 0.056)
      note(0.67, 329.63, 0.245, 0.47, 0.067)
      note(0.845, 440, 0.173, 0.393, 0.052)
      room(0.69)
    }),
    win: track(
      4.03,
      (voice, note, gravel, room) => {
        for (const hz of [73.416, 110, 146.83]) note(0, hz, 0.219, 1.06, 0.115)
        for (const [t, hz] of [
          [0.06, 293.66],
          [0.26, 440],
          [0.43, 659.25],
          [0.92, 554.365],
          [1.33, 587.33],
        ]) {
          note(t, hz, 0.386, 0.704, 0.029)
          note(t + 0.038, hz * 0.5, 0.345, 0.82, 0.05)
        }
        note(1.36, 369.994, 0.348, 0.743, 0.157)
        note(1.38, 220, 0.26, 0.61, 0.136)
        room(0.84)
      },
      22050
    ),
  }
}
