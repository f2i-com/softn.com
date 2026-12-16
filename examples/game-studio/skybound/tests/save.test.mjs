import { test } from 'node:test'
import assert from 'node:assert/strict'
import { gameBackendFiles } from '@softn/game'
import { LocalBackendTransport } from '@softn/container/backend'
import { initial, readSave, validate, writeSave } from '../src/save.ts'
import { skyboundBackend } from '../tools/backend.mjs'

const departure = { ...initial(), parts: 7, repaired: true, hasChart: true, checkpoint: 'ship' }
const landing = { ...departure, currentLevel: 'bellspire', checkpoint: 'ridgeDock', flightMs: 23000 }
const lens = { ...landing, checkpoint: 'lens', bellStep: 3, lessonDone: true, beaconLit: true }
const finished = { ...lens, currentLevel: 'home', checkpoint: 'homecoming', finished: true }

test('only valid, bounded facts and checkpoint combinations round-trip', () => {
  for (const record of [initial(), departure, landing, lens, finished]) {
    assert.deepEqual(validate(JSON.parse(JSON.stringify(record))), record)
  }
  for (const bad of [
    {}, null, [], { ...initial(), schemaVersion: 2 }, { ...initial(), revision: 0.5 },
    { ...initial(), parts: 8 }, { ...initial(), parts: -1 }, { ...initial(), extra: 'data' },
    { ...initial(), hints: Infinity }, { ...lens, flightMs: NaN }, { ...landing, repaired: 'yes' },
    { ...initial(), repaired: true }, { ...initial(), hasChart: true }, { ...initial(), finished: true },
    { ...landing, checkpoint: 'quay' }, { ...landing, checkpoint: 'lens' }, { ...lens, bellStep: 2 },
    { ...landing, hasChart: false }, { ...lens, finished: true }, { ...finished, beaconLit: false },
  ]) assert.throws(() => validate(bad))
})

const files = gameBackendFiles(skyboundBackend())
async function server(t, storage, extraSql = '') {
  const api = new LocalBackendTransport({
    ...files.manifest,
    appId: 'skybound-test', storagePrefix: 'skybound-test:', storage, persistStorage: !!storage,
    runtimeUrl: '/runtime/', isolation: 'inline', binaryFiles: {},
    textFiles: { ...files.files, 'backend/schema.sql': files.files['backend/schema.sql'] + extraSql },
  })
  t.after(() => api.dispose())
  await api.ready
  return api
}

function connect(t, api) {
  t.mock.method(globalThis, 'fetch', async (path, { method = 'GET', body, headers } = {}) => {
    const response = await api.fetch({ path, method, body, headers })
    return new Response(response.body, { status: response.status, headers: response.headers })
  })
}

test('ZIPP and XDB reject malformed, oversized, stale and impossible writes without replacing the slot', async t => {
  const api = await server(t)
  connect(t, api)
  assert.equal(await readSave(), null)
  const saved = await writeSave(departure)
  assert.deepEqual(saved, { ...departure, revision: 1 })
  await assert.rejects(writeSave(initial()), error => {
    assert.deepEqual(error.current, saved)
    return true
  })
  for (const [body, status] of [
    ['{', 400], [' '.repeat(2049), 413], ['null', 422],
    [JSON.stringify({ expectedRevision: 1, record: saved, extra: true }), 422],
    [JSON.stringify({ expectedRevision: 1, record: { ...saved, schemaVersion: 2 } }), 422],
    [JSON.stringify({ expectedRevision: 1, record: { ...saved, parts: 3 } }), 422],
  ]) assert.equal((await api.fetch({ method: 'POST', path: '/api/save', body })).status, status)
  assert.deepEqual(await readSave(), saved)
  assert.deepEqual(await writeSave({ ...landing, revision: 1 }), { ...landing, revision: 2 })
})

test('discard the session before arrival, resume at the acknowledged departure and then in the child', async t => {
  const data = new Map()
  const storage = {
    get length() { return data.size }, key: n => [...data.keys()][n],
    getItem: k => data.get(k) ?? null, setItem: (k, v) => data.set(k, v),
  }
  let expected = null
  for (const facts of [departure, landing, lens, finished, null]) {
    const api = await server(t, storage)
    connect(t, api)
    assert.deepEqual(await readSave(), expected)
    if (facts) expected = await writeSave({ ...facts, revision: expected?.revision ?? 0 })
    // Also exercise the host flush API, available on older checkouts.
    await api.flushAndAck()
    api.dispose()
    t.mock.restoreAll()
  }
})

test('a newer slot remains intact even when a valid candidate has its revision', async t => {
  const api = await server(t, undefined, "INSERT INTO voyage VALUES ('local', 2, 1, '{}', NULL);")
  connect(t, api)
  await assert.rejects(readSave(), /newer version/)
  await assert.rejects(writeSave({ ...initial(), revision: 1 }), /newer version/)
  await assert.rejects(readSave(), /newer version/)
})

test('recover the previous snapshot if the latest is corrupt, keeping the current CAS token', async t => {
  const api = await server(t, undefined, "INSERT INTO voyage VALUES ('local', 1, 2, '{', '" +
    JSON.stringify({ ...departure, revision: 1 }) + "');")
  connect(t, api)
  assert.deepEqual(await readSave(), { ...departure, revision: 2 })
  assert.deepEqual(await writeSave({ ...landing, revision: 2 }), { ...landing, revision: 3 })
})

test('a failed SQL write leaves the previous valid journey readable', async t => {
  const api = await server(t, undefined,
    "CREATE TRIGGER fail_write BEFORE UPDATE ON voyage BEGIN SELECT RAISE(ABORT, 'failure'); END;")
  connect(t, api)
  const saved = await writeSave(departure)
  await assert.rejects(writeSave({ ...landing, revision: 1 }))
  assert.deepEqual(await readSave(), saved)
})
