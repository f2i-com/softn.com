/**
 * Requests of one app to another that runs already, in this tab or in another one.
 *
 * An app's databases are held by the copy that runs. A second copy started to answer a request would
 * read what was saved last, and what it wrote would be in the way of the first one's next save. So
 * the copy that runs is asked, wherever it is, and one is started (./provider) only when none does.
 */

import type { LocalBackendTransport } from '@softn/container/backend';
import type { UiBackendBridge } from '@softn/runtime-shell/uiBackendBridge';

export interface AppRequest { method: 'GET' | 'POST'; path: string; headers: Record<string, string>; body?: string }
export interface AppAnswer { status: number; body: string }
/** A request that sends something is answered once what it changed is saved. */
export type Answering = (request: AppRequest) => Promise<AppAnswer>;

/** What a running app has to answer with. */
export interface RunningApp {
  name: string;
  /** Asked now what it may do, its backend is withheld: what is sent to it waits, and is not refused. */
  pending: boolean;
  /** The bridge of an app that SoftN draws; undefined for one with a page of its own, whose `backend` it is then. */
  bridge?: Pick<UiBackendBridge, 'netFetchHandler'> | null;
  backend?: Pick<LocalBackendTransport, 'fetch'> | null;
  save(): Promise<unknown>;
}
export async function answerFrom({ name, pending, bridge, backend, save }: RunningApp, { method, path, headers, body }: AppRequest): Promise<AppAnswer> {
  if (pending) throw new Error(`${name} waits for an answer to what it asks for.`);
  let answer: AppAnswer;
  if (bridge !== undefined) {
    const got = await bridge?.netFetchHandler(path, { method, headers, body });
    if (!got) throw new Error(`${name} does not answer at ${path}.`);
    answer = { status: got.status, body: String(got.body ?? '') };
  } else {
    if (!backend) throw new Error(`${name} is still starting.`);
    const [pathname, query = ''] = path.split('?');
    const got = await backend.fetch({ method, path: pathname, query, headers, body, url: `http://localhost${path}` });
    answer = { status: got.status, body: new TextDecoder().decode(got.body) };
  }
  if (method === 'POST') await save();
  return answer;
}

const answering = new Map<string, Answering[]>();
const CHANNEL = 'softn-web:app-request';
/** The other tabs say at once whether they run it. */
const HEAR_WAIT_MS = 300;
export const ANSWER_WAIT_MS = 30_000;

type Said =
  | { who: string; app: string }
  | { here: string; tab: string }
  | { to: string; tab: string; app: string; request: AppRequest }
  | { re: string; answer?: AppAnswer; why?: string };

const tab = Math.random().toString(36).slice(2);
const said = (problem: unknown): string => (problem instanceof Error ? problem.message : String(problem));
let listening: BroadcastChannel | null = null;

/** Up while an app that offers something runs here, so that a page with none can be put away whole by the browser. */
function listen(): void {
  if (answering.size === 0) {
    listening?.close();
    listening = null;
    return;
  }
  if (listening || typeof BroadcastChannel === 'undefined') return;
  const channel = new BroadcastChannel(CHANNEL);
  listening = channel;
  const say = (what: Said) => { try { channel.postMessage(what); } catch { /* Closed since: the app has ended. */ } };
  channel.onmessage = ({ data }: MessageEvent<Said>) => {
    if (!data) return;
    if ('who' in data) {
      if (answering.has(data.app)) say({ here: data.who, tab });
    } else if ('to' in data && data.tab === tab) {
      const answer = answering.get(data.app)?.at(-1);
      if (!answer) say({ re: data.to, why: 'It was closed.' });
      else answer(data.request).then((got) => say({ re: data.to, answer: got }), (problem) => say({ re: data.to, why: said(problem) }));
    }
  };
}

/** While an app runs that offers something: how its backend is asked. Returns what ends that. */
export function whileAnswering(app: string, answer: Answering): () => void {
  answering.set(app, [...(answering.get(app) ?? []), answer]);
  listen();
  return () => {
    const left = (answering.get(app) ?? []).filter((one) => one !== answer);
    if (left.length) answering.set(app, left);
    else answering.delete(app);
    listen();
  };
}

export const runsHere = (app: string): boolean => answering.has(app);

/** The copy of an app that runs, here or in another tab, or null when none does. */
export async function runningCopy(app: string): Promise<Answering | null> {
  const here = answering.get(app)?.at(-1);
  if (here) return here;
  if (typeof BroadcastChannel === 'undefined') return null;
  const channel = new BroadcastChannel(CHANNEL);
  try {
    const there = await new Promise<string | null>((resolve) => {
      const who = crypto.randomUUID();
      setTimeout(() => resolve(null), HEAR_WAIT_MS);
      channel.onmessage = ({ data }: MessageEvent<Said>) => { if (data && 'here' in data && data.here === who) resolve(data.tab); };
      channel.postMessage({ who, app } satisfies Said);
    });
    return there === null ? null : (request) => askTab(there, app, request);
  } finally {
    channel.close();
  }
}

async function askTab(there: string, app: string, request: AppRequest): Promise<AppAnswer> {
  const channel = new BroadcastChannel(CHANNEL);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await new Promise<AppAnswer>((resolve, reject) => {
      const to = crypto.randomUUID();
      timer = setTimeout(() => reject(new Error('It is open in another tab, which has not answered.')), ANSWER_WAIT_MS);
      channel.onmessage = ({ data }: MessageEvent<Said>) => {
        if (!data || !('re' in data) || data.re !== to) return;
        if (data.answer) resolve(data.answer);
        else reject(new Error(data.why ?? 'It did not answer.'));
      };
      channel.postMessage({ to, tab: there, app, request } satisfies Said);
    });
  } finally {
    clearTimeout(timer);
    channel.close();
  }
}
