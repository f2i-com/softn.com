// The local XDB handler validates each snapshot before accepting or returning
// it. Keep JSON text across the bridge so revisions identify the exact write.
async function request(input) {
  const response = await fetch(
    '/api/shift',
    input && {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    }
  )
  const result = await response.json()
  if (!response.ok) throw Error(result.error || 'Storage request failed')
  if (!Number.isSafeInteger(result.revision) || result.revision < 0) throw Error('Missing save revision')
  return result
}

export function createSlot() {
  let serial = Promise.resolve()
  let revision = null,
    locked = false,
    failed = false,
    recover = false
  let attempted = '',
    latest = ''
  const slot = {
    record: null,
    status: 'loading',
    error: '',
    read() {
      return schedule('loading', load)
    },
    // A retry after an unavailable startup read can reveal an existing shift.
    // Keep autosaves off until the player chooses to resume or replace it.
    protect() {
      if (slot.record) {
        locked = true
        slot.status = 'recovered'
      }
    },
    acceptRecovery() {
      if (slot.status === 'recovered') {
        locked = false
        slot.status = 'saved'
      }
    },
    write(state) {
      // Freeze at the end of THIS tick, before waiting on an older write.
      if (locked || revision === null) return Promise.resolve(false)
      const snapshot = JSON.stringify(state)
      latest = snapshot
      if (failed) return Promise.resolve(false)
      return schedule('saving', () => commit(snapshot))
    },
    retry() {
      return schedule('loading', async () => {
        if (revision === null || !latest) return load()
        // Failed acknowledgement can leave a committed row in memory. Never
        // rebase onto someone else's revision or assume it reached storage.
        const row = await request()
        if (row.revision === revision + 1 && row.payload === attempted) revision++
        if (row.revision !== revision) throw Error('Save changed. Reopen the latest shift.')
        failed = false
        return commit(latest)
      })
    },
  }
  function schedule(status, action) {
    slot.status = status
    slot.error = ''
    serial = serial.then(action).catch((error) => {
      failed = true
      slot.status = 'error'
      slot.error = String(error.message || error)
      return false
    })
    return serial
  }
  async function load() {
    revision = null
    const row = await request()
    const record = row.revision ? JSON.parse(row.payload) : null
    if (row.revision && record?.version !== 1) throw Error('Unknown shift format')
    revision = row.revision
    slot.record = record
    locked = recover = !!row.recovered
    failed = false
    latest = attempted = ''
    slot.status = locked ? 'recovered' : record ? 'saved' : 'empty'
    return true
  }
  async function commit(snapshot) {
    if (failed || locked || revision === null) return false
    attempted = snapshot
    slot.status = 'saving'
    const row = await request({ expectedRevision: revision, payload: snapshot, recover })
    if (row.revision !== revision + 1) throw Error('Unexpected save revision')
    revision = row.revision
    recover = false
    slot.record = JSON.parse(snapshot)
    slot.status = 'saved'
    return true
  }
  return slot
}
