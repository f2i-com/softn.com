import {check, integer} from './common.mjs';
import {prepareDecode, stepInputs, prepareSelfFeeding, selfFeedingInputs} from './decode.mjs';
import {sampleLogits, checkSampling} from './sampling.mjs';

/**
 * How many tokens a prompt chunk covers, and the fewest worth running as one:
 * a short chunk is padded, and costs what a full one does. Measured on
 * Qwen3-0.6B: a chunk of 64 takes about four single steps on WebGPU and eight
 * on WebGL2, and on WASM, where every row is work, a chunk of 16 takes six.
 * `cpu` is for any other backend. `few` is a smaller chunk, for a prompt or
 * what is left of one that two of those hold: 13 tokens take the Radeon built
 * into a desktop Ryzen 110 ms in a chunk of 16, and 380 ms in one of 64.
 */
export const PROMPT_CHUNK = Object.freeze({
  webgpu: Object.freeze({tokens: 64, worth: 6, few: 16}), webgl2: Object.freeze({tokens: 64, worth: 9}),
  cpu: Object.freeze({tokens: 16, worth: 7}),
});
/**
 * How far a device may run ahead of the host, by backend: `steps` in one
 * submission at most, and no more of them than take about `ms`, which is how
 * long a caller waits to see tokens or to stop; `chunks` is the same for the
 * chunks of a prompt. `first` steps, or one chunk, tell how long they take.
 * `overlap`: the next submission is made before this one's values are read, so
 * that the device never waits for the host between them. On a backend that is
 * not here every token is chosen from logits read back, and a prompt goes a
 * chunk at a time.
 */
export const AHEAD = Object.freeze({webgpu: Object.freeze({steps: 32, chunks: 8, ms: 40, first: 4, overlap: true})});
/** The tokens a graph that feeds itself remembers for the repetition penalty, unless more are asked for. */
const RECENT = 64;
/** The most top-k a device chooses among (gpu-lab's MOST_CANDIDATES). */
const DEVICE_TOP_K = 256;
/** A chunk graph is prepared for a prompt this many times what is worth a chunk. */
const PREPARE_FOR = 2;
/** What a chunk takes, in ms, on a device where the rest of a prompt is worth a graph of `few` tokens beside it: preparing one takes about 60. */
const SLOW_CHUNK = 120;

/**
 * A model decoding from caches it keeps on the device: a prompt a chunk at a
 * time, then a token at a time.
 *
 * Two prepared graphs over one model. The decode graph covers one position;
 * the prompt graph covers `chunk` of them and reads every weight once for all.
 * They are sessions that `share`: the weights are on the device once, and the
 * caches one writes are the caches the other reads, so nothing is copied when
 * a prompt ends and generation begins. A third graph covers `few` tokens: a
 * short prompt has it in place of the large one, and the rest of a long one
 * where chunks prove slow (SLOW_CHUNK).
 *
 * `graph(tokens)` is the plugin's decode template covering that many
 * positions: a decode step for 1, and null for more from a plugin that builds
 * no chunks (its prompts then go a token at a time). `ahead` is this backend's
 * AHEAD unless given; null has the host choose every token.
 *
 * Where a device can choose a token itself, a third session runs several steps
 * in one submission, each fed the token the one before it chose (`more`).
 *
 * It remembers which tokens the caches hold. A prompt that begins with them --
 * the next turn of a conversation -- is only run from where it differs.
 */
