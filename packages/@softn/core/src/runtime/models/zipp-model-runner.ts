/**
 * One local language model, run by ZIPP.
 *
 * The checkpoint is a GGUF file read where it lies: its header is parsed from
 * the first megabytes, its quantized matrices stay in the file's own block
 * format on the device, and a token's embedding is one row read when it is
 * needed. The architecture is ZIPP Python (a plugin from vendor/zipp-models/
 * chosen by the file's `general.architecture`), compiled by the same engine
 * that runs apps' logic, which emits a Graph v2 program; ZIPP's compute
 * runtime runs that program on WebGPU, WebGL2, compiled WebAssembly kernels or
 * plain JavaScript, whichever this device has.
 *
 * ZIPP's CachedDecoder does the reading and the writing. Its programs hold one
 * set of weights and one set of key/value caches on the device: one reads a
 * long prompt in chunks, one goes a token at a time, and on WebGPU a third has
 * the device choose the tokens itself, several to a submission, so that it
 * does not wait for this thread between them. It knows which tokens its caches
 * hold, so a conversation that grows by a message only reads the new message.
 *
 * Nothing here touches the page: a Worker owns the instance
 * (model-worker.ts), so a long generation never holds the app's thread, and
 * terminating the Worker is a hard stop.
 */
import { zippCompute, zippModels, type CachedDecoder, type ComputeRuntime, type DecodePlan, type GgufModule, type GgufTokenizer, type ModelLimits, type WeightStore } from './zipp-vendor';
import { chatPrompt, stopTokens, supportsChat, visibleText, type ChatMessage } from './chat-template';

/** GGUF's token types that a tokenizer matches inside text: control (3) and user-defined (4). */
const MATCHED_TYPES = new Set([3, 4]);

/**
 * The text of every token the tokenizer would match inside a message, which
 * the prompt keeps messages from spelling (chat-template.ts, encodePlain).
 * Read from the file's own token types; the loader's index does not pass them
 * on, so the header it already measured is parsed once more for them. A file
 * without them is answered by its vocabulary: every entry shaped like a marker.
 */
async function matchedPieces(gguf: GgufModule, blob: Blob, headerBytes: number, tokenizer: GgufTokenizer): Promise<string[]> {
  const pieces: string[] = [];
  let types: Float64Array | null = null;
  try {
    const header = new gguf.GgufHeader(new Uint8Array(await blob.slice(0, headerBytes).arrayBuffer()));
    try { types = header.numbers('tokenizer.ggml.token_type'); } finally { header.free(); }
  } catch {
    types = null;
  }
  for (let id = 0; id < tokenizer.vocab_size; id++) {
    if (types ? !MATCHED_TYPES.has(types[id]) : false) continue;
    const piece = tokenizer.token(id);
    if (!piece) continue;
    if (types || /^<[^\s<>]{1,40}>$/.test(piece)) pieces.push(piece);
  }
  return pieces;
}

/** What the runner needs of a ZIPP engine: the Python-enabled build SoftN ships. */
export interface ZippEngine {
  setSyncHostCapabilities(operations: unknown): void;
  setInstructionBudget(budget: number): void;
  initPythonProject(files: unknown, entry: string, argv: unknown): unknown;
  pythonCall(name: string, args: unknown): unknown;
  renewInstructionBudget(): boolean;
  dispose(): void;
}

export type ModelBackend = 'auto' | 'webgpu' | 'webgl2' | 'wasm' | 'cpu-js';

export interface RunnerDeps {
  /** A fresh engine, already initialised. */
  engine(): ZippEngine;
  /** gguf-wasm's module, initialised. */
  gguf: GgufModule;
  /** The compute runtime's compiled kernels. */
  kernels: { wasmBytes?: BufferSource; wasmUrl?: string | URL };
  /** Each architecture plugin's files (plugin.json and its Python), by the GGUF `general.architecture` it runs. */
  plugins: Readonly<Record<string, ReadonlyMap<string, Uint8Array>>>;
}

