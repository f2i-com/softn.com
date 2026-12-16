import { validate } from './validate.js'

const maxRevision = 2147483647
const maxPayload = 1024 * 1024
const fail = (status, error) => ({ status, json: { error } })

// This checksum catches accidental changes, even if the changed data still
// passes schema validation. It isn't authentication. The slot belongs to this
// private local installation, never to a client-supplied account or player ID.
export function checksum(text) {
  let n = 5381
  for (let i = 0; i < text.length; i++) n = ((n << 5) + n) ^ text.charCodeAt(i)
  return n
}

function verify(payload, hash) {
  if (typeof payload !== 'string' || !payload || payload.length > maxPayload) return false
  let data
  try {
    data = JSON.parse(payload)
  } catch {
    return false
  }
  if (data?.version > 1 || data?.map?.version > 1) return 'newer'
  if (hash !== undefined && checksum(payload) !== hash) return false
  try {
    validate(data)
  } catch {
    return false
  }
  return true
}

export function handleRequest(req) {
  if (req.path !== '/api/shift') return fail(404, 'Unknown route')
  if (req.method !== 'GET' && req.method !== 'PUT') return fail(405, 'Use GET or PUT')
  let candidate = null
  if (req.method === 'PUT') {
    if (req.body.length > 2 * maxPayload) return fail(413, 'Request too large')
    try {
      candidate = JSON.parse(req.body)
    } catch {
      return fail(400, 'Expected JSON')
    }
    if (
      !candidate ||
      Object.keys(candidate).length !== 3 ||
      typeof candidate.recover !== 'boolean' ||
      !Number.isInteger(candidate.expectedRevision) ||
      candidate.expectedRevision < 0 ||
      candidate.expectedRevision >= maxRevision ||
      verify(candidate.payload) !== true
    )
      return fail(422, 'Invalid snapshot')
  }
  const db = sqlite.open('game.db')
  let writing = false
  try {
    if (candidate) {
      db.execute('BEGIN IMMEDIATE')
      writing = true
    }
    const row = db.query('SELECT * FROM shift_slot WHERE id = 1').rows[0]
    const revision = row ? row.revision : 0
    let payload = null,
      recovered = false
    if (row) {
      if (row.version > 1) return fail(426, 'Update Deep Shift to resume')
      if (row.version !== 1 || !Number.isInteger(revision) || revision < 1 || revision > maxRevision)
        return fail(422, 'Damaged save metadata')
      const checked = verify(row.payload, row.checksum)
      if (checked === 'newer') return fail(426, 'Update Deep Shift to resume')
      if (checked) payload = row.payload
      else {
        if (revision === 1 || verify(row.previous, row.previous_checksum) !== true)
          return fail(422, 'Damaged save')
        payload = row.previous
        recovered = true
      }
    }
    if (!candidate) return { status: 200, json: { revision, payload, recovered } }
    if (candidate.expectedRevision !== revision || (recovered && !candidate.recover))
      return fail(409, 'Save changed. Reopen the latest shift.')
    db.execute(
      'INSERT OR REPLACE INTO shift_slot ' +
        '(id, version, revision, payload, checksum, previous, previous_checksum) VALUES (1,1,?,?,?,?,?)',
      [
        revision + 1,
        candidate.payload,
        checksum(candidate.payload),
        payload,
        payload ? checksum(payload) : null,
      ]
    )
    db.execute('COMMIT')
    writing = false
    // A successful response must mean the host acknowledged SQLite storage.
    return { status: 200, headers: { 'X-SoftN-Flush': 'sqlite' }, json: { revision: revision + 1 } }
  } finally {
    try {
      if (writing) db.execute('ROLLBACK')
    } finally {
      db.close()
    }
  }
}
