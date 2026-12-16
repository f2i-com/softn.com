// One viewport model for the worker camera, gesture controller and HUD.
// Bounds describe the exposed part of the mine, in CSS pixels.
export function layout(w, h, tab = '') {
  const compact = w <= 1024 || h < 600
  const flat = h < 480
  const sheet = w < 540 || (w < 690 && h >= 480) || (w < 850 && h > w)
  const panelWidth = Math.round(Math.min(318, Math.max(222, Math.min(w - 318, w * 0.405))))
  const short = tab === 'dig' || tab === 'build'
  const panelHeight = Math.min(
    short ? 202 : 354,
    Math.max(short ? 158 : Math.min(252, h * 0.49), Math.floor(h * 0.445)),
  )
  const stage = compact && tab && !sheet ? w - panelWidth - 6 : w
  return {
    compact,
    flat,
    sheet,
    panelWidth,
    panelHeight,
    stage,
    left: compact ? 10 : 16,
    right: compact ? stage - 10 : w - (tab ? 330 : 16),
    top: compact ? (flat ? 62 : tab ? 83 : 112) : 130,
    bottom: compact ? h - (tab && sheet ? panelHeight + 76 : tab ? 66 : sheet ? 116 : 70) : h - 80,
  }
}
