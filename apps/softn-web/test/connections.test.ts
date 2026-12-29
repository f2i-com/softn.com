/**
 * One app using another's module: who is asked, what is handed over, and what happens to what is
 * sent while the other app cannot be reached. The other app is a list here; the real ones, on the
 * real engines and the browser's storage, are in e2e/tests/connections.spec.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readConnections } from '@softn/runtime-shell/connections';
import type { AppRequest } from '../src/connections/answering';
import type { Delivery, Grant } from '../src/connections/store';
import type { CachedApp } from '../src/lib/appCache';

const kept = vi.hoisted(() => ({ grants: new Map<string, unknown>(), outbox: new Map<string, unknown>() }));
vi.mock('../src/connections/store', () => {
  const grants = kept.grants as Map<string, Grant>;
  const outbox = kept.outbox as Map<string, Delivery>;
  const at = (one: Pick<Delivery, 'consumer' | 'module' | 'id'>) => [one.consumer, one.module, one.id].join('|');
  return {
    readGrant: async (consumer: string, module: string) => grants.get(`${consumer}|${module}`),
    writeGrant: async (grant: Grant) => { grants.set(`${grant.consumer}|${grant.module}`, grant); },
    deliveriesOf: async (consumer: string, module?: string) => [...outbox.values()].filter((one) => one.consumer === consumer && (module === undefined || one.module === module)).sort((a, b) => a.at - b.at),
    readDelivery: async (consumer: string, module: string, id: string) => outbox.get(at({ consumer, module, id })),
    writeDelivery: async (one: Delivery) => { outbox.set(at(one), one); },
    dropDelivery: async (one: Delivery) => { outbox.delete(at(one)); },
  };
});
const { ConnectionBroker, MOST_REFUSED, MOST_WAITING } = await import('../src/connections/broker');

const manifest = { connections: { uses: [{ module: 'customers', version: '1.0', read: ['id', 'name'], send: ['what'], why: 'To write to them.' }] } };
const offers = (version = '1.0', fields: Record<string, string> = { id: 'INTEGER', name: 'TEXT', note: 'TEXT' }) => ({ connections: { offers: [{ module: 'customers', version, read: { path: '/api/customers', fields }, receive: { path: '/api/told', fields: { what: 'TEXT' } } }] } });

let apps: { origin: string; name: string; manifest: unknown }[];
let seen: AppRequest[];
/** What the customers app was told, by delivery id: it knows an id it has had. */
let told: Map<string, string>;
let answers: 'as it should' | 'unreachable' | 'busy' | 'refuses' | 'takes it and is cut off';
const ask = vi.fn(async (): Promise<CachedApp | null> => apps[0] as unknown as CachedApp);
const brokers: InstanceType<typeof ConnectionBroker>[] = [];

function broker(origin = 'invoicing', earlier: string[] = [], sender = earlier.at(-1), says: unknown = manifest) {
  const offerOf = (app: CachedApp) => readConnections((app as unknown as { manifest: unknown }).manifest).offers[0];
  const one = new ConnectionBroker({ origin, name: 'Invoicing', manifest: says, earlier, sender }, {
    providersOf: async () => apps.map((app) => ({ app: app as unknown as CachedApp, offer: offerOf(app as unknown as CachedApp) })),
    getCachedAppByOrigin: async (from) => (apps.find((app) => app.origin === from) ?? null) as unknown as CachedApp,
    offerOf, ask,
    requestApp: async (_app, request) => {
      seen.push(request);
      if (answers === 'unreachable') throw new Error('It is not there.');
      if (answers === 'busy') return { status: 503, body: '' };
      if (request.method === 'GET') return { status: 200, body: JSON.stringify({ customers: [{ id: 1, name: 'Ada', note: 'owes money' }], next: null }) };
      if (answers === 'refuses') return { status: 422, body: JSON.stringify({ error: 'There is no such customer.' }) };
      const id = request.headers['x-softn-delivery'];
      if (!told.has(id)) told.set(id, JSON.parse(request.body!).what);
      if (answers === 'takes it and is cut off') throw new Error('It was closed.');
      return { status: 200, body: '{}' };
    },
  });
  brokers.push(one);
  return one;
}
const send = (one: InstanceType<typeof ConnectionBroker>, id: string, what = id) => one.call('connectionSend', { module: 'customers', id, data: { what } });

beforeEach(() => {
  kept.grants.clear();
  kept.outbox.clear();
  apps = [{ origin: 'customers-1', name: 'Customers', manifest: offers() }];
  seen = [];
  told = new Map();
  answers = 'as it should';
  ask.mockClear();
});
afterEach(() => { for (const one of brokers.splice(0)) one.dispose(); vi.useRealTimers(); });

