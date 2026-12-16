import { test } from 'node:test'
import assert from 'node:assert/strict'
import { gameBackendFiles } from '@softn/game'
import { LocalBackendTransport } from '@softn/container/backend'
import { shiftBackend } from '../backend/build.mjs'
import { checksum } from '../backend/index.js'
import { validate } from '../backend/validate.js'
import { createSlot } from '../src/save.js'
import { create, queue, restore, step } from '../src/sim.js'
import { START } from '../src/scenario.js'

const files = gameBackendFiles(shiftBackend())
const path = '/api/shift'

// Use the same compiled handler, ZIPP interpreter and SQLite stack as Play.
// Only the browser persistence adapter and the guest's fetch bridge are faked.
function host(t) {
  const data = new Map()
  const storage = {
    get length() {
      return data.size
    },
    key: (n) => [...data.keys()][n],
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => data.set(k, v),
    removeItem: (k) => data.delete(k),
  }
  let api
  t.after(() => api?.dispose())
  t.mock.method(globalThis, 'fetch', async (path, { method = 'GET', body, headers } = {}) => {
    const result = await api.fetch({ path, method, body, headers })
    return new Response(result.body, { status: result.status, headers: result.headers })
  })
  return async function open(sql = '') {
    api?.dispose()
    api = new LocalBackendTransport({
      ...files.manifest,
      runtimeUrl: '/runtime/',
      isolation: 'inline',
      binaryFiles: {},
      storage,
      storagePrefix: 'deep-shift-test:',
      appId: 'deep-shift-test',
      persistStorage: true,
      textFiles: { ...files.files, 'backend/schema.sql': files.files['backend/schema.sql'] + sql },
    })
    await api.ready
    const slot = createSlot()
    await slot.read()
    return slot
  }
}

function shift() {
  const s = create()
  s.settings.mute = true
  queue(s, 'cut', { cells: START })
  queue(s, 'assign', { id: 'H01', mode: 'auto' }, 62)
  queue(s, 'buy', { id: 'H02' }, 430)
  queue(s, 'assign', { id: 'H02', mode: 'auto' }, 431)
  queue(s, 'cut', { cells: s.map.short }, 570)
  queue(s, 'build', { cell: 324 }, 800)
  return s
}

test('End-of-tick writes freeze immediately, serialize and preserve pending commands across close', async (t) => {
  const open = host(t)
  const slot = await open()
  assert.equal(slot.status, 'empty')
  const s = shift()
  const first = slot.write(s)
  for (let n = 0; n < 300; n++) step(s)
  const second = slot.write(s)
  step(s)
  assert.deepEqual(await Promise.all([first, second]), [true, true])
  assert.equal(slot.status, 'saved')
  assert.equal(slot.record.tick, 300)
  assert.equal(slot.record.commands.length, 4)
  const reopened = await open()
  assert.deepEqual(reopened.record, slot.record)
  const copy = restore(reopened.record)
  step(copy)
  assert.deepEqual(copy, s)
})

test('The maximum paused command queue fits the local transport and snapshot limit', async (t) => {
  const open = host(t)
  const slot = await open()
  const s = create()
  const cells = Array.from({ length: 768 }, (_, i) => i)
  for (let i = 0; i < 256; i++) assert.ok(queue(s, 'cut', { cells }).ok)
  assert.equal(s.commands.length, 256)
  assert.ok(await slot.write(s), slot.error)
  const restored = await open()
  assert.deepEqual(restored.record, s)
})

test('The ZIPP validator agrees on 100 generated maps and unsigned seed boundaries', async (t) => {
  const open = host(t)
  const slot = await open()
  for (const seed of [...Array.from({ length: 100 }, (_, i) => i + 1), 0x80000000, 0xffffffff]) {
    const s = create(seed)
    assert.equal(s.seed, seed)
    queue(s, 'cut', { cells: [...START, ...s.map.short] })
    queue(s, 'assign', { id: 'H01', mode: 'B' })
    for (let i = 0; i < 690; i++) step(s)
    assert.ok(await slot.write(s), 'Seed ' + seed + ': ' + slot.error)
  }
  assert.deepEqual((await open()).record, slot.record)
})

test('Close XDB at mid-unload, slowdown, 149/150 and victory. Compare each of the next 600 ticks', async (t) => {
  const open = host(t)
  let slot = await open()
  const s = shift()
  for (const target of [
    () => s.trucks[0].phase === 'unload' && s.trucks[0].timer === 10,
    () => s.resonance && s.slowTicks > 200 && s.crusherWork % 2 === 1,
    () => s.hold === 149,
    () => s.won,
  ]) {
    while (!target() && s.tick < 10000) step(s)
    assert.ok(target())
    assert.ok(await slot.write(s), slot.error)
    slot = await open()
    assert.deepEqual(slot.record, s)
    const reference = restore(s)
    const copy = restore(slot.record)
    for (let i = 0; i < 600; i++) {
      step(reference)
      step(copy)
      assert.deepEqual(copy, reference)
      assert.deepEqual(copy.events, reference.events)
    }
  }
})

