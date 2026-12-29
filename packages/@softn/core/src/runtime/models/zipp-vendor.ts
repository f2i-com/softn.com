/**
 * ZIPP's model stack, vendored as plain JavaScript (vendor/zipp-models/), with
 * the types this runtime relies on. Only the model worker and its tests import
 * this file; no chunk of the app's own runtime reaches it.
 */
// @ts-expect-error -- vendored JavaScript; its shape is declared below
import * as modelPlugins from '../../../vendor/zipp-models/model-plugins/src/index.mjs';
// @ts-expect-error -- vendored JavaScript; its shape is declared below
import * as gpuLab from '../../../vendor/zipp-models/gpu-lab/src/runtime.mjs';

export interface ModelLimits {
  readonly instructionBudget: number;
  readonly maxContext: number;
  readonly [name: string]: number;
}

export interface GgufTokenizer {
  encode(text: string): Uint32Array;
  decode(ids: Uint32Array): string;
  id_of(piece: string): number | undefined;
  token(id: number): string | undefined;
  readonly eos: number | undefined;
  readonly bos: number | undefined;
  readonly vocab_size: number;
  readonly pre: string;
}

/** gguf-wasm's own reader, for what the loader's index does not pass on. */
export interface GgufModule {
  GgufHeader: new (bytes: Uint8Array) => { numbers(key: string): Float64Array; free(): void };
}

export interface GgufIndex {
  /** How much of the file the header took to parse. */
  readonly headerBytes: number;
  readonly tensors: Map<string, { dtype: string; shape: readonly number[]; bytes: number }>;
  metadata(): Record<string, unknown>;
  tokenizer(): GgufTokenizer;
}

export interface WeightStore {
  dispose(): void;
}

export interface ComputeRuntime {
  info(): { backend: string; [key: string]: unknown };
  residentBytes(): number;
  dispose(): void;
}

export interface InstalledPlugin {
  readonly identity: { id: string; version: string; sha256: string };
  readonly files: Record<string, string>;
  readonly entry: string;
}

export interface FileSource {
  size(path: string): number;
  read(path: string, offset: number, length: number): Promise<Uint8Array>;
}

export interface SampleOptions {
  temperature?: number;
  topK?: number;
  topP?: number;
  repetitionPenalty?: number;
  recent?: number[] | null;
  random?: () => number;
}

export interface DecodeOptions extends Omit<SampleOptions, 'recent'> {
  maxNewTokens?: number;
  /** Tokens that end the reply; the one that does is not given. */
  stop?: readonly number[];
  /** How many of the last tokens the repetition penalty is on. */
  penaltyWindow?: number;
  /** Awaited before each piece of work. What it throws ends the reply there, and what has been read stays usable. */
  between?: () => void | Promise<void>;
  /** How many logits a step has to give. */
  vocabulary?: number;
}

/** A decode program as it is handed to the device: its inputs are the weights, the caches and what a step is fed. */
export interface DecodePlan {
  readonly program: {
    readonly nodes: ReadonlyArray<{ op: string; carry?: string; shape?: readonly number[]; data?: { length: number; byteLength?: number } }>;
  };
}

/** A model decoding from caches it keeps on the device (model-plugins/src/decoder.mjs). */
export interface CachedDecoder {
  /** The program of one token. */
  readonly plan: DecodePlan;
  /** The tokens the caches hold, from position 0. */
  readonly tokens: number[];
  /** Why prompts go a token at a time, if a chunk program was wanted and could not be had. */
  readonly chunkUnavailable: string | null;
  /** Why this thread chooses every token, if the device could have been asked to. */
  readonly selfFeedingUnavailable: string | null;
  generate(prompt: number[], options: DecodeOptions): AsyncGenerator<{ tokens: number[] }, 'stop' | 'length' | 'context', void>;
  dispose(): void;
}

interface ModelPlugins {
  FileMapSource: new (entries: Map<string, Blob | Uint8Array>, options?: { maxEntries?: number; maxTotalBytes?: number }) => FileSource;
  PluginRegistry: new (limits?: Record<string, number>) => {
    install(source: FileSource, options: { approve: (identity: unknown) => boolean | Promise<boolean>; expectedHash?: string }): Promise<InstalledPlugin>;
  };
  openGGUF(source: FileSource, path: string, wasm: unknown, limits: ModelLimits): Promise<GgufIndex>;
  WeightStore: new (indexes: GgufIndex[], limits: ModelLimits) => WeightStore;
  CachedDecoder: {
    open(options: {
      runtime: ComputeRuntime;
      weights: WeightStore;
      limits: ModelLimits;
      /** The plugin's decode template over this many positions, or null for a number it builds none for. */
      graph(tokens: number): unknown;
      /** How many tokens of a prompt are read at once; the backend's own number unless given. */
      chunk?: number;
    }): Promise<CachedDecoder>;
  };
  resolveLimits(overrides: Record<string, number>): ModelLimits;
  sampleLogits(logits: Float32Array, options: SampleOptions): number;
  seededRandom(seed: number): () => number;
}

interface GpuLab {
  createRuntime(options: {
    backend?: string;
    limits?: Record<string, number>;
    wasmBytes?: BufferSource;
    wasmUrl?: string | URL;
  }): Promise<ComputeRuntime>;
}

export const zippModels = modelPlugins as ModelPlugins;
export const zippCompute = gpuLab as GpuLab;
