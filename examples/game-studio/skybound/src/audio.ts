// Each sound handle belongs to the current ZIPP page. A late start can race
// a restart, a settings change or a skipped shot, so check ownership on resolve.
type Mixer = {
  play(source: string, options: { volume: number, loop?: boolean }): Promise<{ handle?: string }>
  stop(handle: string): void
  setGain?(handle: string, volume: number): void
}
type Track = { handle?: string, gain: number, wanted: number, standby: boolean }
const mixer = (globalThis as { softn?: { audio?: Mixer } }).softn?.audio
let sounds: Record<string, string> = {}
let tracks: Record<string, Track> = {}
let effects = 0
let lastMix = -1
let mixKey = ''
let beat = 0

export function bindAudio(bank?: Record<string, string>) {
  for (const track of Object.values(tracks)) if (track.handle) mixer?.stop(track.handle)
  sounds = bank || {}
  tracks = {}
  lastMix = -1
  mixKey = ''
}

export function cue(id: string) {
  if (id === 'foot' && ++beat % 2 === 0) id = 'step'
  if (mixer && effects > 0 && sounds[id]) {
    void mixer.play(sounds[id], { volume: effects })
  }
}

function layer(id: string, level: number, standby = false) {
  if (!mixer || !sounds[id]) return
  const old = tracks[id]
  if (old) {
    old.standby = standby && !!mixer.setGain
    if (mixer.setGain || old.gain === level) { old.wanted = level; return }
    if (old.handle) mixer.stop(old.handle)
    delete tracks[id]
  }
  if (level <= 0 && (!standby || !mixer.setGain)) return
  const track: Track = { gain: mixer.setGain ? Math.min(level, .01) : level, wanted: level, standby }
  tracks[id] = track
  mixer.play(sounds[id], { volume: track.gain, loop: true }).then(result => {
    if (!result?.handle || !mixer) return
    if (tracks[id] !== track) { mixer.stop(result.handle); return }
    track.handle = result.handle
    mixer.setGain?.(result.handle, track.gain)
  })
}

/** Fade only active tracks, rate limited to 20 Hz. The two volume inputs
 * already include the master setting. Flight adds a voice at each hoop. */
export function music(time: number, scene: string, volume: number, fx: number) {
  if (!mixer) return
  effects = fx
  const key = scene + '/' + volume + '/' + fx
  const dt = Math.min(.2, Math.max(0, time - lastMix))
  if (key === mixKey && time >= lastMix && dt < .05) return
  lastMix = time
  if (key !== mixKey) {
    mixKey = key
    for (const track of Object.values(tracks)) { track.wanted = 0; track.standby = false }
    if (scene !== 'pause') {
      const flying = scene.startsWith('flight')
      layer('breeze', fx * (flying ? .56 : scene === 'tower' ? .15 : .3))
      if (flying) {
        const stage = Number(scene.slice(6))
        layer('sail', volume * .8)
        layer('drums', stage >= 1 ? volume * .45 : 0, volume > 0)
        layer('flute', stage >= 2 ? volume * .55 : 0, volume > 0)
        layer('chimes', stage >= 3 ? volume * .36 : 0, volume > 0)
      } else if (scene === 'tower') layer('tower', volume * .66)
      else if (scene === 'finale') layer('finale', volume * .95)
      else layer('quay', volume * (scene === 'title' ? .92 : .66))
    }
  }
  for (const id of Object.keys(tracks)) {
    const track = tracks[id]
    const distance = track.wanted - track.gain
    if (distance === 0 && (track.wanted > 0 || track.standby)) continue
    const step = mixer.setGain && scene !== 'pause' && (volume || fx) ? dt * .8 : 1
    track.gain = Math.abs(distance) <= step ? track.wanted : track.gain + Math.sign(distance) * step
    if (track.gain === 0 && track.wanted === 0 && !track.standby) {
      if (track.handle) mixer.stop(track.handle)
      delete tracks[id]
    } else if (track.handle) mixer.setGain?.(track.handle, track.gain)
  }
}