export interface OpenOptions {
  backend?: ModelBackend;
  /** Positions the key/value caches hold: the longest conversation plus reply. */
  context?: number;
  progress?: (phase: string) => void;
  /** How many tokens of a prompt are read at once (ZIPP's own choice for the backend unless given; 1 is a token at a time). */
  promptChunk?: number;
  /** The compute runtime's allocation budget, in bytes (see {@link budgetFor}). */
  budgetBytes?: number;
}

export interface GenerateOptions {
  maxNewTokens?: number;
  /** 0 is greedy. */
  temperature?: number;
  topK?: number;
  topP?: number;
  repetitionPenalty?: number;
  thinking?: boolean;
  seed?: number;
}

export interface GenerateHooks {
  /** Polled between tokens. */
  cancelled?: () => boolean;
  /** The reply so far, reasoning removed. */
  onText?: (text: string) => void;
}

export interface GenerateResult {
  text: string;
  finishReason: 'stop' | 'length' | 'context' | 'cancelled';
  promptTokens: number;
  reusedTokens: number;
  generatedTokens: number;
  msPerToken: number;
  backend: string;
}

export interface ModelInfo {
  architecture: string;
  family: string;
  name: string;
  context: number;
  vocabSize: number;
  backend: string;
  residentMB: number;
  plugin: { id: string; version: string };
}

const MB = 1024 * 1024;
const GB = 1024 * MB;

/** The most a host opens: positions in the caches, and tokens in one reply. */
export const MAX_CONTEXT = 4096;
export const MAX_NEW_TOKENS = 2048;
const DEFAULT_CONTEXT = 2048;
/** The tokens a repetition penalty looks back on. */
const PENALTY_WINDOW = 64;

/** The loader's limits, sized for a model a page can hold (ZIPP's lab uses the same). */
function loaderLimits(context: number): ModelLimits {
  return zippModels.resolveLimits({
    maxModelFileBytes: 16 * GB, maxModelBytes: 16 * GB, maxDecodedBytes: 2 * GB,
    maxBoundInputBytes: 2 * GB, maxTensorElements: 2 ** 31, maxDimension: 1 << 21,
    maxTensors: 4096, maxNodes: 8192, maxContext: context,
  });
}

/**
 * What a program may take, by the runtime's own count: every tensor in it, as
 * if none were computed together or let go, and the caches once more for each
 * program that uses them. It is several times what the device holds.
 *
 * WebGPU's decode kernels work on the caches where they lie and read only what
 * has been written, so a longer context costs memory and no time: this is room
 * for Qwen3-0.6B at the longest context, its prompts read in chunks. Everywhere
 * else a step reads the caches whole, and a longer context is a slower reply:
 * that model gets 1024 positions here, with room for the chunks.
 */
const budgetFor = (backend: ModelBackend): number => (backend === 'webgpu' ? 14 * GB : 4 * GB);

/** The compute runtime's limits. Every carried cache counts as an output, which is why those are far past the defaults. */
const COMPUTE_LIMITS = {
  maxNodes: 8192, maxElements: 4194304, maxInputElements: 500_000_000,
  maxOutputElements: 500_000_000, maxWork: 200_000_000_000,
  maxDimension: 1 << 21, maxSessions: 4, maxStepsPerRun: 64, maxWebGLTextureBytes: 2 * GB,
};

/** The least context a model is opened with when the budget refuses more. */
const MIN_CONTEXT = 256;
/** A GPU that fails to open a model with more context than this is asked again with half, before the CPU is. */
const GPU_CONTEXT = 1024;
/** The order in which backends are tried when none is asked for. */
const BACKENDS: readonly ModelBackend[] = ['webgpu', 'webgl2', 'wasm', 'cpu-js'];

/** What a model holds on the device: its weights, in the form they are kept in, and one set of caches. */
function residentBytes({ program }: DecodePlan): number {
  let bytes = 0;
  for (const node of program.nodes) {
    if (node.op !== 'input') continue;
    if (node.data) bytes += node.data.byteLength ?? node.data.length * 4;
    else if (node.carry !== undefined && node.shape) bytes += node.shape.reduce((n, d) => n * d, 4);
  }
  return bytes;
}

