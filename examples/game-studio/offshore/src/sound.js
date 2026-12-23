/** Loops of the sea and short splashes. Nothing plays before the player has touched something. */
export function makeSound(game) {
  const host = globalThis.softn?.audio,
    bank = game.project.sounds ?? {},
    layers = {},
    last = {}
  let ready = false
  const sound = {
    on: true,
    /** When the game last ran. */
    heard: Date.now(),
    unlock() {
      ready = true
    },
    play(name, volume = 1) {
      if (!ready || !sound.on || !host || !bank[name] || volume < 0.02) return
      const now = game.time
      if (now - (last[name] ?? -9) < 0.09) return
      last[name] = now
      host.play(bank[name], { volume: Math.min(1, volume) }).catch(() => {})
    },
    /** Keep a loop going at a loudness from 0 to 1. */
    loop(name, gain) {
      if (!host || !bank[name]) return
      if (!ready || !sound.on) gain = 0
      const old = layers[name]
      if (!old) {
        if (gain < 0.01) return
        const layer = (layers[name] = { gain, sent: gain })
        host.play(bank[name], { volume: gain, loop: true }).then((result) => {
          layer.handle = result?.handle
          if (layers[name] !== layer && layer.handle) host.stop(layer.handle)
        }, () => delete layers[name])
        return
      }
      old.gain = gain
      if (old.handle && (Math.abs(old.gain - old.sent) > 0.02 || (gain === 0 && old.sent))) {
        old.sent = gain
        host.setGain?.(old.handle, gain)
      }
    },
    hush() {
      for (const name in layers) sound.loop(name, 0)
    },
  }
  // A pause stops the frames, and with them everything that says how loud the sea is.
  setInterval(() => {
    if (Date.now() - sound.heard > 400) sound.hush()
  }, 250)
  return sound
}