export class CachedDecoder {
  #runtime; #weights; #limits; #graph; #chunk; #few; #worth; #one; #many; #some; #self; #ahead; #step = new Pace(); #landed = 0; #queued = null; #planned = {}; #tokens = []; #busy = false;
  constructor(token, fields) {
    check(token === OPEN, 'HOST', 'Use CachedDecoder.open()');
    ({runtime: this.#runtime, weights: this.#weights, limits: this.#limits, graph: this.#graph,
      chunk: this.#chunk, few: this.#few, worth: this.#worth, one: this.#one, ahead: this.#ahead} = fields);
  }
  /** `expect`: how many tokens the first prompt has, if that is known, to compile for it. */
  static async open({runtime, weights, limits, graph, chunk, few, worth, expect = Infinity, ahead = AHEAD[runtime?.info?.().backend] ?? null}) {
    check(typeof runtime?.prepare === 'function', 'HOST', 'This runtime cannot prepare a plan');
    const usual = PROMPT_CHUNK[runtime.info?.().backend] ?? PROMPT_CHUNK.cpu;
    few ??= chunk === undefined ? usual.few ?? 0 : 0;
    chunk ??= usual.tokens; worth ??= Math.max(2, Math.ceil(chunk * usual.worth / usual.tokens));
    integer(chunk, 1, 4096, 'Prompt chunk'); integer(worth, 2, 4096, 'Tokens worth a chunk'); integer(few, 0, chunk, 'Small prompt chunk');
    const plan = await prepareDecode(await graph(1), weights, limits);
    check(plan.tokens === 1, 'SHAPE', 'A decode graph covers one token');
    chunk = Math.min(chunk, plan.context);
    // (No smaller one where two of them are no less than the large one, or one is not worth running.)
    if (few * 2 > chunk || few < worth) few = 0;
    const decoder = new CachedDecoder(OPEN, {runtime, weights, limits, graph, chunk, few, worth, ahead, one: {plan, session: null}});
    if (runtime.compiles) await decoder.#foresee(expect);
    // The plan's arrays are its own or the weight store's, and neither is written to.
    decoder.#one.session = await runtime.prepare(plan.program, {resident: plan.resident, typedOutputs: true, owned: true});
    return decoder;
  }
  get context() { return this.#one.plan.context; }
  get plan() { return this.#one.plan; }
  /** The tokens the caches hold, which is where the next one goes. */
  get tokens() { return [...this.#tokens]; }
  get position() { return this.#tokens.length; }
  /** Why prompts go a token at a time, if a chunk graph was wanted and could not be had. */
  chunkUnavailable = null;
  /** Why every token is chosen by the host, if the device could have been asked to. */
  selfFeedingUnavailable = null;
  /**
   * Uploading the weights takes longer than compiling the kernels a prompt and
   * a graph that feeds itself will want, so those are started before it. What
   * goes wrong here goes wrong again where the graph is wanted, and is told there.
   */
  async #foresee(expect) {
    for (const plan of [() => this.#promptPlan(this.#isFew(expect) ? this.#few : this.#chunk), () => this.#ahead ? this.#selfPlan(RECENT) : null])
      try { const it = await plan(); if (it) this.#runtime.warm(it.program); } catch { /* see above */ }
  }
  /** Whether so many tokens are better run in small chunks. */
  #isFew(count) { return count <= 2 * this.#few; }
  /** The plan of a chunk of `size` tokens, or null from a plugin that builds none. */
  async #promptPlan(size) {
    if (this.#planned[size]) return this.#planned[size];
    if (size < this.#worth) return null;
    const template = await this.#graph(size);
    return this.#planned[size] = template ? await prepareDecode(template, this.#weights, this.#limits, {like: this.#one.plan}) : null;
  }
  /** The plan of a step that feeds itself and knows this many recent tokens. */
  async #selfPlan(recent) {
    if (!(this.#planned.self?.recent >= recent)) this.#planned.self = await prepareSelfFeeding(this.#one.plan, this.#weights, this.#limits, {recent});
    return this.#planned.self;
  }
  /** The graph that feeds itself, prepared when a token is first asked for, or null. */
  async #selfFeeding(window) {
    if (this.#self === undefined || (this.#self && this.#self.plan.recent < window)) {
      if (!this.#ahead) return this.#self = null;
      this.#self?.session.dispose(); this.#self = null;
      try {
        const plan = await this.#selfPlan(Math.max(window, RECENT));
        const session = await this.#runtime.prepare(plan.program, {resident: plan.resident, typedOutputs: true, owned: true, share: this.#one.session});
        this.#self = {plan, session};
      } catch (error) { this.selfFeedingUnavailable = `${error.code ?? 'ERROR'}: ${error.message ?? error}`; }
    }
    return this.#self;
  }
  /** The graph to run `rest` tokens of a prompt with, or null for a token at a time. */
  async #chunks(rest) {
    if (rest < this.#worth) return null;
    if (this.#isFew(rest)) {
      if (this.#some === undefined && (this.#many ? this.#many.pace.slow : rest >= this.#worth * PREPARE_FOR)) this.#some = await this.#prompt(this.#few);
      if (this.#some) return this.#some;
    }
    if (this.#many === undefined && rest >= this.#worth * PREPARE_FOR) this.#many = await this.#prompt(this.#chunk);
    return this.#many ?? null;
  }
  /** A prompt graph of `size` tokens, or null where there is none. */
  async #prompt(size) {
    if (size < this.#worth) return null;
    try {
      const plan = await this.#promptPlan(size);
      if (plan) {
        check(plan.tokens === size && plan.context === this.context, 'SHAPE', 'The prompt graph is not a chunk of the decode graph');
        const session = await this.#runtime.prepare(plan.program, {resident: plan.resident, typedOutputs: true, owned: true, share: this.#one.session});
        return {plan, session, pace: new Pace()};
      } else this.chunkUnavailable = 'This plugin builds no prompt chunks';
    } catch (error) { this.chunkUnavailable = `${error.code ?? 'ERROR'}: ${error.message ?? error}`; }
    return null;
  }
  /** Runs `tokens` from the current position; `{logits, stats, backend}` after the last. */
  async #run(tokens, between) {
    // (What was submitted to follow the last token is not what follows now.)
    this.#queued = null;
    const start = this.#tokens.length;
    // How long a chunk takes decides how a short rest is best run, so the first chunk is waited for;
    // the rest is put together meanwhile as a fast device wants it.
    const undecided = at => this.#few > 0 && this.#some === undefined && this.#many?.pace.least === Infinity && this.#isFew(tokens.length - at);
    /** What to run from token `at` on: chunks, as many as `ahead` has the device do at once, or a token. */
    const piece = async at => {
      const chunks = await this.#chunks(tokens.length - at), {plan, session} = chunks ?? this.#one, steps = [], first = at;
      let most = chunks?.pace.ms && this.#ahead?.chunks ? Math.max(1, Math.min(this.#ahead.chunks, Math.round(this.#ahead.ms / chunks.pace.ms))) : 1;
      do {
        const count = chunks ? Math.min(tokens.length - at, plan.tokens) : 1, position = start + at;
        steps.push(await stepInputs(plan, this.#weights, chunks ? {position, tokens: tokens.slice(at, at + count), count} : {position, token: tokens[at]}));
        at += count;
        if (steps.length === 1 && most > 1) most = Math.min(most, stepsAllowed(session, steps[0]));
      } while (steps.length < most && tokens.length - at >= this.#worth && !(chunks === this.#many && this.#some && this.#isFew(tokens.length - at)));
      return {session, steps, chunks, ids: tokens.slice(first, at), end: at};
    };
    // Pieces with the device, oldest first: two at most, so that the next is
    // there when one ends. Only the last token's logits are read: they are a
    // vocabulary wide.
    const flying = [], most = this.#ahead?.overlap ? 2 : 1;
    const land = async () => {
      const {sent, steps, chunks, ids, began} = flying.shift(), result = await sent.result;
      const ms = this.#took(began);
      if (chunks) chunks.pace.add(ms, steps.length, (this.#ahead?.ms ?? 0) / 2);
      this.#tokens.push(...ids);
      return result.steps ? {...result, ...result.steps[steps.length - 1]} : result;
    };
    try {
      for (let at = 0, next = null; at < tokens.length;) {
        while (flying.length >= most) await land();
        await between?.();
        let it = await (next ?? piece(at));
        if (flying.length && undecided(at)) {
          while (flying.length) await land();
          if (this.#many.pace.slow) it = await piece(at);
        }
        const last = it.end === tokens.length, began = now();
        next = null; at = it.end;
        // The next piece is put together while the device is at work on this one.
        const options = {readback: last ? ['logits'] : [], owned: true,
          ...(last || most > 1 ? {} : {meanwhile: () => { if (!undecided(it.end)) { next = piece(it.end); next.catch(() => {}); } }})};
        const sent = most > 1 ? await it.session.submit(it.steps, options) : {result: await it.session.run(it.steps, options)};
        flying.push({...it, sent, began});
      }
    } catch (error) {
      // What has been submitted is run, and stays usable if it ran well.
      try { while (flying.length) await land(); } catch { /* the first error is the one to tell */ }
      throw error;
    }
    let out;
    while (flying.length) out = await land();
    const {logits} = out.outputs;
    check(logits?.data instanceof Float32Array && logits.shape.length === 2 && logits.shape[0] === 1, 'SHAPE',
      'A decode graph must return logits shaped [1, vocab_size]');
    return {logits: logits.data, stats: out.stats, backend: out.backend};
  }
  /** How long the run that has just ended kept the device: from when the one before it ended, if that was later. */
  #took(began) {
    const end = now(), ms = end - Math.max(began, this.#landed);
    this.#landed = end;
    return ms;
  }
  async #alone(work) {
    check(!this.#busy, 'BUSY', 'Await the previous step');
    this.#busy = true;
    try { return await work(); } finally { this.#busy = false; }
  }
  #fits(count) {
    check(this.#tokens.length + count <= this.context, 'CONTEXT',
      `${this.#tokens.length + count} tokens do not fit a context of ${this.context}`);
  }
  /**
   * The logits after `tokens`, a whole prompt from position 0. What the caches
   * already hold of it is kept. `between` runs before each piece of work and
   * may throw to stop there (what has been run stays usable).
   */
  prompt(tokens, {between} = {}) {
    return this.#alone(async () => {
      check(Array.isArray(tokens) && tokens.length > 0, 'CONTEXT', 'A prompt has at least one token');
      let same = 0;
      while (same < tokens.length - 1 && same < this.#tokens.length && tokens[same] === this.#tokens[same]) same++;
      // Nothing to clear: a position is written before any mask opens it.
      this.#tokens.length = same;
      this.#fits(tokens.length - same);
      return this.#run(tokens.slice(same), between);
    });
  }
  /**
   * Submits as many steps from `position` on as the device runs in about
   * AHEAD.ms, of `count` at most, each fed the token the one before it chose;
   * without `start`, the first too.
   */
  async #submit(device, {position, count, asked, start}) {
    const {steps: most, ms, first, overlap} = this.#ahead, [temperature, topK, topP, repetitionPenalty, random, window] = asked, feeds = [];
    const steps = Math.min(count, most, this.context - position, this.#step.ms ? Math.max(1, Math.round(ms / this.#step.ms)) : first);
    for (let i = 0; i < steps; i++) feeds.push(await selfFeedingInputs(device.plan, this.#weights, {position: position + i,
      settings: [temperature, topK, topP, repetitionPenalty, temperature === 0 ? 0 : draw(random)], window, start: i === 0 ? start : undefined}));
    const began = now(), options = {readback: ['next_token'], owned: true};
    return {device, position, steps, asked, began, sent: overlap ? await device.session.submit(feeds, options) : {result: await device.session.run(feeds, options)}};
  }
  /** The logits after one more token. */
  next(token) {
    return this.#alone(() => { this.#fits(1); return this.#run([token]); });
  }
  /**
   * At least one and at most `count` tokens after `token`, chosen as
   * `sampleLogits` chooses them, as many at once as the device runs in about
   * AHEAD.ms. They end with the first of `stop`. The last of them is not in the
   * caches yet: like a token from `next`'s logits, it is what to give next.
   * `penaltyWindow`: how many of the last tokens the repetition penalty is on.
   * `random` may be drawn from ahead of the tokens returned (AHEAD.overlap).
   *
   * On a device the arithmetic of the choice is float32 (gpu-lab's
   * `next_token`), so a draw on the very border between two tokens may go the
   * other way than on the host.
   */
  more(token, {count = 1, stop = [], temperature = 0, topK = 0, topP = 1, repetitionPenalty = 1, penaltyWindow = 64, random = Math.random} = {}) {
    return this.#alone(async () => {
      integer(count, 1, 2 ** 31, 'Tokens to generate'); integer(penaltyWindow, 1, 1024, 'Repetition window'); this.#fits(1);
      const recent = () => repetitionPenalty === 1 ? [] : [...this.#tokens.slice(1 - penaltyWindow), token].slice(-penaltyWindow);
      const options = {temperature, topK, topP, repetitionPenalty};
      checkSampling(options);
      const device = temperature === 0 || (topK >= 1 && topK <= DEVICE_TOP_K) ? await this.#selfFeeding(penaltyWindow) : null;
      // (Of a vocabulary no larger than top-k the host draws in the order of the ids.)
      if (device && (temperature === 0 || topK < device.plan.vocab)) {
        const {ms, first, overlap} = this.#ahead, at = this.#tokens.length, asked = [temperature, topK, topP, repetitionPenalty, random, penaltyWindow];
        // What was submitted last time to follow it, if this is what follows.
        const was = this.#queued; this.#queued = null;
        const same = was && was.token === token && was.position === at && was.device === device && was.steps <= count && was.asked.every((v, i) => v === asked[i]);
        const these = same ? was : await this.#submit(device, {position: at, count, asked, start: {token, recent: recent()}});
        // The next ones are with the device before these are read: they go on
        // from the token it chooses last. If the caller then asks for something
        // else, nothing has to be undone: what they wrote is past the position.
        // (Twice as many at most: putting them together must not take longer
        // than the device takes over these.)
        if (overlap && count > these.steps && at + these.steps < this.context)
          this.#queued = await this.#submit(device, {position: at + these.steps, count: Math.min(count - these.steps, 2 * these.steps), asked})
            // What is wrong with them is the next call's to tell; these are fine, unless the session is not.
            .catch(error => { if (device.session.poisoned) throw error; return null; });
        const result = await these.sent.result, took = this.#took(these.began);
        this.#step.add(took, these.steps, ms / first);
        const tokens = [];
        for (const step of result.steps) {
          const id = step.outputs.next_token.data[0];
          check(id !== -1, 'NUMBER', 'Non-finite logits');
          if (id < 0) break; // too many equal logits for the device to list: the host chooses
          this.#tokens.push(tokens.length ? tokens[tokens.length - 1] : token); tokens.push(id);
          if (stop.includes(id)) break;
        }
        if (this.#queued) this.#queued.token = tokens.length === these.steps ? tokens[tokens.length - 1] : undefined;
        if (tokens.length) return {tokens, backend: result.backend, stats: result.stats};
      }
      const penalised = recent(), out = await this.#run([token]);
      return {tokens: [sampleLogits(out.logits, {...options, recent: penalised, random})], backend: out.backend, stats: out.stats};
    });
  }
  /**
   * Generates after a whole prompt: yields `{tokens, backend, stats}` as tokens
   * come, and returns why it ended: 'stop' (one of `stop` came, which is not
   * yielded), 'length' or 'context'. The options are `more`'s and `prompt`'s;
   * `vocabulary` is how many logits the caller expects.
   */
  async *generate(prompt, {maxNewTokens = 32, stop = [], between, vocabulary, ...options} = {}) {
    if (maxNewTokens < 1) return 'length';
    const {temperature = 0, topK = 0, topP = 1, repetitionPenalty = 1, penaltyWindow = 64, random = Math.random} = options;
    const out = await this.prompt(prompt, {between});
    check(vocabulary === undefined || out.logits.length === vocabulary, 'SHAPE', `A decode graph must return logits shaped [1, ${vocabulary}]`);
    let made = 0, got = {tokens: [sampleLogits(out.logits, {temperature, topK, topP, repetitionPenalty, random,
      recent: repetitionPenalty === 1 ? [] : prompt.slice(-penaltyWindow)})], backend: out.backend, stats: out.stats};
    for (;;) {
      const last = got.tokens[got.tokens.length - 1], ended = stop.includes(last);
      if (ended) got.tokens.pop();
      made += got.tokens.length;
      if (got.tokens.length) yield got;
      if (ended) return 'stop';
      if (made >= maxNewTokens) return 'length';
      if (this.position >= this.context) return 'context';
      await between?.();
      got = await this.more(last, {...options, stop, count: maxNewTokens - made});
    }
  }
  dispose() { this.#self?.session.dispose(); this.#some?.session.dispose(); this.#many?.session.dispose(); this.#one.session.dispose(); }
}
const OPEN = Symbol('open');
/**
 * How long one of a run's parts takes, over the last few runs: with the next
 * run submitted already, one that is seen to end late makes the one after it
 * look short, and only the two together say anything. The first run also
 * compiles its kernels, so what it took is not used: `guess` is, until the next.
 */
class Pace {
  #ms = 0; #parts = 0; ms = 0; least = Infinity;
  get slow() { return this.least > SLOW_CHUNK && this.least < Infinity; }
  add(ms, parts, guess) {
    this.least = Math.min(this.least, ms / parts);
    if (this.ms === 0) { this.ms = guess; return; }
    this.#ms = this.#ms / 2 + ms; this.#parts = this.#parts / 2 + parts;
    this.ms = this.#ms / this.#parts;
  }
}
/** How many steps fed as this one is a session takes in one run. */
function stepsAllowed(session, {inputs}) {
  const {maxInputElements = Infinity, maxStepsPerRun = Infinity} = session.plan?.limits ?? {};
  return Math.min(maxStepsPerRun, Math.floor(maxInputElements / Object.values(inputs).reduce((n, data) => n + data.length, 1)));
}
const now = () => globalThis.performance?.now() ?? Date.now();
function draw(random) {
  const r = random();
  check(Number.isFinite(r) && r >= 0 && r < 1, 'SAMPLING', 'Random source must return [0,1)');
  return r;
}
