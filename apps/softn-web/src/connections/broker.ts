/**
 * What an app that uses other apps' modules can do, one broker for each run of it. It is asked
 * through `backend.call` of 'softn:backend':
 *
 *   connectionStatus { module }            → { state, app, waiting, refused }
 *   connectionAsk    { module }            → the same, after the person was asked
 *   connectionRead   { module, after }     → { rows, next }
 *   connectionSend   { module, id, data }  → { delivery: 'delivered' | 'waiting' | 'refused', why }
 *
 * and answers `{ error, code }` when it cannot: 'not-allowed', 'not-there', 'incompatible',
 * 'unreachable' or 'wrong'.
 *
 * What is sent is kept here until the other app has saved it, and sent again until then, also after
 * this app was closed. So it can arrive twice, always with the same id, and the app that receives
 * it has to know an id it has had (docs/engineering/APP_CONNECTIONS.md).
 *
 * The app learns of another one only what the person allowed: not which apps there are, nor what
 * went wrong in one. That is in the page's console, for who writes them.
 */
import { approvedDelivery, approvedRows, readConnections, whyNotCompatible, type ConnectionOffer, type ConnectionUse } from '@softn/runtime-shell/connections';
import type { CachedApp } from '../lib/appCache';
import type { AppAnswer, AppRequest } from './answering';
import * as store from './store';

export interface AskedConnection {
  use: ConnectionUse;
  /** The apps that offer it. One with a `problem` cannot be chosen. */
  apps: { app: CachedApp; offer: ConnectionOffer; problem: string | null }[];
}
export interface BrokerHost {
  providersOf(module: string, except: string): Promise<{ app: CachedApp; offer: ConnectionOffer }[]>;
  getCachedAppByOrigin(origin: string): Promise<CachedApp | null>;
  offerOf(app: CachedApp, module: string): ConnectionOffer | undefined;
  requestApp(app: CachedApp, request: AppRequest): Promise<AppAnswer>;
  /** The app the person chose, or null for "Not now". One question at a time. */
  ask(asked: AskedConnection, signal: AbortSignal): Promise<CachedApp | null>;
}
type Code = 'not-allowed' | 'not-there' | 'incompatible' | 'unreachable' | 'wrong';
export class ConnectionProblem extends Error {
  constructor(readonly code: Code, message: string) { super(message); }
}

export const MOST_WAITING = 200;
/** The app is told of so many that were refused, the latest. */
export const MOST_REFUSED = 100;
const LARGEST_DELIVERY = 100_000;
/** After so many a "Not now" stands until the app is opened again. */
const MOST_ASKED = 3;
/** The press on "Not now" counts as one of the person's for some seconds. The next has to be another. */
const PRESS_OVER_MS = 6_000;
const FIRST_RETRY_MS = 5_000;
const LAST_RETRY_MS = 5 * 60_000;
const ID = /^[\w.:-]{1,100}$/;

export class ConnectionBroker {
  private readonly uses: ConnectionUse[];
  private readonly ended = new AbortController();
  private readonly declined = new Map<string, { at: number; times: number }>();
  private readonly asking = new Map<string, Promise<unknown>>();
  private sending: Promise<void> = Promise.resolve();
  private retryIn = FIRST_RETRY_MS;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly online = () => { void this.sendWaiting(); };

  constructor(
    private readonly app: {
      origin: string; name: string; manifest: unknown;
      /** The versions whose data it went on with: what they had still to send is sent, once this one is allowed to. */
      earlier?: string[];
      /** What all of them are known by to who receives it. */
      sender?: string;
    },
    private readonly host: BrokerHost,
  ) {
    this.uses = readConnections(app.manifest).uses;
    globalThis.addEventListener?.('online', this.online);
    void this.sendWaiting();
  }

  private get senders(): string[] { return [this.app.origin, ...(this.app.earlier ?? [])]; }
  private get sender(): string { return this.app.sender ?? this.app.origin; }

