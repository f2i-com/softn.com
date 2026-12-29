/**
 * Which app the person lets read from which, and what is still to be sent. Kept apart from the apps'
 * own data: no app reads or writes it.
 */
import { openDB, type IDBPDatabase } from 'idb';
import type { ConnectionRow } from '@softn/runtime-shell/connections';

export interface Grant {
  /** `<app that uses it>|<module>`: an app has one app for each module it uses. */
  key: string;
  consumer: string;
  consumerName: string;
  /** The app that uses it, whichever its version (`senderOf`). */
  sender: string;
  module: string;
  provider: string;
  providerName: string;
  read: string[];
  send: string[];
  at: number;
}
export interface Delivery {
  /** `<app that sends it>|<module>|<id>` */
  key: string;
  consumer: string;
  module: string;
  /** Given by the app that sends it. The same id is the same delivery, however often it is sent. */
  id: string;
  sender: string;
  /** Who it was written for: no other app gets it. */
  provider: string;
  data: ConnectionRow;
  at: number;
  tries: number;
  /** The other app will not take it: why. It is not sent again. */
  refused?: string;
}
interface ConnectionsDB {
  grants: { key: string; value: Grant };
  outbox: { key: string; value: Delivery };
  /** Which app a version belongs to: the first of those whose data the person took from one to the next. */
  senders: { key: string; value: { origin: string; sender: string } };
}

let opening: Promise<IDBPDatabase<ConnectionsDB>> | null = null;
function open(): Promise<IDBPDatabase<ConnectionsDB>> {
  return (opening ??= openDB<ConnectionsDB>('softn-connections', 1, {
    upgrade(db) {
      db.createObjectStore('grants', { keyPath: 'key' });
      db.createObjectStore('outbox', { keyPath: 'key' });
      db.createObjectStore('senders', { keyPath: 'origin' });
    },
    blocking: (_now, _next, event) => { (event.target as IDBDatabase).close(); opening = null; },
    terminated: () => { opening = null; },
  }).catch((error) => { opening = null; throw error; }));
}

export const grantKey = (consumer: string, module: string): string => `${consumer}|${module}`;
export const readGrant = async (consumer: string, module: string): Promise<Grant | undefined> => (await open()).get('grants', grantKey(consumer, module));
export const writeGrant = async (grant: Omit<Grant, 'key'>): Promise<void> => { await (await open()).put('grants', { ...grant, key: grantKey(grant.consumer, grant.module) }); };
export const grantsOf = async (app: string): Promise<Grant[]> => (await (await open()).getAll('grants')).filter(({ consumer, provider }) => consumer === app || provider === app);

type Which = Pick<Delivery, 'consumer' | 'module' | 'id'>;
const deliveryKey = ({ consumer, module, id }: Which): string => `${consumer}|${module}|${id}`;
/** The oldest first. */
export const deliveriesOf = async (consumer: string, module?: string): Promise<Delivery[]> =>
  (await (await open()).getAll('outbox')).filter((one) => one.consumer === consumer && (module === undefined || one.module === module)).sort((a, b) => a.at - b.at);
/** What has not arrived, of every version of an app that sends. */
export const waitingOf = async ({ sender, module }: Pick<Grant, 'sender' | 'module'>): Promise<number> =>
  (await (await open()).getAll('outbox')).filter((one) => one.sender === sender && one.module === module && one.refused === undefined).length;
export const readDelivery = async (consumer: string, module: string, id: string): Promise<Delivery | undefined> => (await open()).get('outbox', deliveryKey({ consumer, module, id }));
export const writeDelivery = async (delivery: Omit<Delivery, 'key'>): Promise<void> => { await (await open()).put('outbox', { ...delivery, key: deliveryKey(delivery) }); };
export const dropDelivery = async (delivery: Which): Promise<void> => { await (await open()).delete('outbox', deliveryKey(delivery)); };

/** The person takes it back, for every version of the app that uses it. What was still to be sent goes with it. */
export const revoke = ({ sender, module }: Pick<Grant, 'sender' | 'module'>): Promise<void> => drop((one) => one.sender === sender && one.module === module);

async function drop(which: (one: Grant | Delivery) => boolean): Promise<void> {
  const tx = (await open()).transaction(['grants', 'outbox'], 'readwrite');
  for (const grant of await tx.objectStore('grants').getAll()) if (which(grant)) void tx.objectStore('grants').delete(grant.key);
  for (const one of await tx.objectStore('outbox').getAll()) if (which(one)) void tx.objectStore('outbox').delete(one.key);
  await tx.done;
}

/** What an app is known by over its versions. Written down, since the first of them may be removed. */
export async function senderOf(origin: string, earlier: readonly string[]): Promise<string> {
  const tx = (await open()).transaction('senders', 'readwrite');
  let known: string | undefined;
  for (const one of [origin, ...earlier]) known ??= (await tx.store.get(one))?.sender;
  const sender = known ?? earlier.at(-1) ?? origin;
  void tx.store.put({ origin, sender });
  await tx.done;
  return sender;
}

/** The person goes on with their data in another version of an app: that one is asked from now on. */
export async function followVersion(from: string, to: string): Promise<void> {
  const tx = (await open()).transaction(['grants', 'outbox'], 'readwrite');
  for (const grant of await tx.objectStore('grants').getAll()) if (grant.provider === from) void tx.objectStore('grants').put({ ...grant, provider: to });
  for (const one of await tx.objectStore('outbox').getAll()) if (one.provider === from) void tx.objectStore('outbox').put({ ...one, provider: to });
  await tx.done;
}

/** An app is removed: what it was let read or send, and who was let read it. (Its other versions keep theirs.) */
export const forgetConnections = (app: string): Promise<void> => drop(({ consumer, provider }) => consumer === app || provider === app);
