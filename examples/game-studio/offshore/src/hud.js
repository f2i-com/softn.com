import { breaks, wavesInAHeat } from './breaks.js'

const foam = '#f3f6f1', ink = '#06222b', coral = '#ff7a4a', glass = '#a9dccd'
const face = 'font-family:"Avenir Next","Segoe UI Variable Display","Segoe UI",system-ui,sans-serif;'
const soft = 'text-shadow:0 1px 3px #06222bb0,0 0 18px #06222b80;'
const digits = 'font-variant-numeric:tabular-nums;'
export const points = (n) => n.toFixed(2)

/** Everything that is written over the picture. Elements are kept, and only what changes is sent. */
export function makeHud(act) {
  for (const id of ['score', 'restart', 'message']) {
    const old = document.getElementById(id)
    if (old) old.style.display = 'none'
  }
  const root = document.createElement('div')
  root.id = 'offshore'
  root.style.cssText = face + 'position:absolute;inset:0;overflow:hidden;pointer-events:none;user-select:none;-webkit-user-select:none;z-index:2;color:' + foam + ';'
  document.body.appendChild(root)
  const kept = new Map()
  let turn = 0, scene = ''
  function el(parent, id, css, text, action) {
    let k = kept.get(id)
    if (!k) {
      const node = document.createElement(action ? 'button' : 'div')
      node.id = 'os-' + id
      k = { node, css: '', text: undefined, parent: undefined, shown: true }
      kept.set(id, k)
      if (action) {
        node.type = 'button'
        node.addEventListener('click', (event) => {
          event.stopPropagation()
          act(k.action)
        })
        if (action.startsWith('break:')) node.addEventListener('pointerenter', (event) => event.pointerType !== 'touch' && act('look:' + k.action.slice(6)))
      }
    }
    k.action = action
    k.turn = turn
    if (k.parent !== parent) {
      parent.appendChild(k.node)
      k.parent = parent
    }
    if (k.css !== css) k.node.style.cssText = k.css = css
    if (text !== undefined && k.text !== text) k.node.textContent = k.text = text
    return k.node
  }
  const phone = () => window.innerWidth < 620 || window.innerHeight < 430
  const low = () => window.innerHeight < 430
  const button = (parent, id, text, action, main) =>
    el(parent, id, 'position:static;' + face + 'pointer-events:auto;cursor:pointer;border:0;border-radius:999px;min-height:44px;padding:' + (main ? '13px 28px' : '11px 18px') + ';font-size:' + (main ? 18 : 15) + 'px;font-weight:' + (main ? 700 : 600) + ';background:' + (main ? coral : '#06222b80') + ';color:' + (main ? ink : foam) + ';margin:0 10px 10px 0;', text, action)
  /** Remove what has not been drawn in this turn. */
  function tidy() {
    for (const [id, k] of kept)
      if (k.turn !== turn) {
        k.node.remove()
        kept.delete(id)
      }
  }
  const hud = {
    root,
    title(state) {
      turn++
      const small = phone(), flat = low()
      el(root, 'dusk', 'position:absolute;inset:0;background:linear-gradient(90deg,#06222bb8 0%,#06222b70 34%,#06222b00 66%);')
      const box = el(root, 'title', 'position:absolute;left:max(' + (small ? 20 : 64) + 'px,env(safe-area-inset-left,0px));bottom:' + (small ? 18 : 54) + 'px;max-width:' + (small ? 88 : 46) + 'vw;')
      el(box, 'name', soft + 'font-size:' + (flat ? 44 : small ? 58 : 'clamp(64px,9vw,136') + (flat || small ? 'px' : 'px)') + ';font-weight:700;letter-spacing:-.05em;line-height:.88;margin:0 0 ' + (small ? 12 : 30) + 'px -4px;', 'Offshore')
      if (!flat) el(box, 'rule', soft + 'font-size:' + (small ? 15 : 18) + 'px;line-height:1.45;color:' + foam + ';margin-bottom:' + (small ? 14 : 26) + 'px;', 'A heat is three waves. Your best two count.')
      const list = el(box, 'list', 'display:flex;flex-direction:' + (flat ? 'row' : 'column') + ';gap:' + (flat ? 8 : 2) + 'px;margin:0 0 ' + (flat ? 10 : 22) + 'px -14px;')
      breaks.forEach((b, i) => {
        const on = i === state.chosen, best = state.best[b.id]
        const row = el(list, 'break' + i, 'position:static;' + face + 'pointer-events:auto;cursor:pointer;text-align:left;border:0;border-radius:12px;padding:' + (flat ? '8px 14px' : '9px 14px') + ';min-height:44px;color:' + foam + ';background:' + (on ? '#f3f6f124' : 'transparent') + ';opacity:' + (on ? 1 : 0.78) + ';', undefined, 'break:' + i)
        const top = el(row, 'break' + i + 'top', 'display:flex;gap:12px;align-items:baseline;font-size:' + (flat ? 16 : small ? 19 : 23) + 'px;font-weight:' + (on ? 700 : 600) + ';' + soft)
        el(top, 'break' + i + 'name', '', b.name)
        el(top, 'break' + i + 'size', 'font-size:.72em;font-weight:500;color:' + glass + ';', b.size)
        if (best) el(top, 'break' + i + 'best', digits + 'font-size:.72em;font-weight:500;color:' + foam + ';margin-left:auto;padding-left:18px;', 'Best ' + points(best))
        if (on && !flat) el(row, 'break' + i + 'note', soft + 'font-size:15px;line-height:1.4;margin-top:2px;', b.note)
      })
      const row = el(box, 'go', 'display:flex;flex-wrap:wrap;align-items:center;')
      button(row, 'start', 'Paddle out', 'start', true)
      button(row, 'sound', state.sound ? 'Sound on' : 'Sound off', 'sound')
      button(row, 'fine', state.fine ? 'Best picture' : 'Faster picture', 'fine')
      tidy()
      scene = 'title'
    },
    ride(state) {
      turn++
      const small = phone(), edge = small ? 14 : 30
      el(root, 'dusk', 'position:absolute;left:0;right:0;top:0;height:24%;background:linear-gradient(180deg,#06222b73 0%,#06222b00 100%);')
      const left = el(root, 'heat', soft + 'position:absolute;top:' + edge + 'px;left:max(' + edge + 'px,env(safe-area-inset-left,0px));font-size:' + (small ? 14 : 17) + 'px;line-height:1.5;font-weight:600;')
      el(left, 'wave', '', 'Wave ' + state.wave + ' of ' + wavesInAHeat)
      if (state.need) el(left, 'need', digits + 'font-weight:500;', state.need)
      const right = el(root, 'now', soft + 'position:absolute;top:' + (edge - 6) + 'px;right:max(' + edge + 'px,env(safe-area-inset-right,0px));text-align:right;')
      if (state.riding) el(right, 'points', digits + 'font-size:' + (small ? 40 : 64) + 'px;line-height:1;font-weight:700;letter-spacing:-.04em;', points(state.score))
      const middle = el(root, 'middle', soft + 'position:absolute;left:0;right:0;bottom:' + (small ? (state.touch ? 150 : 22) : 46) + 'px;text-align:center;')
      if (state.tube > 0.25) el(middle, 'tube', digits + 'font-size:' + (small ? 44 : 76) + 'px;line-height:1;font-weight:700;letter-spacing:-.04em;margin-bottom:8px;', state.tube.toFixed(1) + ' s')
      for (const c of state.calls) el(middle, 'call' + c.id, digits + 'font-size:' + (small ? 20 : 28) + 'px;font-weight:700;line-height:1.35;opacity:' + Math.min(1, c.left * 2.5).toFixed(1) + ';', c.text)
      if (state.prompt) el(middle, 'prompt', 'font-size:' + (small ? 18 : 24) + 'px;font-weight:600;line-height:1.4;padding:0 20px;', state.prompt)
      if (state.meter !== undefined) {
        const bar = el(middle, 'meter', 'position:relative;height:8px;width:min(340px,70vw);margin:14px auto 0;border-radius:4px;background:#06222b88;overflow:hidden;')
        el(bar, 'full', 'position:absolute;inset:0;transform-origin:left;transform:scaleX(' + state.meter.toFixed(2) + ');background:' + (state.now ? coral : foam) + ';')
      }
      if (state.hint) el(root, 'hint', soft + 'position:absolute;left:' + edge + 'px;bottom:' + edge + 'px;font-size:14px;line-height:1.7;font-weight:500;white-space:pre-line;', state.hint)
      tidy()
      scene = 'ride'
    },
    scored(state) {
      turn++
      const small = phone()
      el(root, 'dusk', 'position:absolute;inset:0;background:linear-gradient(' + (small ? '0deg' : '65deg') + ',#06222bc4 0%,#06222b8c 32%,#06222b00 64%);')
      const box = el(root, 'scored', soft + 'position:absolute;left:max(' + (small ? 20 : 64) + 'px,env(safe-area-inset-left,0px));bottom:' + (small ? 20 : 54) + 'px;max-width:84vw;')
      el(box, 'why', 'font-size:' + (small ? 17 : 22) + 'px;font-weight:600;margin-bottom:6px;', state.why)
      el(box, 'got', digits + 'font-size:' + (small ? 76 : 'clamp(96px,13vw,170') + (small ? 'px' : 'px)') + ';font-weight:700;letter-spacing:-.055em;line-height:.9;margin-left:-4px;', points(state.score))
      el(box, 'moves', 'font-size:' + (small ? 15 : 18) + 'px;line-height:1.5;margin-top:14px;max-width:34em;', state.moves)
      el(box, 'judges', digits + 'font-size:15px;line-height:1.6;margin:4px 0 18px;', state.judges)
      button(box, 'next', state.next, 'next', true)
      tidy()
      scene = 'scored'
    },
    result(state) {
      turn++
      const small = phone()
      el(root, 'dusk', 'position:absolute;inset:0;background:linear-gradient(90deg,#06222bc4 0%,#06222b80 40%,#06222b10 75%);')
      const box = el(root, 'result', soft + 'position:absolute;left:max(' + (small ? 20 : 64) + 'px,env(safe-area-inset-left,0px));bottom:' + (small ? 18 : 54) + 'px;width:min(480px,88vw);')
      el(box, 'head', 'font-size:' + (small ? 36 : 60) + 'px;font-weight:700;letter-spacing:-.04em;line-height:1;margin-bottom:6px;', state.head)
      el(box, 'sub', 'font-size:' + (small ? 15 : 18) + 'px;line-height:1.5;margin-bottom:' + (small ? 12 : 22) + 'px;', state.sub)
      const table = el(box, 'table', digits + 'margin-bottom:' + (small ? 14 : 26) + 'px;')
      state.table.forEach((r, i) => {
        const row = el(table, 'row' + i, 'display:grid;grid-template-columns:1.6em 1fr auto auto auto;gap:14px;align-items:baseline;padding:9px 0;font-size:' + (small ? 16 : 19) + 'px;font-weight:' + (r.you ? 700 : 500) + ';' + (i ? 'border-top:1px solid #f3f6f133;' : ''))
        el(row, 'row' + i + 'p', '', String(i + 1))
        el(row, 'row' + i + 'n', '', r.name)
        el(row, 'row' + i + 'a', 'opacity:.8;font-weight:500;', points(r.waves[0] ?? 0))
        el(row, 'row' + i + 'b', 'opacity:.8;font-weight:500;', points(r.waves[1] ?? 0))
        el(row, 'row' + i + 't', 'min-width:3.2em;text-align:right;', points(r.total))
      })
      const row = el(box, 'again', 'display:flex;flex-wrap:wrap;')
      button(row, 'more', 'Surf again', 'start', true)
      button(row, 'home', 'Choose a break', 'home')
      tidy()
      scene = 'result'
    },
    /** White water over the lens, and the fade between two waves. */
    veil(amount, colour = '#eef4f2') {
      if (!hud.cover) {
        hud.cover = document.createElement('div')
        document.body.appendChild(hud.cover)
      }
      const css = 'position:absolute;inset:0;pointer-events:none;z-index:1;background:' + colour + ';opacity:' + amount.toFixed(2) + ';' + (amount < 0.01 ? 'display:none;' : '')
      if (hud.veiled !== css) hud.cover.style.cssText = hud.veiled = css
    },
    get scene() {
      return scene
    },
  }
  return hud
}