  /** What the app asked for, answered. Never rejects: the app reads `error`. */
  async call(action: string, input: Record<string, unknown>): Promise<unknown> {
    try {
      const use = this.uses.find(({ module }) => module === input.module);
      if (!use) throw new ConnectionProblem('wrong', 'Its manifest does not say that it uses this module.');
      if (action === 'connectionStatus') return await this.status(use);
      if (action === 'connectionAsk') return await this.ask(use);
      if (action === 'connectionRead') return await this.read(use, input.after);
      if (action === 'connectionSend') return await this.send(use, input.id, input.data);
      throw new ConnectionProblem('wrong', 'There is no such call.');
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error), code: error instanceof ConnectionProblem ? error.code : 'unreachable' };
    }
  }

  dispose(): void {
    this.ended.abort();
    clearTimeout(this.timer);
    globalThis.removeEventListener?.('online', this.online);
  }

  /** Who is allowed, as it is now. Looked up at every call: the person may have taken it back, or updated either app. */
  private async granted(use: ConnectionUse): Promise<{ grant: store.Grant; app: CachedApp; offer: ConnectionOffer }> {
    const grant = await store.readGrant(this.app.origin, use.module);
    const covers = grant && use.read.every((field) => grant.read.includes(field)) && use.send.every((field) => grant.send.includes(field));
    if (!grant || !covers) throw new ConnectionProblem('not-allowed', `Nobody has allowed it to use “${use.module}” of another app.`);
    const app = await this.host.getCachedAppByOrigin(grant.provider);
    if (!app) throw new ConnectionProblem('not-there', `${grant.providerName} is not on this device any more.`);
    const offer = this.host.offerOf(app, use.module);
    if (!offer) throw new ConnectionProblem('incompatible', `${app.name} does not offer “${use.module}” any more.`);
    const problem = whyNotCompatible(use, offer);
    if (problem) throw new ConnectionProblem('incompatible', `${app.name} cannot be used. ${problem}`);
    return { grant, app, offer };
  }

  private async status(use: ConnectionUse) {
    const waiting = (await Promise.all(this.senders.map((app) => store.deliveriesOf(app, use.module)))).flat();
    const refused = waiting.filter((one) => one.refused !== undefined);
    const counts = { waiting: waiting.length - refused.length, refused: refused.map(({ id, refused: why }) => ({ id, why })) };
    try {
      return { state: 'allowed', app: (await this.granted(use)).app.name, ...counts };
    } catch (error) {
      if (!(error instanceof ConnectionProblem)) throw error;
      return { state: error.code, why: error.message, ...counts };
    }
  }

  private async ask(use: ConnectionUse): Promise<unknown> {
    const now = await this.status(use);
    if (now.state === 'allowed') return now;
    // Declined once, it is asked again only for something the person did since.
    const declined = this.declined.get(use.module);
    if (declined && (declined.times >= MOST_ASKED || Date.now() - declined.at < PRESS_OVER_MS || !navigator.userActivation?.isActive)) return now;
    let asked = this.asking.get(use.module);
    if (!asked) {
      asked = this.askPerson(use).finally(() => this.asking.delete(use.module));
      this.asking.set(use.module, asked);
    }
    await asked;
    return this.status(use);
  }

  private async askPerson(use: ConnectionUse): Promise<void> {
    const found = await this.host.providersOf(use.module, this.app.origin);
    if (found.length === 0) throw new ConnectionProblem('not-there', `No app on this device offers “${use.module}”. Open one once, and it is here.`);
    const apps = found.map(({ app, offer }) => ({ app, offer, problem: whyNotCompatible(use, offer) }));
    // Also when none of them will do: that is for the person to read, and not for the app to know.
    const chosen = await this.host.ask({ use, apps }, this.ended.signal);
    if (this.ended.signal.aborted) return;
    if (!chosen) {
      this.declined.set(use.module, { at: Date.now(), times: (this.declined.get(use.module)?.times ?? 0) + 1 });
      return;
    }
    if (!apps.some(({ app, problem }) => app.origin === chosen.origin && !problem)) throw new Error('That app was not offered.');
    this.declined.delete(use.module);
    await store.writeGrant({
      consumer: this.app.origin, consumerName: this.app.name, sender: this.sender, module: use.module,
      provider: chosen.origin!, providerName: chosen.name, read: use.read, send: use.send, at: Date.now(),
    });
    void this.sendWaiting();
  }

  private async read(use: ConnectionUse, after: unknown) {
    if (!use.read.length) throw new ConnectionProblem('wrong', `Its manifest does not say that it reads “${use.module}”.`);
    if (after !== undefined && after !== null && !(Number.isSafeInteger(after) && (after as number) >= 0)) throw new ConnectionProblem('wrong', '"after" must be the "next" of the answer before it.');
    const { app, offer } = await this.granted(use);
    let body: unknown;
    try {
      const answer = await this.host.requestApp(app, { method: 'GET', path: `${offer.read!.path}${after ? `?after=${after as number}` : ''}`, headers: { accept: 'application/json', 'x-softn-from': encodeURIComponent(this.app.name) } });
      if (answer.status !== 200) throw new Error(`It answered with ${answer.status}.`);
      body = JSON.parse(answer.body);
    } catch (error) {
      console.warn(`[SoftN Web] ${app.name} did not answer ${this.app.name} at ${offer.read!.path}.`, error);
      throw new ConnectionProblem('unreachable', `${app.name} cannot answer now.`);
    }
    return approvedRows(body, offer, use.read);
  }

  private async send(use: ConnectionUse, id: unknown, data: unknown) {
    if (!use.send.length) throw new ConnectionProblem('wrong', `Its manifest does not say that it sends to “${use.module}”.`);
    if (typeof id !== 'string' || !ID.test(id)) throw new ConnectionProblem('wrong', 'Give each delivery an "id" of its own: letters, digits and "-", at most 100.');
    // A grant is needed to put anything by. That the other app cannot be reached is no reason not to.
    const grant = await store.readGrant(this.app.origin, use.module);
    if (!grant || !use.send.every((field) => grant.send.includes(field))) throw new ConnectionProblem('not-allowed', `Nobody has allowed it to send to “${use.module}” of another app.`);
    const receive = (await this.granted(use).catch(() => null))?.offer.receive;
    let row;
    try { row = approvedDelivery(data, use.send, receive); } catch (error) { throw new ConnectionProblem('wrong', (error as Error).message); }
    if (JSON.stringify(row).length > LARGEST_DELIVERY) throw new ConnectionProblem('wrong', `A delivery has at most ${LARGEST_DELIVERY} characters.`);
    if (!(await store.readDelivery(this.app.origin, use.module, id))) {
      if ((await store.deliveriesOf(this.app.origin)).filter(({ refused }) => refused === undefined).length >= MOST_WAITING) throw new ConnectionProblem('unreachable', `${MOST_WAITING} deliveries wait already.`);
      await store.writeDelivery({ consumer: this.app.origin, sender: this.sender, provider: grant.provider, module: use.module, id, data: row, at: Date.now(), tries: 0 });
    }
    await this.sendWaiting();
    const left = await store.readDelivery(this.app.origin, use.module, id);
    return !left ? { delivery: 'delivered' } : left.refused !== undefined ? { delivery: 'refused', why: left.refused } : { delivery: 'waiting' };
  }

  /** Sends what waits, oldest first, one at a time over all tabs. Stops at a module that cannot be reached, so what is sent arrives in order. */
  sendWaiting(): Promise<void> {
    const round = async (): Promise<void> => { if (!this.ended.signal.aborted) await this.sendRound(); };
    this.sending = this.sending.then(async () => { await (navigator.locks ? navigator.locks.request(`softn-connections:${this.app.origin}`, round) : round()); }).catch((error) => {
      console.warn('[SoftN Web] What one app has to send another could not be read.', error);
    });
    return this.sending;
  }

  private async sendRound(): Promise<void> {
    clearTimeout(this.timer);
    let stuck = false;
    for (const consumer of this.senders) {
      const unreachable = new Set<string>();
      for (const delivery of await store.deliveriesOf(consumer)) {
        if (delivery.refused !== undefined || unreachable.has(delivery.module)) continue;
        const use = this.uses.find(({ module }) => module === delivery.module);
        if (!use || this.ended.signal.aborted) continue;
        try {
          await this.deliver(delivery, use);
        } catch (error) {
          if (delivery.tries === 0) console.warn(`[SoftN Web] What ${this.app.name} sends to “${delivery.module}” waits.`, error);
          unreachable.add(delivery.module);
          stuck = true;
          await this.note({ ...delivery, tries: delivery.tries + 1 });
        }
      }
    }
    if (!stuck) { this.retryIn = FIRST_RETRY_MS; return; }
    if (this.ended.signal.aborted) return;
    this.timer = setTimeout(() => { void this.sendWaiting(); }, this.retryIn);
    this.retryIn = Math.min(this.retryIn * 2, LAST_RETRY_MS);
  }

  /** Unless the person took it back meanwhile. */
  private async note(delivery: store.Delivery): Promise<void> {
    if (await store.readDelivery(delivery.consumer, delivery.module, delivery.id)) await store.writeDelivery(delivery);
  }

  /** It is not sent again. Of those there are, the oldest make room. */
  private async refuse(delivery: store.Delivery, why: string): Promise<void> {
    await this.note({ ...delivery, refused: why });
    const refused = (await store.deliveriesOf(delivery.consumer)).filter((one) => one.refused !== undefined);
    for (const old of refused.slice(0, -MOST_REFUSED)) await store.dropDelivery(old);
  }

  private async deliver(delivery: store.Delivery, use: ConnectionUse): Promise<void> {
    const { grant, app, offer } = await this.granted({ ...use, read: [] });
    // It has the other app's own numbers in it, and may say what is none of this one's business.
    if (delivery.provider !== grant.provider) return this.refuse(delivery, 'It was for another app than the one that is used now.');
    const answer = await this.host.requestApp(app, {
      method: 'POST', path: offer.receive!.path,
      headers: { 'content-type': 'application/json', 'x-softn-delivery': `${delivery.sender.slice(-12)}:${delivery.id}`, 'x-softn-from': encodeURIComponent(this.app.name) },
      body: JSON.stringify(approvedDelivery(delivery.data, use.send, offer.receive)),
    });
    // It has answered, and the browser has its databases (./provider): only now is this forgotten here.
    if (answer.status >= 200 && answer.status < 300) return store.dropDelivery(delivery);
    if (answer.status >= 500 || answer.status === 408 || answer.status === 429) throw new Error(`${app.name} answered with ${answer.status}.`);
    let why = `${app.name} did not take it.`;
    try { const said = JSON.parse(answer.body).error; if (typeof said === 'string') why = said.slice(0, 300); } catch { /* It gave no reason. */ }
    await this.refuse(delivery, why);
  }
}