test('Reject malformed, oversized, invalid, unrecognized or stale requests without mutation', async (t) => {
  const slot = await host(t)()
  const other = createSlot()
  assert.ok(await other.read())
  assert.ok(await slot.write(shift()))
  assert.equal(await other.write(create()), false)
  assert.equal(await other.retry(), false)
  assert.match(other.error, /changed/)
  assert.equal((await fetch('/api/wrong')).status, 404)
  assert.equal((await fetch(path, { method: 'POST' })).status, 405)
  const put = async (body) => (await fetch(path, { method: 'PUT', body })).status
  assert.equal(await put('{'), 400)
  assert.equal(await put(' '.repeat(2 * 1024 * 1024 + 1)), 413)
  for (const change of [
    (s) => s.version++,
    (s) => s.map.version++,
    (s) => s.trucks[0].path.push(0),
    (s) => (s.unknown = true),
    (s) => (s.stats.wait = 1),
    (s) => s.seams.A.ore--,
    (s) => (s.roads[0] = 1),
    (s) => s.map.shelf.shift(),
    (s) => s.commands[0].seq++,
    (s) => (s.commands[0].payload.cells = ['bad']),
    (s) => (s.peak = 101),
    (s) => (s.seams.B.reserved = 4),
    (s) => s.stock++,
    (s) => (s.settings.mute = 1),
    (s) => (s.power.supply = 120),
    (s) => (s.tick = 0.1),
    (s) => (s.won = true),
  ]) {
    const bad = shift()
    change(bad)
    assert.throws(() => validate(bad))
    const body = JSON.stringify({ expectedRevision: 1, payload: JSON.stringify(bad), recover: false })
    assert.equal(await put(body), 422)
  }
  assert.ok(await other.read())
  assert.deepEqual(other.record, slot.record)
})

function seededRow(version, payload, previous) {
  const backup = JSON.stringify(previous)
  return (
    'INSERT INTO shift_slot VALUES (1,' +
    version +
    ",2,'" +
    payload +
    "'," +
    checksum(payload) +
    ",'" +
    backup +
    "'," +
    checksum(backup) +
    ');'
  )
}

test('Newer format and two damaged revisions stay protected even if a PUT knows their revision', async (t) => {
  for (const sql of [
    seededRow(2, '{}', shift()),
    seededRow(1, '{"version":2}', shift()),
    seededRow(1, '{', {}),
  ]) {
    const slot = await host(t)(sql)
    assert.equal(slot.status, 'error')
    assert.equal(await slot.write(create()), false)
    const body = JSON.stringify({
      expectedRevision: 2,
      payload: JSON.stringify(create()),
      recover: true,
    })
    const result = await fetch(path, { method: 'PUT', body })
    assert.ok([422, 426].includes(result.status))
    assert.equal(await slot.retry(), false)
  }
})

test('Damaged primary recovers previous revision read-only until accepted', async (t) => {
  const open = host(t)
  const slot = await open(seededRow(1, '{', shift()))
  assert.equal(slot.status, 'recovered')
  assert.deepEqual(slot.record, shift())
  assert.equal(await slot.write(create()), false)
  slot.acceptRecovery()
  const copy = restore(slot.record)
  step(copy)
  assert.ok(await slot.write(copy))
  assert.deepEqual((await open()).record, copy)
})

test('An unavailable first read cannot clobber a prior game when a retry finds the slot', async (t) => {
  const slot = await host(t)()
  assert.ok(await slot.write(shift()))
  const unavailable = t.mock.method(globalThis, 'fetch', async () => {
    throw Error('Unavailable')
  })
  const other = createSlot()
  assert.equal(await other.read(), false)
  assert.equal(await other.write(create()), false)
  unavailable.mock.restore()
  assert.ok(await other.retry())
  assert.deepEqual(other.record, shift())
  other.protect()
  assert.equal(await other.write(create()), false)
  assert.equal(other.status, 'recovered')
  other.acceptRecovery()
  assert.ok(await other.write(create()))
  assert.ok(await slot.read())
  assert.deepEqual(slot.record, create())
})

test('Lost acknowledgement rechecks revision and flushes the latest requested state', async (t) => {
  const open = host(t)
  const slot = await open()
  const s = shift()
  const bridge = globalThis.fetch
  const lost = t.mock.method(globalThis, 'fetch', async (...args) => {
    await bridge(...args)
    throw Error('Interrupted')
  })
  assert.equal(await slot.write(s), false)
  assert.equal(slot.status, 'error')
  step(s)
  assert.equal(await slot.write(s), false)
  lost.mock.restore()
  assert.equal(await slot.retry(), true)
  assert.equal(slot.status, 'saved')
  assert.deepEqual((await open()).record, s)
})

test('Failed SQL transaction rolls back without replacing either valid revision', async (t) => {
  const sql =
    'CREATE TRIGGER refuse BEFORE INSERT ON shift_slot WHEN NEW.revision > 1 ' +
    "BEGIN SELECT RAISE(ABORT, 'read only'); END;"
  const slot = await host(t)(sql)
  assert.ok(await slot.write(shift()))
  assert.equal(await slot.write(create()), false)
  assert.equal(await slot.read(), true)
  assert.deepEqual(slot.record, shift())
})