/** Whether the compute runtime refused a program for its size, which a smaller one may not be. */
function overBudget(error: unknown): boolean {
  const failure = error as { code?: unknown; message?: unknown } | null;
  return failure?.code === 'LIMIT' && /budget/i.test(String(failure.message ?? ''));
}

const clampInt = (value: unknown, low: number, high: number, fallback: number): number => {
  const n = typeof value === 'number' && Number.isFinite(value) ? Math.floor(value) : fallback;
  return Math.min(high, Math.max(low, n));
};

/** How long, at most, a reply that can be cancelled runs before it lets its event loop turn. */
const TURN_EVERY_MS = 50;

/**
 * A wait for one turn of the event loop, every {@link TURN_EVERY_MS} at most,
 * for a reply that can be cancelled: a do-nothing for one that cannot.
 *
 * The cancel a page sends is a message, which a Worker reads between tasks.
 * On the CPU and WebAssembly backends a step is computed where it is awaited
 * and resolves at once, so a reply went from its first token to its last
 * inside one task: the cancel was read after it had ended.
 */
function turnsForCancel(hooks: GenerateHooks): () => Promise<void> {
  if (!hooks.cancelled) return async () => {};
  let turned = performance.now();
  return async () => {
    if (performance.now() - turned < TURN_EVERY_MS) return;
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    turned = performance.now();
  };
}

/** Thrown to stop the decoder where a reply was cancelled. What it has read so far stays good. */
const CANCELLED = Symbol('cancelled');

export class ZippModelRunner {
  #busy = false;
  #closed = false;

  private constructor(
    private readonly engine: ZippEngine,
    private readonly tokenizer: GgufTokenizer,
    private readonly store: WeightStore,
    private readonly runtime: ComputeRuntime,
    private readonly decoder: CachedDecoder,
    private readonly specials: readonly string[],
    readonly info: ModelInfo,
  ) {}

