/**
 * An app's `crypto.subtle`, done by the browser's own, with the app's keys kept here.
 *
 * It runs in the app's Worker, and where the Worker has none, on the page that has the app. In a
 * frame with an origin of its own (the sandbox every app on softn.com is in), Chromium holds a
 * Worker made from a blob to be no secure context though the page that made it is one: the app had
 * no `crypto.subtle` there, and had it in Firefox and Safari. On a page that is itself
 * no secure context (plain http), an app has none, as a page of its own would have none.
 */
import { base64ToBytes, bytesToBase64 } from './archive';

/** What the app's crypto.subtle does, each by the Worker's own; and those that make keys, which an app holds so many of at once. */
const SUBTLE_OPS = new Set(['encrypt', 'decrypt', 'sign', 'verify', 'digest', 'generateKey', 'deriveKey', 'deriveBits', 'importKey', 'exportKey', 'wrapKey', 'unwrapKey']);
const MAKES_KEYS = new Set(['generateKey', 'deriveKey', 'importKey', 'unwrapKey']);
const MAX_CRYPTO_KEYS = 10_000;
const MAX_CRYPTO_KEY_BYTES = 64 * 1024 * 1024;
/** The most one key may hold, and (in bits, eight times this) the most derived at once. */
const MAX_ONE_KEY_BYTES = 1024 * 1024;

/** What a key asks to hold, in bytes, by the algorithm it is made with: its length, or an RSA modulus (its private key holds about five of those). */
function askedKeyBytes(algorithm: unknown): number {
  if (!algorithm || typeof algorithm !== 'object') return 0;
  const told = algorithm as { length?: unknown; modulusLength?: unknown };
  const bits = Math.max(Number(told.length) || 0, (Number(told.modulusLength) || 0) * 5);
  return Number.isFinite(bits) && bits > 0 ? Math.ceil(bits / 8) : 0;
}

/** The ids of the keys in an answer of crypto.subtle (`$k`), into `into`. */
export function collectKeyIds(value: unknown, into: Set<string>, depth: number): void {
  if (depth > 16 || !value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (const item of value) collectKeyIds(item, into, depth + 1);
    return;
  }
  const record = value as Record<string, unknown>;
  const key = record.$k as { id?: unknown } | undefined;
  if (key && typeof key === 'object' && typeof key.id === 'string') into.add(key.id);
  for (const item of Object.values(record)) collectKeyIds(item, into, depth + 1);
}

/** Whether the browser's own is here. */
export function hasSubtle(): boolean {
  return typeof crypto !== 'undefined' && typeof crypto.subtle === 'object' && crypto.subtle !== null;
}

export class SubtleCalls {
  /** The app's keys for crypto.subtle, by the id its side knows each by. */
  private readonly keys = new Map<string, CryptoKey>();
  private nextKey = 1;
  /** Keys being made now, and what the keys kept hold (counted by the call that made them). */
  private making = 0;
  private keyBytes = 0;
  private readonly weights = new Map<string, number>();
  private disposed = false;

