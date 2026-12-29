/**
 * What one app may read from another, or send it (`connections` in manifest.json).
 *
 * An app offers a module: a name, a version, and the fields that can be read from it or sent to it
 * through its own backend. Another app says which module it uses, from which version, and which of
 * those fields. Neither sees the other's files or databases. The host asks the person, and hands
 * over the fields they agreed to and nothing else (docs/engineering/APP_CONNECTIONS.md).
 *
 * A version is "major.minor". A new minor one only adds to the module, so an app made for 1.2 works
 * with 1.2 and every later 1.x, and with no 2.x.
 */

import { backendRoutes, isBackendPath } from './backendRoutes';

export type ConnectionValue = string | number | boolean | null;
export type ConnectionType = 'TEXT' | 'INTEGER' | 'REAL' | 'BOOLEAN';

export interface ConnectionSide {
  /** A path of the offering app's backend: asked with GET for rows, sent to with POST. */
  path: string;
  fields: Record<string, ConnectionType>;
}
export interface ConnectionOffer { module: string; version: string; read?: ConnectionSide; receive?: ConnectionSide }
export interface ConnectionUse { module: string; version: string; read: string[]; send: string[]; why?: string }
export interface Connections { offers: ConnectionOffer[]; uses: ConnectionUse[] }

const TYPES = new Set(['TEXT', 'INTEGER', 'REAL', 'BOOLEAN']);
const MODULE = /^[a-z][a-z0-9-]{0,39}$/;
const VERSION = /^(\d{1,4})\.(\d{1,4})$/;
const FIELD = /^[a-z][a-z0-9_]{0,39}$/;
const PATH = /^\/(?:[\w-]+\/)*[\w-]+$/;
export const LONGEST_TEXT = 10_000;
/** The most rows of one answer. The next are asked for with `after`. */
export const MOST_ROWS = 500;

/** Words of an app that a host shows beside its own: on one line, and with nothing in them that turns or hides the text around them. */
// eslint-disable-next-line no-control-regex
const plain = (text: string): string => text.replace(/[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]+/g, ' ').replace(/\s+/g, ' ').trim();

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const listOf = (value: unknown, what: string, most: number): unknown[] => {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > most) throw new Error(`"${what}" must be a list of at most ${most}.`);
  return value;
};

function named(entry: unknown, where: string): Record<string, unknown> & { module: string; version: string } {
  if (!isRecord(entry)) throw new Error(`Each of "${where}" must be an object.`);
  if (typeof entry.module !== 'string' || !MODULE.test(entry.module)) throw new Error(`Each of "${where}" needs a "module": small letters, digits and "-".`);
  if (typeof entry.version !== 'string' || !VERSION.test(entry.version)) throw new Error(`"${entry.module}" in "${where}" needs a "version" such as "1.0".`);
  return entry as Record<string, unknown> & { module: string; version: string };
}

function side(value: unknown, module: string, which: string, routes: readonly string[]): ConnectionSide | undefined {
  if (value === undefined) return undefined;
  const what = `"${which}" of "${module}"`;
  if (!isRecord(value) || typeof value.path !== 'string' || !PATH.test(value.path)) throw new Error(`${what} needs a "path" of the app's backend, such as "/api/${module}".`);
  // Its page may be open or not when it is asked: this one would be answered in one case only.
  if (!isBackendPath(routes, value.path)) throw new Error(`${what} has the path ${value.path}, which is none of its backend's ("routes": ${routes.join(', ')}).`);
  const fields = isRecord(value.fields) ? Object.entries(value.fields) : [];
  if (!fields.length || fields.length > 60 || fields.some(([name, type]) => !FIELD.test(name) || !TYPES.has(String(type)))) {
    throw new Error(`${what} needs "fields": each a name with TEXT, INTEGER, REAL or BOOLEAN.`);
  }
  return { path: value.path, fields: Object.fromEntries(fields) as Record<string, ConnectionType> };
}

const names = (value: unknown, module: string, which: string): string[] => {
  const list = listOf(value, `${which} of ${module}`, 60);
  if (list.some((name) => typeof name !== 'string' || !FIELD.test(name))) throw new Error(`"${which}" of "${module}" must name its fields.`);
  return [...new Set(list as string[])];
};

