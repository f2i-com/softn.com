/**
 * Tests of an app's backend that an app carries as files: requests in their order, and what each
 * must answer. Each test runs the backend by itself, on databases made anew from the app's own
 * schema and migrations, so nothing a person has saved is read or changed.
 */
import { createUiBackendBridge, hasEmbeddedBackend } from './uiBackendBridge';

export interface RequestStep {
  method: string;
  /** With its query, as the app's page writes it. */
  path: string;
  headers?: Record<string, string>;
  /** A text as it is, anything else as JSON. */
  body?: unknown;
  expect?: { status?: number; contains?: string[]; excludes?: string[] };
}
export interface RequestTest {
  name: string;
  steps: RequestStep[];
}
export interface RequestTestResult {
  name: string;
  ok: boolean;
  /** What was wrong, for a test that failed. */
  why?: string;
  /** The status of each request that was sent. */
  statuses: number[];
}
export interface RunOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}
export interface AppFiles {
  textFiles: Record<string, string>;
  binaryFiles?: Record<string, Uint8Array>;
}

export const TEST_FILE = /^tests\/[^/]+\.requests\.json$/;
const MAX_STEPS = 40;
const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];

const record = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const texts = (value: unknown): value is string[] => Array.isArray(value) && value.every((one) => typeof one === 'string');

/** A test as a file or a model wrote it, or an error that says what is wrong with it. */
export function readRequestTest(value: unknown): RequestTest {
  if (!record(value) || typeof value.name !== 'string' || !value.name.trim()) throw new Error('A test needs a name.');
  if (!Array.isArray(value.steps) || value.steps.length === 0 || value.steps.length > MAX_STEPS) throw new Error(`A test needs from one to ${MAX_STEPS} requests in "steps".`);
  const steps = value.steps.map((step: unknown, index): RequestStep => {
    const which = `Request ${index + 1} of the test`;
    if (!record(step) || typeof step.path !== 'string' || !step.path.startsWith('/') || step.path.startsWith('//')) throw new Error(`${which} needs a path that begins with "/".`);
    const method = typeof step.method === 'string' ? step.method.toUpperCase() : 'GET';
    if (!METHODS.includes(method)) throw new Error(`${which} has the method ${method}, which is not one of ${METHODS.join(', ')}.`);
    if (step.headers !== undefined && (!record(step.headers) || !texts(Object.values(step.headers)))) throw new Error(`${which} has headers that are not texts.`);
    const expect = step.expect;
    if (expect !== undefined) {
      if (!record(expect)) throw new Error(`${which} has an "expect" that is not an object.`);
      if (expect.status !== undefined && !Number.isInteger(expect.status)) throw new Error(`${which} expects a status that is not a number.`);
      if ([expect.contains, expect.excludes].some((list) => list !== undefined && !texts(list))) throw new Error(`${which} needs lists of texts in "contains" and "excludes".`);
    }
    return {
      method, path: step.path,
      ...(step.headers === undefined ? {} : { headers: step.headers as Record<string, string> }),
      ...(step.body === undefined ? {} : { body: step.body }),
      ...(expect === undefined ? {} : { expect: expect as RequestStep['expect'] }),
    };
  });
  if (!steps.some(({ expect }) => expect && (expect.status !== undefined || expect.contains?.length || expect.excludes?.length))) throw new Error('A test needs at least one request that expects something.');
  return { name: value.name.trim(), steps };
}

function wrongWith({ expect }: RequestStep, status: number, body: string): string | undefined {
  if (expect?.status !== undefined && status !== expect.status) return `answered ${status}, and ${expect.status} was expected`;
  const missing = expect?.contains?.find((text) => !body.includes(text));
  if (missing !== undefined) return `answered ${status} without “${missing}”`;
  const there = expect?.excludes?.find((text) => body.includes(text));
  return there === undefined ? undefined : `answered ${status} with “${there}”, which must not be in it`;
}

export async function runRequestTest(
  manifest: Record<string, unknown>,
  files: AppFiles,
  test: RequestTest,
  { signal, timeoutMs = 30_000 }: RunOptions = {}
): Promise<RequestTestResult> {
  const statuses: number[] = [];
  const failed = (why: string): RequestTestResult => ({ name: test.name, ok: false, why, statuses });
  if (!hasEmbeddedBackend(manifest)) return failed('The app has no backend to send requests to.');
  signal?.throwIfAborted();
  const bridge = createUiBackendBridge({ appId: 'request-test', manifest, ...files, persistStorage: false })!;
  let stop!: (error: Error) => void;
  const stopped = new Promise<never>((_, reject) => { stop = reject; });
  stopped.catch(() => undefined);
  const cancel = () => stop(signal!.reason instanceof Error ? signal!.reason : new Error('Cancelled.'));
  signal?.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(() => stop(new Error(`It took longer than ${timeoutMs / 1000} seconds.`)), timeoutMs);
  try {
    bridge.activate();
    for (const [index, step] of test.steps.entries()) {
      const which = `Request ${index + 1} (${step.method} ${step.path})`;
      const answer = await Promise.race([bridge.netFetchHandler(step.path, { method: step.method, headers: step.headers ?? {}, body: step.body }), stopped]);
      if (!answer) return failed(`${which} is to an address the backend does not answer.`);
      statuses.push(answer.status);
      const why = wrongWith(step, answer.status, answer.body);
      if (why) return failed(`${which} ${why}.`);
    }
    return { name: test.name, ok: true, statuses };
  } catch (error) {
    if (signal?.aborted) throw error;
    return failed(error instanceof Error ? error.message : String(error));
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
    bridge.dispose();
  }
}

/** The tests among an app's files. One that cannot be read is a test that failed. */
export async function runAppTests(files: AppFiles, options?: RunOptions): Promise<RequestTestResult[]> {
  const results: RequestTestResult[] = [];
  const paths = Object.keys(files.textFiles).filter((path) => TEST_FILE.test(path)).sort();
  if (paths.length === 0) return results;
  const manifest = JSON.parse(files.textFiles['manifest.json'].replace(/^\uFEFF/, '')) as Record<string, unknown>;
  for (const path of paths) {
    let test: RequestTest;
    try {
      test = readRequestTest(JSON.parse(files.textFiles[path]));
    } catch (error) {
      results.push({ name: path, ok: false, why: error instanceof Error ? error.message : String(error), statuses: [] });
      continue;
    }
    results.push(await runRequestTest(manifest, files, test, options));
  }
  return results;
}