  static async open(blob: Blob, deps: RunnerDeps, options: OpenOptions = {}): Promise<ZippModelRunner> {
    const progress = options.progress ?? (() => {});
    const requested = clampInt(options.context, 64, MAX_CONTEXT, DEFAULT_CONTEXT);
    const limits = loaderLimits(requested);
    progress('reading');
    const source = new zippModels.FileMapSource(new Map([['model.gguf', blob]]), { maxTotalBytes: 16 * GB });
    const index = await zippModels.openGGUF(source, 'model.gguf', deps.gguf, limits);
    const metadata = index.metadata();
    const architecture = String(metadata['general.architecture'] ?? '');
    const pluginFiles = deps.plugins[architecture];
    if (!pluginFiles) {
      throw new Error(`This checkpoint is a ${architecture || 'model of no named'} architecture, which SoftN has no ZIPP plugin for (it runs ${Object.keys(deps.plugins).join(', ')})`);
    }
    // The plugin projects to logits through the tied token embedding. A
    // checkpoint with its own output matrix would run through the tied path and
    // give plausible-looking wrong answers, so it is refused instead.
    if (index.tensors.has('output.weight')) {
      throw new Error('This checkpoint has a separate output matrix; the plugin runs tied embeddings only');
    }
    const plugin = await new zippModels.PluginRegistry().install(new zippModels.FileMapSource(new Map(pluginFiles)), { approve: () => true });

    progress('compiling');
    const engine = deps.engine();
    let store: WeightStore | null = null;
    let runtime: ComputeRuntime | null = null;
    try {
      engine.setSyncHostCapabilities([]);
      engine.setInstructionBudget(limits.instructionBudget);
      engine.initPythonProject({ ...plugin.files }, plugin.entry, []);
      const call = (name: string, args: unknown[]): unknown => {
        engine.renewInstructionBudget();
        return JSON.parse(String(engine.pythonCall(name, args)));
      };
      const tokenizer = index.tokenizer();
      const specials = await matchedPieces(deps.gguf, blob, index.headerBytes, tokenizer);
      const config = call('zipp_model_config', [JSON.stringify(metadata), JSON.stringify(tokenizer.vocab_size)]);
      const described = call('zipp_model_describe', [JSON.stringify(config)]) as { family: string; vocab_size: number; max_context: number };
      if (!supportsChat(described.family)) throw new Error(`The ${described.family} family has no chat format here`);
      const layers = (config as { num_layers: number }).num_layers;
      store = new zippModels.WeightStore([index], limits);
      const weights = store;
      const backend = options.backend ?? 'auto';

      /** The first of these backends this device has. */
      const start = async (names: readonly ModelBackend[]): Promise<ComputeRuntime> => {
        let failure: unknown;
        for (const name of names) {
          try {
            return await zippCompute.createRuntime({
              backend: name, limits: { ...COMPUTE_LIMITS, maxLogicalBytes: Math.floor(options.budgetBytes ?? budgetFor(name)) }, ...deps.kernels,
            });
          } catch (error) {
            failure = error;
          }
        }
        throw failure;
      };
      const prepareAt = (on: ComputeRuntime, positions: number): Promise<CachedDecoder> => {
        progress('preparing');
        return zippModels.CachedDecoder.open({
          runtime: on, weights, limits: loaderLimits(positions), chunk: options.promptChunk,
          graph: (tokens) => call('zipp_model_decode_stage',
            [JSON.stringify(config), JSON.stringify(positions), '0', JSON.stringify(layers - 1), 'null', JSON.stringify(tokens)]),
        });
      };

      runtime = await start(backend === 'auto' ? BACKENDS : [backend]);
      const longest = Math.min(requested, described.max_context);
      let context = longest;
      let decoder: CachedDecoder;
      for (;;) {
        try {
          decoder = await prepareAt(runtime, context);
          break;
        } catch (error) {
          const { backend: on } = runtime.info();
          const gpu = on === 'webgpu' || on === 'webgl2';
          if (overBudget(error)) {
            // The key/value caches and their working copies grow with the
            // context, so a model's own ceiling is no promise this device can
            // hold that much: it is halved until it fits.
            if (context <= MIN_CONTEXT) throw error;
            context = Math.max(MIN_CONTEXT, context >> 1);
          } else {
            // A GPU that offers an adapter can still refuse the program
            // (memory, a lost device). With half the caches it may not. Then
            // the CPU kernels take over, unless the GPU was asked for by name.
            if (!gpu || (context <= GPU_CONTEXT && backend !== 'auto')) throw error;
            const half = context > GPU_CONTEXT ? Math.max(GPU_CONTEXT, context >> 1) : 0;
            const failed = runtime;
            runtime = null;
            try { failed.dispose(); } catch { /* it has failed already */ }
            runtime = await start([...(half ? [on as ModelBackend] : []), ...(backend === 'auto' ? ['wasm' as const] : [])]);
            context = half && runtime.info().backend === on ? half : longest;
          }
        }
      }
      const info: ModelInfo = {
        architecture,
        family: described.family,
        name: String(metadata['general.name'] ?? architecture),
        context,
        vocabSize: described.vocab_size,
        backend: runtime.info().backend,
        residentMB: Math.round(residentBytes(decoder.plan) / MB),
        plugin: { id: plugin.identity.id, version: plugin.identity.version },
      };
      progress('ready');
      return new ZippModelRunner(engine, tokenizer, store, runtime, decoder, specials, info);
    } catch (error) {
      try { runtime?.dispose(); } catch { /* already failing */ }
      try { store?.dispose(); } catch { /* already failing */ }
      try { engine.dispose(); } catch { /* already failing */ }
      throw error;
    }
  }

