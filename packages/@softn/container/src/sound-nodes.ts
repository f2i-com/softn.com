/**
 * The Web Audio nodes an app can make, as both sides of it read them: the app's classes
 * (guest-sound.ts) and the page's graph (sound-graph.ts).
 *
 * The page makes nothing and sets nothing that is not named here, whatever it is asked.
 */

/** An AudioParam: its value at the start, and the least and the most it can be where a browser has bounds. */
export type SoundParam = readonly [start: number, least?: number, most?: number];
/** A plain attribute: a number, a yes or no, or one of the words listed. Its value at the start comes first. */
export type SoundAttribute = readonly [kind: 'n' | 'b', start: number | boolean] | readonly [kind: 'w', start: string, ...words: string[]];

export interface SoundNode {
  /** What the context calls the making of one. None for a node that stands for something of SoftN's own. */
  make?: string;
  /** Inputs and outputs; -1 where the app says how many. */
  io: readonly [inputs: number, outputs: number];
  /** It is started, and ends. */
  starts?: true;
  params?: Readonly<Record<string, SoundParam>>;
  attrs?: Readonly<Record<string, SoundAttribute>>;
  /** How its inputs are mixed, where that is not two channels, "max" and "speakers". */
  mix?: readonly [count: number, mode: string, meaning: string];
}

const PLACE = { positionX: [0], positionY: [0], positionZ: [0] } as const;

export const SOUND_NODES: Readonly<Record<string, SoundNode>> = {
  Gain: { make: 'createGain', io: [1, 1], params: { gain: [1] } },
  Oscillator: {
    make: 'createOscillator', io: [0, 1], starts: true,
    params: { frequency: [440], detune: [0] },
    attrs: { type: ['w', 'sine', 'square', 'sawtooth', 'triangle'] },
  },
  AudioBufferSource: {
    make: 'createBufferSource', io: [0, 1], starts: true,
    params: { playbackRate: [1], detune: [0] },
    attrs: { loop: ['b', false], loopStart: ['n', 0], loopEnd: ['n', 0] },
  },
  ConstantSource: { make: 'createConstantSource', io: [0, 1], starts: true, params: { offset: [1] } },
  BiquadFilter: {
    make: 'createBiquadFilter', io: [1, 1],
    params: { frequency: [350], detune: [0], Q: [1], gain: [0] },
    attrs: { type: ['w', 'lowpass', 'highpass', 'bandpass', 'lowshelf', 'highshelf', 'peaking', 'notch', 'allpass'] },
  },
  IIRFilter: { make: 'createIIRFilter', io: [1, 1] },
  Delay: { make: 'createDelay', io: [1, 1], params: { delayTime: [0, 0] } },
  StereoPanner: { make: 'createStereoPanner', io: [1, 1], params: { pan: [0, -1, 1] }, mix: [2, 'clamped-max', 'speakers'] },
  Panner: {
    make: 'createPanner', io: [1, 1], mix: [2, 'clamped-max', 'speakers'],
    params: { ...PLACE, orientationX: [1], orientationY: [0], orientationZ: [0] },
    attrs: {
      panningModel: ['w', 'equalpower', 'HRTF'], distanceModel: ['w', 'inverse', 'linear', 'exponential'],
      refDistance: ['n', 1], maxDistance: ['n', 10000], rolloffFactor: ['n', 1],
      coneInnerAngle: ['n', 360], coneOuterAngle: ['n', 360], coneOuterGain: ['n', 0],
    },
  },
  DynamicsCompressor: {
    make: 'createDynamicsCompressor', io: [1, 1], mix: [2, 'clamped-max', 'speakers'],
    params: { threshold: [-24, -100, 0], knee: [30, 0, 40], ratio: [12, 1, 20], attack: [Math.fround(0.003), 0, 1], release: [0.25, 0, 1] },
  },
  WaveShaper: { make: 'createWaveShaper', io: [1, 1], attrs: { oversample: ['w', 'none', '2x', '4x'] } },
  Convolver: { make: 'createConvolver', io: [1, 1], mix: [2, 'clamped-max', 'speakers'], attrs: { normalize: ['b', true] } },
  Analyser: {
    make: 'createAnalyser', io: [1, 1],
    attrs: { fftSize: ['n', 2048], minDecibels: ['n', -100], maxDecibels: ['n', -30], smoothingTimeConstant: ['n', 0.8] },
  },
  ChannelSplitter: { make: 'createChannelSplitter', io: [1, -1], mix: [6, 'explicit', 'discrete'] },
  ChannelMerger: { make: 'createChannelMerger', io: [-1, 1], mix: [1, 'explicit', 'speakers'] },
  /** What the app's own script fills, a block at a time. */
  ScriptProcessor: { io: [1, 1] },
  /** A sound or a video that plays through the graph in place of by itself. */
  MediaElementAudioSource: { io: [0, 1] },
};

/** The one who hears a context's panners. */
export const SOUND_LISTENER: Readonly<Record<string, SoundParam>> = {
  ...PLACE, forwardX: [0], forwardY: [0], forwardZ: [-1], upX: [0], upY: [1], upZ: [0],
};

/** What an app may ask of a parameter, and how many numbers go with it. */
export const SOUND_PARAM_CALLS: Readonly<Record<string, number>> = {
  value: 1, setValueAtTime: 2, linearRampToValueAtTime: 2, exponentialRampToValueAtTime: 2,
  setTargetAtTime: 3, cancelScheduledValues: 1, cancelAndHoldAtTime: 2,
};

/** Sample rates a browser makes a context and a buffer of. */
export const SOUND_RATES = [8000, 96000] as const;
/** The rate of a context whose app names none: the page's context is asked for the same, so both sides count alike whatever the speakers use. */
export const SOUND_RATE = 48000;
/** Contexts that play, of one app, not closed yet. */
export const MAX_SOUND_CONTEXTS = 6;
/** Samples of one buffer or of one rendering, all its channels together: over five minutes of stereo. */
export const MAX_SOUND_SAMPLES = 32 * 1024 * 1024;
/** Samples a sound file may hold to be read at all: a browser that has begun does not stop. */
export const MAX_FILE_SAMPLES = 4 * MAX_SOUND_SAMPLES;

/** An operation of the app's on its sounds, sent with the turn it was made in. What is in it is checked as it is taken (sound-graph.ts). */
export type SoundOp = ['sound', string, ...unknown[]];

/** Samples and files on their way to the page, sent before the turn that uses them. */
export type SoundBytes =
  /** A buffer the app made. */
  | { what: 'buffer'; id: number; channels: number; length: number; rate: number }
  /** Samples of one of its channels, from one place on. */
  | { what: 'samples'; id: number; channel: number; at: number; samples: Float32Array<ArrayBuffer> }
  /** A sound file to read into buffer `id`; `keep`: the app reads the samples itself; `samples`: how many it holds at most, none for what is no sound; `pieces`: of it, to be read first (sound-length.ts). */
  | { what: 'decode'; id: number; rate: number; keep: boolean; bytes: Uint8Array<ArrayBuffer>; samples: number | null; pieces: Array<Uint8Array<ArrayBuffer>> }
  /** What the app's script made of the next block of its ScriptProcessor. */
  | { what: 'block'; id: number; channels: Array<Float32Array<ArrayBuffer>> };
