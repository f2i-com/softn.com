/** Which keys have gone down since the last frame. */
export function makeTaps(game) {
  const before = {}
  return (...names) => {
    let hit = false
    for (const name of names) {
      const down = game.keys.has(name)
      if (down && !before[name]) hit = true
      before[name] = down
    }
    return hit
  }
}
/** 1:04.32 */
export function clock(seconds) {
  if (!Number.isFinite(seconds)) return '-:--.--'
  const all = Math.round(seconds * 100)
  return Math.floor(all / 6000) + ':' + String(Math.floor((all % 6000) / 100)).padStart(2, '0') + '.' + String(all % 100).padStart(2, '0')
}
export const gap = (seconds) => (seconds < 0 ? '\u2212' : '+') + Math.abs(seconds).toFixed(2)