  /** The prompt's ids for these messages, oldest turns dropped until it fits beside room for the reply. */
  prompt(messages: readonly ChatMessage[], options: GenerateOptions = {}): number[] {
    const room = Math.min(clampInt(options.maxNewTokens, 1, MAX_NEW_TOKENS, 256), Math.floor(this.info.context / 2));
    let list = [...messages];
    for (;;) {
      const ids = chatPrompt(this.info.family, list, this.tokenizer, { thinking: options.thinking === true, specials: this.specials });
      if (ids.length + room <= this.info.context) return ids;
      // Keep a leading system message and the latest turn; drop the oldest of the rest.
      const first = list[0]?.role === 'system' ? 1 : 0;
      if (list.length - first <= 1) {
        throw new Error(`The message is ${ids.length} tokens; this model was opened with room for ${this.info.context}, reply included`);
      }
      list = [...list.slice(0, first), ...list.slice(first + 1)];
    }
  }

  async generate(messages: readonly ChatMessage[], options: GenerateOptions = {}, hooks: GenerateHooks = {}): Promise<GenerateResult> {
    if (this.#closed) throw new Error('The model was released');
    if (this.#busy) throw new Error('The model is still answering the previous message');
    this.#busy = true;
    try {
      return await this.#generate(messages, options, hooks);
    } finally {
      this.#busy = false;
    }
  }

  async #generate(messages: readonly ChatMessage[], options: GenerateOptions, hooks: GenerateHooks): Promise<GenerateResult> {
    const prompt = this.prompt(messages, options);
    const maxNewTokens = clampInt(options.maxNewTokens, 1, MAX_NEW_TOKENS, 256);
    const temperature = typeof options.temperature === 'number' && Number.isFinite(options.temperature) ? Math.min(Math.max(options.temperature, 0), 2) : 0.7;
    const sample = {
      temperature,
      topK: clampInt(options.topK, 0, this.info.vocabSize, 20),
      topP: typeof options.topP === 'number' && options.topP > 0 && options.topP <= 1 ? options.topP : 0.8,
      repetitionPenalty: typeof options.repetitionPenalty === 'number' && options.repetitionPenalty >= 1 && options.repetitionPenalty <= 4 ? options.repetitionPenalty : 1.05,
      penaltyWindow: PENALTY_WINDOW,
      random: zippModels.seededRandom(clampInt(options.seed, 0, 0xffffffff, Math.floor(Math.random() * 0xffffffff))),
    };

    // The caches already hold every position up to where this prompt first
    // differs from what they were written with; at least the last prompt token
    // is read again, for its logits.
    const held = this.decoder.tokens;
    let shared = 0;
    const limit = Math.min(held.length, prompt.length - 1);
    while (shared < limit && held[shared] === prompt[shared]) shared++;

    const turn = turnsForCancel(hooks);
    const generated: number[] = [];
    let finishReason: GenerateResult['finishReason'];
    let text = '';
    let first = 0;
    let last = 0;
    const reply = this.decoder.generate(prompt, {
      ...sample, maxNewTokens, stop: [...stopTokens(this.tokenizer)], vocabulary: this.info.vocabSize,
      // Between one piece of work and the next: a chunk of the prompt, or the tokens the device chose at once.
      between: async () => {
        await turn();
        if (hooks.cancelled?.()) throw CANCELLED;
      },
    });
    try {
      for (;;) {
        const step = await reply.next();
        if (step.done) { finishReason = step.value; break; }
        last = performance.now();
        if (!generated.length) first = last;
        generated.push(...step.value.tokens);
        text = this.tokenizer.decode(Uint32Array.from(generated));
        hooks.onText?.(visibleText(text));
      }
    } catch (error) {
      if (error !== CANCELLED) throw error;
      finishReason = 'cancelled';
    }
    return {
      text: visibleText(text),
      finishReason,
      promptTokens: prompt.length,
      reusedTokens: shared,
      generatedTokens: generated.length,
      // Those after the first, over all their time: a GPU gives several at once.
      msPerToken: generated.length > 1 ? Math.round((last - first) / (generated.length - 1) * 10) / 10 : 0,
      backend: this.info.backend,
    };
  }

  dispose(): void {
    if (this.#closed) return;
    this.#closed = true;
    try { this.decoder.dispose(); } catch { /* closing */ }
    try { this.runtime.dispose(); } catch { /* closing */ }
    try { this.store.dispose(); } catch { /* closing */ }
    try { this.engine.dispose(); } catch { /* closing */ }
  }
}