describe('being allowed', () => {
  it('nothing is read or sent before the person allowed it, and a no is kept', async () => {
    const one = broker();
    expect(await one.call('connectionRead', { module: 'customers' })).toMatchObject({ code: 'not-allowed' });
    expect(await send(one, 'a')).toMatchObject({ code: 'not-allowed' });
    ask.mockResolvedValueOnce(null);
    expect(await one.call('connectionAsk', { module: 'customers' })).toMatchObject({ state: 'not-allowed' });
    // An app cannot go on asking until the person gives in.
    await one.call('connectionAsk', { module: 'customers' });
    expect(ask).toHaveBeenCalledTimes(1);
    expect(seen).toEqual([]);
    expect(kept.outbox.size).toBe(0);
  });

  it('it gets the approved fields only, at the path the other app offers', async () => {
    const one = broker();
    expect(await one.call('connectionAsk', { module: 'customers' })).toEqual({ state: 'allowed', app: 'Customers', waiting: 0, refused: [] });
    expect(await one.call('connectionRead', { module: 'customers', after: 7, path: '/api/secrets', fields: ['note'] })).toEqual({ rows: [{ id: 1, name: 'Ada' }], next: null });
    expect(seen.map(({ method, path }) => `${method} ${path}`)).toEqual(['GET /api/customers?after=7']);
    expect(await one.call('connectionRead', { module: 'customers', after: '7&all=1' })).toMatchObject({ code: 'wrong' });
    expect(await one.call('connectionRead', { module: 'payroll' })).toMatchObject({ code: 'wrong' });
  });

  it('it stops at once when the person takes it back', async () => {
    const one = broker();
    await one.call('connectionAsk', { module: 'customers' });
    kept.grants.clear();
    expect(await one.call('connectionRead', { module: 'customers' })).toMatchObject({ code: 'not-allowed' });
    expect(await send(one, 'a')).toMatchObject({ code: 'not-allowed' });
    expect(seen).toEqual([]);
  });

  it('a permission for fewer fields than it now asks for is not one', async () => {
    kept.grants.set('invoicing|customers', { consumer: 'invoicing', module: 'customers', provider: 'customers-1', providerName: 'Customers', read: ['id'], send: ['what'] });
    expect(await broker().call('connectionRead', { module: 'customers' })).toMatchObject({ code: 'not-allowed' });
  });

  it('which apps there are, and what is wrong with them, is for the person to read and not for the app', async () => {
    apps = [{ origin: 'customers-2', name: 'Customers', manifest: offers('2.0') }];
    ask.mockResolvedValueOnce(null);
    const said = await broker().call('connectionAsk', { module: 'customers' });
    expect(said).toMatchObject({ state: 'not-allowed' });
    expect(JSON.stringify(said)).not.toMatch(/Customers|2\.0/);
    expect((ask.mock.calls as unknown[][])[0][0]).toMatchObject({ apps: [{ problem: 'It has version 2.0 of “customers”, and 1.0 is needed.' }] });
    apps = [];
    expect(await broker().call('connectionAsk', { module: 'customers' })).toMatchObject({ code: 'not-there' });
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it('an app that will not do is not allowed either', async () => {
    apps = [{ origin: 'customers-2', name: 'Customers', manifest: offers('2.0') }];
    expect(await broker().call('connectionAsk', { module: 'customers' })).toMatchObject({ error: 'That app was not offered.' });
    expect(kept.grants.size).toBe(0);
  });

  it('a no is not worn down: the press on it asks nothing, a later one does, and three are enough', async () => {
    vi.useFakeTimers();
    let pressed = false;
    vi.stubGlobal('navigator', { get userActivation() { return { isActive: pressed }; } });
    const one = broker();
    const asking = () => one.call('connectionAsk', { module: 'customers' });
    ask.mockResolvedValue(null);
    await asking();
    // "Not now" is a press too.
    pressed = true;
    for (let i = 0; i < 5; i++) await asking();
    expect(ask).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(6_000);
    pressed = false;
    await asking();
    expect(ask).toHaveBeenCalledTimes(1);
    pressed = true;
    await asking();
    expect(ask).toHaveBeenCalledTimes(2);
    for (let i = 0; i < 4; i++) { vi.advanceTimersByTime(60_000); await asking(); }
    expect(ask).toHaveBeenCalledTimes(3);
    ask.mockReset().mockImplementation(async () => apps[0] as unknown as CachedApp);
    vi.unstubAllGlobals();
  });

  it('it is not told what went wrong in the other app', async () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const one = broker();
    await one.call('connectionAsk', { module: 'customers' });
    answers = 'busy';
    expect(await one.call('connectionRead', { module: 'customers' })).toEqual({ error: 'Customers cannot answer now.', code: 'unreachable' });
    answers = 'unreachable';
    expect(await one.call('connectionRead', { module: 'customers' })).toEqual({ error: 'Customers cannot answer now.', code: 'unreachable' });
    // Who writes the two finds it in the console.
    expect(warned.mock.calls.map((said) => said.map(String).join(' ')).join('\n')).toMatch(/answered with 503[\s\S]*It is not there/);
    warned.mockRestore();
  });
});

describe('what is sent', () => {
  it('waits while the other app cannot be reached, and arrives in order when it can', async () => {
    vi.useFakeTimers();
    const one = broker();
    await one.call('connectionAsk', { module: 'customers' });
    answers = 'unreachable';
    expect(await send(one, 'a')).toEqual({ delivery: 'waiting' });
    vi.advanceTimersByTime(1);
    answers = 'busy';
    expect(await send(one, 'b')).toEqual({ delivery: 'waiting' });
    // The second is not tried before the first has gone.
    expect(seen.map(({ headers }) => headers['x-softn-delivery'])).toEqual(['invoicing:a', 'invoicing:a']);
    expect(await one.call('connectionStatus', { module: 'customers' })).toMatchObject({ state: 'allowed', waiting: 2 });
    answers = 'as it should';
    await vi.advanceTimersByTimeAsync(11_000);
    expect([...told]).toEqual([['invoicing:a', 'a'], ['invoicing:b', 'b']]);
    expect(kept.outbox.size).toBe(0);
  });

  it('is sent after the app was closed and opened again', async () => {
    const one = broker();
    await one.call('connectionAsk', { module: 'customers' });
    answers = 'unreachable';
    await send(one, 'a');
    one.dispose();
    answers = 'as it should';
    await broker().sendWaiting();
    expect([...told.keys()]).toEqual(['invoicing:a']);
    expect(kept.outbox.size).toBe(0);
  });

  it('is sent after an update of the app, once the person allowed that one too, and is the same delivery', async () => {
    const one = broker();
    await one.call('connectionAsk', { module: 'customers' });
    answers = 'unreachable';
    await send(one, 'a');
    one.dispose();
    answers = 'as it should';
    const next = broker('invoicing-2', ['invoicing']);
    await next.sendWaiting();
    expect(told.size).toBe(0);
    await next.call('connectionAsk', { module: 'customers' });
    await next.sendWaiting();
    // The new version, not knowing, sends it under its id as well.
    await send(next, 'a');
    expect([...told.keys()]).toEqual(['invoicing:a']);
    expect(kept.outbox.size).toBe(0);
  });

  it('is told apart from what another app sends under the same id', async () => {
    for (const origin of ['invoicing', 'appointments']) {
      const one = broker(origin);
      await one.call('connectionAsk', { module: 'customers' });
      expect(await send(one, '1', origin)).toEqual({ delivery: 'delivered' });
    }
    expect([...told]).toEqual([['invoicing:1', 'invoicing'], ['appointments:1', 'appointments']]);
  });

  it('goes to no other app than the one it was for', async () => {
    const one = broker();
    await one.call('connectionAsk', { module: 'customers' });
    apps[0].manifest = offers('2.0');
    await send(one, 'for-the-first');
    apps.push({ origin: 'customers-b', name: 'Customers', manifest: offers() });
    ask.mockImplementationOnce(async () => apps[1] as unknown as CachedApp);
    await one.call('connectionAsk', { module: 'customers' });
    expect(await send(one, 'for-the-second')).toEqual({ delivery: 'delivered' });
    expect([...told.keys()]).toEqual(['invoicing:for-the-second']);
    expect(await one.call('connectionStatus', { module: 'customers' })).toMatchObject({ waiting: 0, refused: [{ id: 'for-the-first', why: 'It was for another app than the one that is used now.' }] });
  });

  it('goes on after many were refused, of which the latest are kept', async () => {
    const one = broker();
    await one.call('connectionAsk', { module: 'customers' });
    const at = Date.now() - 1_000_000;
    for (let i = 0; i < MOST_WAITING + 20; i++) kept.outbox.set(`invoicing|customers|old-${i}`, { consumer: 'invoicing', sender: 'invoicing', provider: 'customers-1', module: 'customers', id: `old-${i}`, data: {}, at: at + i, tries: 1, refused: 'no' });
    answers = 'refuses';
    expect(await send(one, 'a')).toMatchObject({ delivery: 'refused' });
    expect(kept.outbox.size).toBe(MOST_REFUSED);
    expect(kept.outbox.has('invoicing|customers|a')).toBe(true);
    answers = 'unreachable';
    for (let i = 0; i < MOST_WAITING; i++) kept.outbox.set(`invoicing|customers|new-${i}`, { consumer: 'invoicing', sender: 'invoicing', provider: 'customers-1', module: 'customers', id: `new-${i}`, data: {}, at: at + i, tries: 1 });
    expect(await send(one, 'one-too-many')).toMatchObject({ error: `${MOST_WAITING} deliveries wait already.` });
  });

  it('arrives again when the answer was lost, with the same id, and is one thing', async () => {
    const one = broker();
    await one.call('connectionAsk', { module: 'customers' });
    answers = 'takes it and is cut off';
    expect(await send(one, 'a', 'first')).toEqual({ delivery: 'waiting' });
    answers = 'as it should';
    // The app sends it again too, not knowing.
    expect(await send(one, 'a', 'first')).toEqual({ delivery: 'delivered' });
    expect(seen.map(({ headers }) => headers['x-softn-delivery'])).toEqual(['invoicing:a', 'invoicing:a']);
    expect([...told]).toEqual([['invoicing:a', 'first']]);
  });

  it('is not sent again when the other app refuses it, and holds up nothing', async () => {
    const one = broker();
    await one.call('connectionAsk', { module: 'customers' });
    answers = 'refuses';
    expect(await send(one, 'a')).toEqual({ delivery: 'refused', why: 'There is no such customer.' });
    answers = 'as it should';
    expect(await send(one, 'b')).toEqual({ delivery: 'delivered' });
    expect(await one.call('connectionStatus', { module: 'customers' })).toMatchObject({ waiting: 0, refused: [{ id: 'a', why: 'There is no such customer.' }] });
  });

  it('waits for a version that fits after the other app was updated to one that does not', async () => {
    const one = broker();
    await one.call('connectionAsk', { module: 'customers' });
    apps[0].manifest = offers('2.0');
    expect(await send(one, 'a')).toEqual({ delivery: 'waiting' });
    expect(await one.call('connectionStatus', { module: 'customers' })).toMatchObject({ state: 'incompatible', waiting: 1 });
    expect(await one.call('connectionRead', { module: 'customers' })).toMatchObject({ code: 'incompatible' });
    expect(seen).toEqual([]);
    apps[0].manifest = offers('1.4');
    await one.sendWaiting();
    expect([...told.keys()]).toEqual(['invoicing:a']);
  });

  it('is of a size that can wait here', async () => {
    const fields = Array.from({ length: 11 }, (_, i) => `part_${i}`);
    apps[0].manifest = { connections: { offers: [{ module: 'customers', version: '1.0', receive: { path: '/api/told', fields: Object.fromEntries(fields.map((field) => [field, 'TEXT'])) } }] } };
    const one = broker('invoicing', [], undefined, { connections: { uses: [{ module: 'customers', version: '1.0', send: fields }] } });
    await one.call('connectionAsk', { module: 'customers' });
    const sent = (each: number) => one.call('connectionSend', { module: 'customers', id: `of-${each}`, data: Object.fromEntries(fields.map((field) => [field, 'x'.repeat(each)])) });
    expect(await sent(9_900)).toEqual({ error: 'A delivery has at most 100000 characters.', code: 'wrong' });
    expect(await sent(9_000)).toEqual({ delivery: 'delivered' });
  });

  it('needs an id of its own and the fields that were allowed', async () => {
    const one = broker();
    await one.call('connectionAsk', { module: 'customers' });
    expect(await one.call('connectionSend', { module: 'customers', data: { what: 'x' } })).toMatchObject({ code: 'wrong' });
    expect(await one.call('connectionSend', { module: 'customers', id: 'a', data: { what: 'x', id: 1 } })).toMatchObject({ code: 'wrong' });
    expect(await one.call('connectionSend', { module: 'customers', id: 'a', data: { what: 7 } })).toMatchObject({ code: 'wrong' });
    expect(await one.call('connectionSend', { module: 'customers', id: 'a', data: { what: 'x'.repeat(10_001) } })).toMatchObject({ code: 'wrong' });
    expect(seen).toEqual([]);
    expect(kept.outbox.size).toBe(0);
  });
});
