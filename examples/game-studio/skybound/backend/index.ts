import { validate, type Progress } from '../src/save'

type Slot = { schema_version: number, revision: number, payload: string, previous: string | null }
declare const sqlite: {
  open(file: string): {
    query(sql: string, params?: unknown[]): { rows: Slot[] }
    execute(sql: string, params?: unknown[]): unknown
    close(): void
  }
}

function fail(status: number, error: string) {
  return { status, json: { error } }
}

function snapshot(text: string, revision: number) {
  if (!text || text.length > 1024) throw new Error('Invalid snapshot')
  const record = validate(JSON.parse(text))
  if (record.revision !== revision) throw new Error('Mismatched revision')
  return record
}

export function handleRequest(req: { path: string, method: string, body: string }) {
  if (req.path !== '/api/save') return fail(404, 'Unknown route')
  if (req.method !== 'GET' && req.method !== 'POST') return fail(405, 'Use GET or POST')
  let candidate: Progress | undefined
  if (req.method === 'POST') {
    if (req.body.length > 2048) return fail(413, 'Request too large')
    let input
    try { input = JSON.parse(req.body) } catch { return fail(400, 'Expected JSON') }
    try {
      candidate = validate(input.record)
      if (Object.keys(input).length !== 2 || input.expectedRevision !== candidate.revision ||
          candidate.revision >= 2147483647) return fail(422, 'Invalid revision')
    } catch { return fail(422, 'Invalid record') }
  }

  const db = sqlite.open('game.db')
  let writing = false
  try {
    if (candidate) {
      db.execute('BEGIN IMMEDIATE')
      writing = true
    }
    const row = db.query('SELECT schema_version, revision, payload, previous FROM voyage WHERE slot = ?', ['local']).rows[0]
    let current: Progress | null = null
    let recovered = false
    if (row) {
      if (row.schema_version > 1) return fail(426, 'A newer Skybound release is required')
      if (row.schema_version !== 1) return fail(422, 'Invalid schema')
      try {
        current = snapshot(row.payload, row.revision)
      } catch (error) {
        if (String(error).includes('newer version')) return fail(426, 'A newer Skybound release is required')
        if (!row.previous) return fail(422, 'Damaged save')
        // Keep the CAS token at the actual row revision, even after recovering the old facts.
        try { current = { ...snapshot(row.previous, row.revision - 1), revision: row.revision } }
        catch { return fail(422, 'Damaged save') }
        recovered = true
      }
    }
    if (!candidate) return { status: 200, json: { record: current, recovered } }
    if (candidate.revision !== (current ? current.revision : 0)) return fail(409, 'Reload the latest save')
    const record = { ...candidate, revision: candidate.revision + 1 }
    db.execute('INSERT INTO voyage (slot, schema_version, revision, payload, previous) VALUES (?, ?, ?, ?, ?) ' +
      'ON CONFLICT(slot) DO UPDATE SET revision = excluded.revision, payload = excluded.payload, previous = excluded.previous',
      ['local', 1, record.revision, JSON.stringify(record), current ? JSON.stringify(current) : null])
    db.execute('COMMIT')
    writing = false
    return { status: 200, headers: { 'X-SoftN-Flush': 'sqlite' }, json: { record } }
  } finally {
    try { if (writing) db.execute('ROLLBACK') } finally { db.close() }
  }
}
