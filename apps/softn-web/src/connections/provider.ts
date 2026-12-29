/**
 * The apps on this device that offer a module, and asking one of them.
 *
 * An app that does not run is started without its page for the request: its own backend, on its own
 * databases, in a worker of its own, and only while nobody has the app open (./hold). The app that
 * asked sees the answer and none of that.
 */
import { unzipSync } from 'fflate';
import { createUiBackendBridge, hasEmbeddedBackend, type UiBackendBridge } from '@softn/runtime-shell/uiBackendBridge';
import { readConnections, type ConnectionOffer } from '@softn/runtime-shell/connections';
import { getCachedAppByOrigin, getCachedApps, type CachedApp } from '../lib/appCache';
import { containerStoragePrefix } from '../lib/appCacheStorage';
import { hasDraft } from '../lib/editIndex';
import { runningCopy, runsHere, type AppAnswer, type AppRequest } from './answering';
import { holdHidden, type HiddenHold } from './hold';
import { senderOf } from './store';

/** The copy that was started answers what is asked right after, and is stopped. */
const IDLE_MS = 1500;
const LARGEST_ANSWER = 2 * 1024 * 1024;

export function manifestOf(bundle: Uint8Array): Record<string, unknown> {
  const { 'manifest.json': bytes } = unzipSync(bundle, { filter: ({ name, originalSize }) => name === 'manifest.json' && originalSize < 2 * 1024 * 1024 });
  const manifest: unknown = bytes ? JSON.parse(new TextDecoder().decode(bytes)) : null;
  return manifest && typeof manifest === 'object' && !Array.isArray(manifest) ? manifest as Record<string, unknown> : {};
}
export function offerOf(app: CachedApp, module: string): ConnectionOffer | undefined {
  try {
    return readConnections(manifestOf(app.bundleData)).offers.find((offer) => offer.module === module);
  } catch (error) {
    console.warn(`[SoftN Web] What ${app.name} offers other apps cannot be read.`, error);
    return undefined;
  }
}

/**
 * The apps that offer a module, the one opened last first. All of them: anybody can give an app the
 * name of another, so which of two is meant is for the person to say. Of the versions of one app,
 * whose data the person took from one to the next, it is the one they went on with.
 */
export async function providersOf(module: string, except: string): Promise<{ app: CachedApp; offer: ConnectionOffer }[]> {
  const all = await getCachedApps();
  const left = new Set(all.flatMap(({ origin, continuedFrom, wentBackTo }) => {
    // Gone on from, unless the person went back to it: then this one is what they left.
    if (!continuedFrom) return [];
    return wentBackTo ? [origin] : [continuedFrom.origin];
  }));
  return all.flatMap((app) => {
    const offer = app.origin && app.origin !== except && !left.has(app.origin) ? offerOf(app, module) : undefined;
    return offer ? [{ app, offer }] : [];
  });
}

interface Started { bridge: UiBackendBridge; hold: HiddenHold; failed: string; save?: () => Promise<unknown>; timer?: ReturnType<typeof setTimeout> }
const started = new Map<string, Started>();
/** One thing at a time with each app: a request, or its end. */
const turns = new Map<string, Promise<unknown>>();
function inTurn<T>(origin: string, work: () => Promise<T>): Promise<T> {
  const turn = (turns.get(origin) ?? Promise.resolve()).then(work, work);
  turns.set(origin, turn);
  const after = (): void => { if (turns.get(origin) === turn) turns.delete(origin); };
  turn.then(after, after);
  return turn;
}

/** Stops the copy, with what it has saved: it may have changed something for a request that only read. */
async function stop(origin: string): Promise<void> {
  const copy = started.get(origin);
  if (!copy) return;
  clearTimeout(copy.timer);
  started.delete(origin);
  await copy.save?.().catch(() => {});
  copy.bridge.dispose();
  copy.hold.release();
}

/** Asks an app: the copy that runs, or one started for it. Rejects when it cannot be reached. */
export async function requestApp(app: CachedApp, request: AppRequest): Promise<AppAnswer> {
  const origin = app.origin!;
  // While a copy without a page is up, nobody has the app open, in any tab.
  const running = started.has(origin) && !runsHere(origin) ? null : await runningCopy(origin);
  if (running) return checked(await running(request));
  if (hasDraft(origin)) throw new Error(`${app.name} was changed on this device. It answers while it is open.`);
  if (!navigator.locks) throw new Error(`${app.name} answers only while it is open: this page is not served securely.`);
  return inTurn(origin, () => askStarted(app, request));
}

async function start(app: CachedApp): Promise<Started> {
  const origin = app.origin!;
  const hold = await holdHidden(origin, () => void inTurn(origin, () => stop(origin))).catch(() => {
    throw new Error(`${app.name} is open, and does not answer now.`);
  });
  try {
    // It may have been removed, or its data replaced, while this waited for whoever did it.
    const now = await getCachedAppByOrigin(origin);
    if (!now) throw new Error(`${app.name} is not on this device any more.`);
    if (now.requestedCapabilities?.length && !now.permissionsPromptedAt) throw new Error(`${app.name} has a question for the person first. It answers once that is answered.`);
    const manifest = manifestOf(now.bundleData);
    if (!hasEmbeddedBackend(manifest)) throw new Error(`${app.name} has no backend to ask.`);
    const copy: Started = {
      failed: '', hold,
      bridge: createUiBackendBridge({
        appId: origin, storagePrefix: containerStoragePrefix(origin), manifest, bundleBytes: now.bundleData, persistStorage: true,
        onDatabases: (databases) => { copy.save = databases?.saveAll ?? copy.save; },
        onStartFailed: (why) => { copy.failed = why; },
      })!,
    };
    started.set(origin, copy);
    return copy;
  } catch (error) {
    hold.release();
    throw error;
  }
}

async function askStarted(app: CachedApp, request: AppRequest): Promise<AppAnswer> {
  const origin = app.origin!;
  const copy = started.get(origin) ?? await start(app);
  clearTimeout(copy.timer);
  let over = true;
  try {
    const answer = await copy.bridge.netFetchHandler(request.path, { method: request.method, headers: request.headers, body: request.body });
    if (!answer) throw new Error(`${app.name} does not answer at ${request.path.split('?')[0]}.`);
    // It has what it was sent once the browser has its databases.
    if (request.method === 'POST') await copy.save?.();
    over = await copy.hold.awaited();
    return checked({ status: answer.status, body: String(answer.body ?? '') });
  } catch (error) {
    throw copy.failed ? new Error(copy.failed) : error;
  } finally {
    if (over) await stop(origin);
    else copy.timer = setTimeout(() => void inTurn(origin, () => stop(origin)), IDLE_MS);
  }
}

function checked(answer: AppAnswer): AppAnswer {
  if (answer.body.length > LARGEST_ANSWER) throw new Error('Its answer is too large.');
  return answer;
}

/** The versions whose data an app went on with, the latest first, and what all of them send under. */
export async function historyOf(origin: string): Promise<{ earlier: string[]; sender: string }> {
  const earlier: string[] = [];
  for (let at = (await getCachedAppByOrigin(origin))?.continuedFrom?.origin; at && at !== origin && !earlier.includes(at); at = (await getCachedAppByOrigin(at))?.continuedFrom?.origin) earlier.push(at);
  return { earlier, sender: await senderOf(origin, earlier) };
}