/** What a manifest says of connections. Throws, in words for who writes the app, when it says it wrongly. */
export function readConnections(manifest: unknown): Connections {
  const said = isRecord(manifest) ? manifest.connections : undefined;
  if (said === undefined) return { offers: [], uses: [] };
  if (!isRecord(said)) throw new Error('"connections" must be an object with "offers" or "uses".');
  const routes = backendRoutes(isRecord(manifest) && isRecord(manifest.backend) ? manifest.backend : {});
  const offers = listOf(said.offers, 'offers', 20).map((entry): ConnectionOffer => {
    const { module, version, read, receive } = named(entry, 'offers');
    const offer = { module, version, read: side(read, module, 'read', routes), receive: side(receive, module, 'receive', routes) };
    if (!offer.read && !offer.receive) throw new Error(`"${module}" offers nothing: give it "read" or "receive".`);
    if (offer.read && offer.read.fields.id !== 'INTEGER') throw new Error(`"read" of "${module}" needs an "id" that is an INTEGER: the rows are handed over in its order.`);
    return offer;
  });
  const uses = listOf(said.uses, 'uses', 20).map((entry): ConnectionUse => {
    const { module, version, read, send, why } = named(entry, 'uses');
    const use = { module, version, read: names(read, module, 'read'), send: names(send, module, 'send'), ...(typeof why === 'string' ? { why: plain(why).slice(0, 200) } : {}) };
    if (!use.read.length && !use.send.length) throw new Error(`"${module}" in "uses" names no field to read or send.`);
    return use;
  });
  for (const list of [offers, uses]) {
    if (new Set(list.map(({ module }) => module)).size !== list.length) throw new Error('A module is named twice in "connections".');
  }
  return { offers, uses };
}

/** Why an offer does not serve what an app was made for, or null when it does. */
export function whyNotCompatible(use: Pick<ConnectionUse, 'module' | 'version' | 'read' | 'send'>, offer: ConnectionOffer): string | null {
  const [asked, there] = [use.version, offer.version].map((version) => VERSION.exec(version)!.slice(1).map(Number));
  if (asked[0] !== there[0] || there[1] < asked[1]) return `It has version ${offer.version} of “${use.module}”, and ${use.version} is needed.`;
  const missing = [
    ...use.read.filter((field) => !offer.read || !Object.hasOwn(offer.read.fields, field)),
    ...use.send.filter((field) => !offer.receive || !Object.hasOwn(offer.receive.fields, field)),
  ];
  return missing.length ? `Its “${use.module}” has no ${missing.join(', ')}.` : null;
}

function fits(value: unknown, type: ConnectionType): value is ConnectionValue {
  if (value === null) return true;
  if (type === 'TEXT') return typeof value === 'string' && value.length <= LONGEST_TEXT;
  if (type === 'BOOLEAN') return typeof value === 'boolean';
  return typeof value === 'number' && (type === 'REAL' ? Number.isFinite(value) : Number.isSafeInteger(value));
}

export type ConnectionRow = Record<string, ConnectionValue>;

/**
 * The approved fields of an answer, and nothing else that was in it. The answer is a list of rows, or
 * an object with that list in it and, in `next`, the id to go on after.
 */
export function approvedRows(answer: unknown, offer: ConnectionOffer, fields: readonly string[]): { rows: ConnectionRow[]; next: number | null } {
  const list = Array.isArray(answer) ? answer : isRecord(answer) ? Object.values(answer).find(Array.isArray) : undefined;
  if (!list) throw new Error(`“${offer.module}” did not answer with a list.`);
  if (list.length > MOST_ROWS) throw new Error(`“${offer.module}” answered with more than ${MOST_ROWS} rows at once.`);
  const rows = list.map((row: unknown) => Object.fromEntries(fields.map((field) => {
    const value = isRecord(row) && Object.hasOwn(row, field) ? row[field] : undefined;
    if (!fits(value, offer.read!.fields[field])) throw new Error(`“${offer.module}” answered with a ${field} that is not what it says it is.`);
    return [field, value];
  })));
  const next = isRecord(answer) ? answer.next : undefined;
  return { rows, next: Number.isSafeInteger(next) ? next as number : null };
}

/** What is sent, checked: only approved fields, each of its type where the app that receives it is there to say. */
export function approvedDelivery(data: unknown, fields: readonly string[], receive?: ConnectionSide): ConnectionRow {
  if (!isRecord(data) || !Object.keys(data).length) throw new Error('Send an object with the fields.');
  for (const [field, value] of Object.entries(data)) {
    if (!fields.includes(field)) throw new Error(`${field} is not among the fields that were allowed.`);
    if (receive ? !fits(value, receive.fields[field]) : !(['TEXT', 'REAL', 'BOOLEAN'] as const).some((type) => fits(value, type))) throw new Error(`${field} must be ${receive?.fields[field] ?? 'a text, a number or a boolean'}.`);
  }
  return data as ConnectionRow;
}
