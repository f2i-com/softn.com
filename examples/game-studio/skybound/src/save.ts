/** The whole slot. Settings and in-flight movement are intentionally independent. */
export type Progress = {
  schemaVersion: 1
  revision: number
  currentLevel: 'home' | 'bellspire'
  checkpoint: 'quay' | 'ship' | 'ridgeDock' | 'chamber' | 'lens' | 'homecoming'
  parts: number
  bellStep: number
  hints: number
  flightMs: number
  repaired: boolean
  lessonDone: boolean
  hasChart: boolean
  beaconLit: boolean
  finished: boolean
}

export function initial(): Progress {
  return {
    schemaVersion: 1, revision: 0, currentLevel: 'home', checkpoint: 'quay',
    parts: 0, bellStep: 0, hints: 0, flightMs: 0, repaired: false,
    lessonDone: false, hasChart: false, beaconLit: false, finished: false,
  }
}

function whole(n: number, max: number) {
  return Number.isInteger(n) && n >= 0 && n <= max
}

/** Shared by ZIPP frontend, API input validation and stored row validation. */
export function validate(value: unknown): Progress {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid save')
  const p = value as Progress
  if (typeof p.schemaVersion === 'number' && p.schemaVersion > 1) {
    throw new Error('This save requires a newer version of Skybound.')
  }
  const defaults = initial()
  const keys = Object.keys(defaults) as (keyof Progress)[]
  if (Object.keys(p).length !== keys.length || keys.some(k => typeof p[k] !== typeof defaults[k]) ||
      p.schemaVersion !== 1 || !whole(p.revision, 2147483647) || !whole(p.parts, 7) ||
      !whole(p.bellStep, 3) || !whole(p.hints, 1000000) || !whole(p.flightMs, 31536000000)) {
    throw new Error('Invalid save fields')
  }
  const home = p.currentLevel === 'home'
  const checkpoints = home ? ['quay', 'ship', 'homecoming'] : ['ridgeDock', 'chamber', 'lens']
  if ((!home && p.currentLevel !== 'bellspire') || !checkpoints.includes(p.checkpoint) ||
      (p.repaired && p.parts !== 7) || (p.hasChart && !p.repaired) ||
      ((!home || p.bellStep > 0 || p.flightMs > 0) && !p.hasChart) ||
      (p.bellStep === 3 && !p.lessonDone) ||
      ((p.checkpoint === 'lens' || p.beaconLit) && p.bellStep !== 3) ||
      (p.checkpoint === 'homecoming' && !p.beaconLit) ||
      (p.finished && (!home || !p.beaconLit))) {
    throw new Error('Impossible checkpoint')
  }
  return { ...p }
}

function checkResponse(response: Response) {
  if (response.status === 426) throw new Error('This save requires a newer version of Skybound.')
  if (!response.ok) throw new Error('Save unavailable (' + response.status + ')')
  return response.json()
}

export async function readSave(): Promise<Progress | null> {
  const data = await checkResponse(await fetch('/api/save'))
  return data.record === null ? null : validate(data.record)
}

/** One write per call. The caller serializes checkpoints and owns retries. */
export async function writeSave(record: Progress): Promise<Progress> {
  const expectedRevision = record.revision
  const response = await fetch('/api/save', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ expectedRevision, record: validate(record) }),
  })
  if (response.status === 409) {
    const current = await readSave()
    const conflict = new Error('Save changed. Reload the latest journey.') as Error & { current: Progress | null }
    conflict.current = current
    throw conflict
  }
  const data = await checkResponse(response)
  const saved = validate(data.record)
  if (saved.revision !== expectedRevision + 1) throw new Error('Missing save acknowledgement')
  return saved
}
