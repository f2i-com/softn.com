/** The clips of a project: short ones, and loops whose loudness and pitch follow the game. */
export function makeSound(game) {
  const host = globalThis.softn?.audio, bank = game.project.sounds ?? {}, layers = {}, last = {}
  let ready = false
  const near = (a, b, e) => Math.abs(a - b) <= e
  const sound = {
    on: true,
    /** When the game last ran. */
    heard: Date.now(),
    /** Nothing plays before the player has touched something. */
    unlock() {
      ready = true
    },
    play(name, volume = 1, rate = 1, gap = 0.08) {
      if (!ready || !sound.on || !host || !bank[name] || volume < 0.02) return
      if (game.time - (last[name] ?? -9) < gap && game.time >= (last[name] ?? 0)) return
      last[name] = game.time
      host.play(bank[name], { volume: Math.min(1, volume), rate })?.catch?.(() => {})
    },
    /** Keep a loop going at a loudness from 0 to 1. Its pitch is 1 as it was made. */
    loop(name, gain, rate = 1) {
      if (!host || !bank[name]) return
      if (!ready || !sound.on) gain = 0
      gain = Math.min(1, Math.max(0, gain))
      const old = layers[name]
      if (!old) {
        if (gain < 0.01) return
        const layer = (layers[name] = { gain, rate: 1 })
        host.play(bank[name], { volume: gain, loop: true }).then((result) => {
          layer.handle = result?.handle
        }, () => delete layers[name])
        return
      }
      if (!old.handle) return
      if (!near(gain, old.gain, 0.02) || (gain === 0 && old.gain)) host.setGain?.(old.handle, (old.gain = gain))
      if (!near(rate, old.rate, 0.012)) host.setRate?.(old.handle, (old.rate = rate))
    },
    hush() {
      for (const name in layers) sound.loop(name, 0, layers[name].rate)
    },
  }
  // A pause stops the frames, and with them everything that says how loud a loop is.
  setInterval(() => {
    if (Date.now() - sound.heard > 400) sound.hush()
  }, 250)
  return sound
}
