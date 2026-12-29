import { describe, expect, it } from 'vitest';
import { approvedDelivery, approvedRows, readConnections, whyNotCompatible } from '../src/connections';

const offers = [{
  module: 'customers', version: '1.2',
  read: { path: '/api/customers', fields: { id: 'INTEGER', name: 'TEXT', vip: 'BOOLEAN' } },
  receive: { path: '/api/activity', fields: { customer_id: 'INTEGER', what: 'TEXT' } },
}];
const uses = [{ module: 'customers', version: '1.0', read: ['id', 'name'], send: ['what'] }];
const [offer] = readConnections({ connections: { offers } }).offers;

describe('what a manifest says', () => {
  it('is read, and nothing is said without it', () => {
    expect(readConnections({ connections: { offers, uses } })).toEqual({ offers, uses });
    expect(readConnections({})).toEqual({ offers: [], uses: [] });
  });
  it.each([
    [{ offers: [{ ...offers[0], module: '../x' }] }, 'needs a "module"'],
    [{ offers: [{ ...offers[0], version: '1' }] }, 'needs a "version"'],
    [{ offers: [{ ...offers[0], read: { path: 'https://elsewhere.test/', fields: { id: 'INTEGER' } } }] }, 'needs a "path"'],
    [{ offers: [{ ...offers[0], read: { path: '/api/../private', fields: { id: 'INTEGER' } } }] }, 'needs a "path"'],
    [{ offers: [{ ...offers[0], read: { path: '/api/x?all=1', fields: { id: 'INTEGER' } } }] }, 'needs a "path"'],
    [{ offers: [{ ...offers[0], read: { path: '/api/x', fields: { name: 'TEXT' } } }] }, 'needs an "id"'],
    [{ offers: [{ ...offers[0], read: { path: '/api/x', fields: { id: 'BLOB' } } }] }, 'needs "fields"'],
    [{ offers: [{ ...offers[0], receive: { path: '/told', fields: { what: 'TEXT' } } }] }, 'has the path /told, which is none of its backend\'s ("routes": /api/, /ws)'],
    [{ offers: [...offers, ...offers] }, 'named twice'],
    [{ uses: [{ module: 'customers', version: '1.0' }] }, 'names no field'],
    [{ uses: 'customers' }, 'must be a list'],
  ])('refuses %j', (connections, why) => {
    expect(() => readConnections({ connections })).toThrow(why);
  });
  it('offers any path its backend answers', () => {
    const at = (path: string, backend: object) => () => readConnections({ backend, connections: { offers: [{ module: 'x', version: '1.0', receive: { path, fields: { what: 'TEXT' } } }] } });
    expect(at('/told', { runtime: 'php' })).not.toThrow();
    expect(at('/told', { runtime: 'php', mode: 'api' })).toThrow('none of its backend');
    expect(at('/told', { routes: ['/told'] })).not.toThrow();
    expect(at('/tolder', { routes: ['/told'] })).toThrow('none of its backend');
    expect(at('/hooks/told', { routes: ['hooks/'] })).not.toThrow();
  });
  it('says why in words of its own on one line', () => {
    const why = (text: string) => readConnections({ connections: { uses: [{ ...uses[0], why: text }] } }).uses[0].why;
    expect(why('To\u202e write\n\n\nto\tthem.\u200b ')).toBe('To write to them.');
    expect(why('Für Ä́nderungen — “schön”')).toBe('Für Ä́nderungen — “schön”');
    expect(why('x'.repeat(300))).toHaveLength(200);
  });
});

it('a module serves an app made for the same major version and no later minor one', () => {
  const use = (version: string, read = ['id'], send: string[] = []) => whyNotCompatible({ module: 'customers', version, read, send }, offer);
  expect(use('1.0')).toBeNull();
  expect(use('1.2')).toBeNull();
  expect(use('1.3')).toContain('version 1.2');
  expect(use('2.0')).toContain('2.0 is needed');
  expect(use('0.9')).toContain('0.9 is needed');
  expect(use('1.0', ['id', 'email'], ['what', 'price'])).toBe('Its “customers” has no email, price.');
  // Not a field of the object by nature either.
  expect(use('1.0', ['constructor'])).toContain('has no constructor');
});

it('an answer is cut down to the approved fields, and each is what it is said to be', () => {
  const row = { id: 1, name: 'Ada', vip: true, note: 'owes money' };
  expect(approvedRows({ customers: [row], next: 1 }, offer, ['id', 'name'])).toEqual({ rows: [{ id: 1, name: 'Ada' }], next: 1 });
  expect(approvedRows([row], offer, ['vip'])).toEqual({ rows: [{ vip: true }], next: null });
  for (const wrong of [{ id: 1, name: { note: 'owes money' } }, { id: 1 }, { id: '1', name: 'Ada' }, 'Ada', null]) {
    expect(() => approvedRows([wrong], offer, ['id', 'name'])).toThrow('not what it says it is');
  }
  expect(() => approvedRows({ error: 'no' }, offer, ['id'])).toThrow('did not answer with a list');
  expect(() => approvedRows(Array.from({ length: 501 }, () => row), offer, ['id'])).toThrow('more than 500');
});

it('what is sent has approved fields of the right type and no others', () => {
  expect(approvedDelivery({ what: 'paid' }, ['what'], offer.receive)).toEqual({ what: 'paid' });
  expect(() => approvedDelivery({ what: 'paid', customer_id: 1 }, ['what'], offer.receive)).toThrow('customer_id is not among');
  expect(() => approvedDelivery({ what: 7 }, ['what'], offer.receive)).toThrow('what must be TEXT');
  expect(() => approvedDelivery({ what: { a: 1 } }, ['what'])).toThrow('must be a text, a number or a boolean');
  expect(() => approvedDelivery([], ['what'])).toThrow('Send an object');
});
