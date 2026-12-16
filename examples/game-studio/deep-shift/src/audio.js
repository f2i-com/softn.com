// Local SoftN sound bank, with one logical owner per worker page. There is
// no Web Audio context or network access in the game script.
let retire
const mix = {
  tap: 0.27,
  cut: 0.53,
  reverse: 0.154,
  load: 0.31,
  unload: 0.376,
  plate: 0.348,
  ship: 0.256,
  cross: 0.44,
  reveal: 0.51,
  win: 0.62,
  reject: 0.292,
}
const interval = { tap: 52, reverse: 570, ship: 720, cut: 224, cross: 1030, reject: 211 }

export function audio(game) {
  retire?.()
  const host = globalThis.softn?.audio,
    bank = game.project.sounds || {}
  let unlocked = false,
    state,
    disabled = false,
    lastReverse = ''
  let layers = {},
    previous = {}
  function clear() {
    layers = {}
    previous = {}
    lastReverse = ''
    // stopAll is scoped to the mounted app. Invalidate in-flight loop starts
    // too, so an old response cannot leave a motor running after a restart.
    if (unlocked) host?.stopAll?.()
  }
  retire = clear
  function unlock() {
    unlocked = true
  }
  function play(cue) {
    if (!unlocked || state?.settings.mute || !bank[cue] || !host || !mix[cue]) return
    const now = Date.now()
    if (now - (previous[cue] || 0) < (interval[cue] || 115)) return
    previous[cue] = now
    host.play(bank[cue], { volume: mix[cue] }).catch(() => {})
  }
  function loop(id, gain) {
    const old = layers[id]
    if (!bank[id] || gain === old?.gain) return
    if (old && host.setGain) {
      old.gain = gain
      if (old.handle) host.setGain(old.handle, gain)
      return
    }
    if (old?.handle) host.stop(old.handle)
    delete layers[id]
    if (!gain) return
    const track = { gain }
    layers[id] = track
    host
      .play(bank[id], { volume: gain, loop: true })
      .then((result) => {
        const handle = result?.handle
        if (!handle) return
        if (layers[id] !== track) {
          host.stop(handle)
          return
        }
        track.handle = handle
        if (track.gain !== gain) host.setGain?.(handle, track.gain)
      })
      .catch(() => {})
  }
  function frame(s, paused) {
    if (state && state !== s) clear()
    state = s
    if (!host || !unlocked) return
    if (s.settings.mute) {
      if (!disabled) clear()
      disabled = true
      return
    }
    disabled = false
    const on = !paused && (!s.won || s.free)
    loop('air', on ? (s.resonance ? 0.348 : 0.197) : 0)
    loop(
      'motor',
      on
        ? s.power.crusher && s.crusherOre
          ? 0.268
          : s.trucks.some((t) => t.powered && t.next !== t.cell)
            ? 0.167
            : 0.066
        : 0
    )
    loop('drill', on && s.power.cutter ? 0.312 : 0)
    if (on) {
      const truck = s.trucks.find((t) => t.phase === 'unload' && t.powered && s.power.depot)
      if (truck) {
        const token = truck.id + '/' + truck.arrived
        if (lastReverse !== token) play('reverse')
        lastReverse = token
      }
    }
  }
  return { unlock, frame, play }
}