  /**
   * A call of the app's crypto.subtle, done by the browser's own here: its arguments as the app's side
   * wrote them (bytes as base64, a key by its id), its answer the same way back (bytes as
   * numbers, which the app's side reads at once; a key as its id and what it is).
   */
  async run(text: string): Promise<unknown> {
    const failed = (name: string, message: string) => ({ error: { name, message } });
    const subtle = typeof crypto !== 'undefined' ? crypto.subtle : undefined;
    if (!subtle) return failed('NotSupportedError', 'crypto.subtle is not available where this app runs.');
    let asked: { op?: unknown; args?: unknown };
    try {
      asked = JSON.parse(text) as { op?: unknown; args?: unknown };
    } catch {
      return failed('TypeError', 'The call to crypto.subtle could not be read.');
    }
    const { op, args } = asked;
    if (typeof op !== 'string' || !SUBTLE_OPS.has(op) || !Array.isArray(args)) return failed('TypeError', 'crypto.subtle has no such operation.');
    // What a key asks to hold, read before it is made: a key's size may be a number in the call
    // (an HMAC or a derived key's length, an RSA modulus), and keys of 24 MB each passed a
    // budget that weighed each by the size of its call. Bits derived are held to it too.
    const asks = op === 'generateKey' ? askedKeyBytes(args[0]) : op === 'deriveKey' ? askedKeyBytes(args[2]) : 0;
    if (asks > MAX_ONE_KEY_BYTES) return failed('QuotaExceededError', `A key here holds at most ${MAX_ONE_KEY_BYTES / 1024 / 1024} MB.`);
    if (op === 'deriveBits' && args[2] !== undefined && args[2] !== null) {
      // As the browser reads it, an unsigned long: a negative length wrapped round to billions
      // of bits, past a cap that compared the number as it was written. Missing or null (ECDH's
      // whole secret) is the algorithm's own.
      const written = Number(args[2]);
      const bits = Number.isFinite(written) ? ((Math.trunc(written) % 2 ** 32) + 2 ** 32) % 2 ** 32 : 0;
      if (bits > MAX_ONE_KEY_BYTES * 8) return failed('OperationError', `At most ${MAX_ONE_KEY_BYTES * 8} bits are derived at once here.`);
      args[2] = bits;
    }
    // Keys held to a number and to what they hold, those being made counted with those made:
    // calls made together all passed a count of the keys made so far.
    const makesKey = MAKES_KEYS.has(op);
    const weight = makesKey ? Math.max(1024, text.length, asks) : 0;
    const reserveSlots = makesKey ? (op === 'generateKey' ? 2 : 1) : 0;
    if (makesKey && (this.keys.size + this.making + reserveSlots > MAX_CRYPTO_KEYS || this.keyBytes + weight > MAX_CRYPTO_KEY_BYTES)) {
      return failed('QuotaExceededError', `An app holds at most ${MAX_CRYPTO_KEYS} keys, of ${MAX_CRYPTO_KEY_BYTES / 1024 / 1024} MB in all, at once in a web container.`);
    }
    if (weight > 0) {
      this.making += reserveSlots;
      this.keyBytes += weight;
    }
    const mintedIds = new Set<string>();
    try {
      const given = args.map((arg) => this.argument(arg, 0));
      const run = (subtle as unknown as Record<string, (...values: unknown[]) => Promise<unknown>>)[op];
      const result = await run.apply(subtle, given);
      if (this.disposed) return { ok: false };
      const value = this.answer(result, 0);
      collectKeyIds(value, mintedIds, 0);
      return { ok: true, value };
    } catch (err) {
      const e = err as { name?: unknown; message?: unknown } | null;
      return failed(typeof e?.name === 'string' ? e.name : 'OperationError', typeof e?.message === 'string' ? e.message : String(err));
    } finally {
      if (weight > 0) {
        this.making = Math.max(0, this.making - reserveSlots);
        // What a key (or asymmetric keypair) holds is split across the exact key ids minted by this call
        // so concurrent calls never cross-attribute weights and dropping either half returns its exact share.
        const minted = [...mintedIds];
        if (minted.length === 0) {
          this.keyBytes -= weight;
        } else {
          const perKey = Math.floor(weight / minted.length);
          let assigned = 0;
          for (let idx = 0; idx < minted.length; idx++) {
            const share = idx === minted.length - 1 ? weight - assigned : perKey;
            assigned += share;
            this.weights.set(minted[idx], share);
          }
        }
      }
    }
  }

  /** An argument as the app's side wrote it, made what crypto.subtle takes. */
  private argument(value: unknown, depth: number): unknown {
    if (depth > 16) throw new TypeError('An argument to crypto.subtle is nested too deeply.');
    if (value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map((item) => this.argument(item, depth + 1));
    const told = value as Record<string, unknown>;
    if (typeof told.$b === 'string') return base64ToBytes(told.$b);
    if (typeof told.$k === 'string') {
      const key = this.keys.get(told.$k);
      if (!key) throw new DOMException('The key was let go of.', 'InvalidAccessError');
      return key;
    }
    const out: Record<string, unknown> = {};
    for (const [name, item] of Object.entries(told)) if (name !== '__proto__') out[name] = this.argument(item, depth + 1);
    return out;
  }

  /** An answer of crypto.subtle, as the app's side reads it: a key kept here and named. */
  private answer(value: unknown, depth: number): unknown {
    if (depth > 16 || value === null || value === undefined || typeof value !== 'object') return value ?? null;
    // Told by what each is, not by instanceof: what Web Crypto answers with need not be of the realm this code runs in.
    const kind = Object.prototype.toString.call(value);
    // As base64, which the app's side reads in pieces: as numbers, an answer of more than two
    // million bytes was more than the engine takes in at once, and never came.
    if (kind === '[object ArrayBuffer]') return { $b64: bytesToBase64(new Uint8Array(value as ArrayBuffer)) };
    if (ArrayBuffer.isView(value)) return { $u64: bytesToBase64(new Uint8Array(value.buffer, value.byteOffset, value.byteLength)) };
    if (Array.isArray(value)) return value.map((item) => this.answer(item, depth + 1));
    if (kind === '[object CryptoKey]') {
      const key = value as CryptoKey;
      const id = `k${this.nextKey++}`;
      this.keys.set(id, key);
      return { $k: { id, type: key.type, extractable: key.extractable, algorithm: this.answer(key.algorithm, depth + 1), usages: [...key.usages] } };
    }
    const out: Record<string, unknown> = {};
    for (const [name, item] of Object.entries(value as Record<string, unknown>)) out[name] = this.answer(item, depth + 1);
    // A key pair's two halves are its own properties only in some browsers.
    for (const name of ['publicKey', 'privateKey']) {
      const half = (value as Record<string, unknown>)[name];
      if (!(name in out) && half !== undefined) out[name] = this.answer(half, depth + 1);
    }
    return out;
  }

  /** A key let go of, and what it held given back to the budget. */
  drop(id: string): void {
    this.keys.delete(id);
    const weight = this.weights.get(id);
    if (weight === undefined) return;
    this.keyBytes -= weight;
    this.weights.delete(id);
  }

  /** The app has ended: its keys go with it. */
  dispose(): void {
    this.disposed = true;
    this.keys.clear();
    this.weights.clear();
    this.keyBytes = 0;
  }
}
