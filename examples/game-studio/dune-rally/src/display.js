import { clock, gap } from '../../arcade/src/keys.js'
import { makePage } from '../../arcade/src/page.js'
import { classes, medals } from './rivals.js'

// A road book: white sheets, black ink, and the yellow of the arrow signs beside the road.
const ink = '#14181a', sheet = '#fbfbf9', sign = '#f4c51d', loss = '#d63a1e', win = '#12805a', dim = '#5d6568'
const din = 'font-family:Bahnschrift,"DIN Condensed","DIN Alternate","Roboto Condensed","Arial Narrow",system-ui,sans-serif;font-stretch:75%;'
const soft = 'text-shadow:0 1px 3px #0009,0 0 18px #0006;'
const metal = ['#d9a514', '#9aa6ad', '#b9713a']

/** The road of a bend as a road book draws it: in at the bottom, out where it leads. */
export function bendPath({ side, grade, angle }) {
  if (!side) return { road: 'M5 39 H15 C22 39 23 26 29 26 L33 39 H44', head: '' }
  const r = 4 + grade * 2.6, a = Math.min(2.9, Math.max(0.45, angle)), points = [[0, 16], [0, 0]]
  for (let k = 1; k <= 8; k++) {
    const t = (a * k) / 8
    points.push([-side * r * (1 - Math.cos(t)), -r * Math.sin(t)])
  }
  const [x, y] = points[points.length - 1], dx = -side * Math.sin(a), dy = -Math.cos(a)
  points.push([x + dx * 9, y + dy * 9])
  // Fit it into the square.
  const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]), size = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)), s = Math.min(1.25, 32 / size)
  const ox = 24 - ((Math.max(...xs) + Math.min(...xs)) / 2) * s, oy = 24 - ((Math.max(...ys) + Math.min(...ys)) / 2) * s, at = points.map(([p, q]) => [ox + p * s, oy + q * s])
  const [ex, ey] = at[at.length - 1], f = (v) => v.toFixed(1)
  return { road: 'M' + at.map(([p, q]) => f(p) + ' ' + f(q)).join(' L'), head: 'M' + [[ex + dx * 7, ey + dy * 7], [ex - dy * 5, ey + dx * 5], [ex + dy * 5, ey - dx * 5]].map(([p, q]) => f(p) + ' ' + f(q)).join(' L') + ' Z' }
}
export const callOf = (n) => (n.more === 'jump' ? 'Jump' : (n.grade === 1 ? 'Hairpin ' + (n.side > 0 ? 'left' : 'right') : (n.side > 0 ? 'Left ' : 'Right ') + n.grade))
/** The whole stage as a line. */
function mapPath(route, size) {
  const x0 = Math.min(...route.x), x1 = Math.max(...route.x), z0 = Math.min(...route.z), z1 = Math.max(...route.z), s = (size - 10) / Math.max(x1 - x0, z1 - z0), ox = (size - (x1 - x0) * s) / 2, oz = (size - (z1 - z0) * s) / 2, at = []
  for (let i = 0; i < route.count; i += 5) at.push((ox + (route.x[i] - x0) * s).toFixed(1) + ' ' + (oz + (route.z[i] - z0) * s).toFixed(1))
  return { line: 'M' + at.join(' L'), start: at[0].split(' ').map(Number) }
}

export function makeDisplay(act, routes) {
  const page = makePage('rally', din + 'color:#fff;font-weight:600;line-height:1.2;', act), { el, draw } = page, maps = routes.map((r) => mapPath(r, 96))
  const button = (parent, id, text, action, main) => el(parent, id, din + 'min-height:46px;padding:' + (main ? '11px 26px' : '11px 16px') + ';border-radius:4px;font-size:' + (main ? 22 : 18) + 'px;font-weight:' + (main ? 700 : 600) + ';background:' + (main ? sign : '#14181acc') + ';color:' + (main ? ink : '#fff') + ';', text, action)
  const left = () => (page.narrow ? 16 : 56) + 'px'
  function tulip(parent, id, size, note, tone = ink) {
    const { road, head } = note.path
    draw(parent, id, 'display:block;width:' + size + 'px;height:' + size + 'px;flex:none;', 48, 48, head ? [[road, tone, 4.4], [head, tone, 1, tone]] : [[road, tone, 4.4]])
  }
  const medal = (parent, id, i, text) => {
    const box = el(parent, id, 'display:flex;align-items:center;gap:6px;')
    el(box, id + 'm', 'width:13px;height:13px;border-radius:50%;background:' + metal[i] + ';box-shadow:inset 0 0 0 2px #0002;')
    el(box, id + 't', '', text ?? medals[i][0])
  }
  return {
    page,
    title(state) {
      page.show((root) => {
        const { narrow, low } = page
        el(root, 'shade', 'position:absolute;inset:0;background:linear-gradient(' + (narrow ? '0deg' : '20deg') + ',#0a0f12e0 0%,#0a0f1299 34%,#0a0f1200 70%);')
        const box = el(root, 'title', 'position:absolute;left:max(' + left() + ',env(safe-area-inset-left,0px));right:16px;bottom:' + (narrow || low ? 16 : 48) + 'px;')
        el(box, 'name', soft + 'font-size:' + (low ? '54px' : narrow ? '74px' : 'clamp(96px,13vw,190px)') + ';font-weight:700;letter-spacing:-.02em;line-height:.8;margin:0 0 ' + (low ? 10 : 22) + 'px -4px;', 'Dune Rally')
        const book = el(box, 'book', 'display:flex;flex-wrap:nowrap;width:' + (narrow ? '100%' : 'min(760px,100%)') + ';background:' + sheet + ';color:' + ink + ';border-radius:4px;overflow:hidden;margin-bottom:14px;')
        routes.forEach((r, i) => {
          const on = i === state.chosen, best = state.best[r.id], page_ = el(book, 'stage' + i, 'display:flex;flex-direction:' + (narrow ? 'column' : 'row') + ';align-items:' + (narrow ? 'flex-start' : 'center') + ';gap:' + (narrow ? 4 : 12) + 'px;flex:1 1 0;min-width:0;padding:' + (low ? '6px 10px' : '12px 14px') + ';color:' + ink + ';background:' + (on ? sign : 'transparent') + ';border-left:' + (i ? '1px solid #14181a26' : '0') + ';border-radius:0;', undefined, 'stage:' + i)
          if (!low) draw(page_, 'map' + i, 'display:block;width:' + (narrow ? 54 : 74) + 'px;height:' + (narrow ? 54 : 74) + 'px;flex:none;', 96, 96, [[maps[i].line, ink, 5], ['M' + maps[i].start.join(' ') + ' h.01', on ? sheet : sign, 13], ['M' + maps[i].start.join(' ') + ' h.01', ink, 6]])
          const text = el(page_, 'text' + i, 'min-width:0;')
          el(text, 'stage' + i + 'n', 'font-size:' + (narrow ? 18 : 24) + 'px;font-weight:700;line-height:1.05;', r.name)
          el(text, 'stage' + i + 'l', 'font-size:' + (narrow ? 14 : 16) + 'px;font-weight:600;margin-top:3px;', (r.long / 1000).toFixed(1) + ' km, ' + r.sky)
          if (best) medalLine(text, i, best)
          else el(text, 'stage' + i + 'b', 'font-size:' + (narrow ? 14 : 16) + 'px;font-weight:600;color:' + (on ? ink : dim) + ';margin-top:2px;', 'No time yet')
        })
        const row = el(box, 'row', 'display:flex;flex-wrap:wrap;gap:8px;')
        button(row, 'rally', 'Start the rally', 'rally', true)
        button(row, 'stage', narrow ? 'One stage' : 'Drive ' + routes[state.chosen].name + ' only', 'stage')
        button(row, 'class', 'Rivals: ' + classes[state.level].name, 'class')
        button(row, 'sound', state.sound ? 'Sound on' : 'Sound off', 'sound')
        button(row, 'fine', state.fine ? 'Best picture' : 'Faster picture', 'fine')
        function medalLine(text, i, best) {
          const line = el(text, 'stage' + i + 'b', 'display:flex;align-items:center;gap:6px;font-size:' + (narrow ? 14 : 16) + 'px;font-weight:700;margin-top:2px;font-variant-numeric:tabular-nums;'), m = state.medals[i]
          if (m >= 0) el(line, 'stage' + i + 'm', 'width:12px;height:12px;border-radius:50%;background:' + metal[m] + ';box-shadow:0 0 0 1.5px #14181a;')
          el(line, 'stage' + i + 't', '', clock(best))
        }
      })
    },
    drive(state) {
      page.show((root) => {
        const { narrow, low } = page, small = narrow || low, edge = small ? 12 : 28
        const at = el(root, 'time', soft + 'position:absolute;left:max(' + edge + 'px,env(safe-area-inset-left,0px));top:' + edge + 'px;')
        el(at, 'where', 'font-size:' + (small ? 15 : 19) + 'px;', state.where)
        el(at, 'clock', 'font-variant-numeric:tabular-nums;font-size:' + (small ? 38 : 62) + 'px;font-weight:700;line-height:1;', clock(state.time))
        if (state.split) el(at, 'split', 'display:inline-block;margin-top:6px;padding:3px 9px;border-radius:3px;text-shadow:none;font-variant-numeric:tabular-nums;font-size:' + (small ? 17 : 24) + 'px;font-weight:700;background:' + (state.split.gap <= 0 ? win : loss) + ';', gap(state.split.gap) + ' ' + state.split.to)
        // The road book: what comes next, and what comes after that.
        const [now, then] = state.notes
        if (now) {
          const book = el(root, 'notes', 'position:absolute;top:' + edge + 'px;left:' + (narrow ? 'auto' : '50%') + ';right:' + (narrow ? edge + 'px' : 'auto') + ';transform:' + (narrow ? 'none' : 'translateX(-50%)') + ';display:flex;align-items:stretch;color:' + ink + ';border-radius:4px;overflow:hidden;')
          const box = el(book, 'now', 'display:flex;align-items:center;gap:' + (small ? 6 : 12) + 'px;padding:' + (small ? '4px 10px 4px 6px' : '8px 18px 8px 10px') + ';background:' + (now.note.grade === 1 || now.note.grade === 2 || !now.note.side ? sign : sheet) + ';')
          tulip(box, 'nowpath', small ? 46 : 76, now.note)
          const text = el(box, 'nowtext', '')
          el(text, 'nowcall', 'font-size:' + (small ? 21 : 34) + 'px;font-weight:700;line-height:1;white-space:nowrap;', callOf(now.note))
          el(text, 'nowmore', 'font-size:' + (small ? 14 : 18) + 'px;margin-top:3px;font-variant-numeric:tabular-nums;white-space:nowrap;', (now.far > 0 ? now.far + ' m' : 'Now') + (now.note.more && now.note.side ? ', ' + now.note.more : ''))
          if (then && !small) {
            const next = el(book, 'then', 'display:flex;align-items:center;gap:6px;padding:8px 14px 8px 8px;background:#e4e6e4;')
            tulip(next, 'thenpath', 50, then.note)
            el(next, 'thencall', 'font-size:20px;font-weight:700;white-space:nowrap;', callOf(then.note))
          }
        }
        // Speed, gear and revs.
        const dial = el(root, 'dial', soft + 'position:absolute;right:max(' + (edge + (small ? 8 : 24)) + 'px,env(safe-area-inset-right,0px));bottom:' + (state.touch ? (narrow ? 146 : 190) : narrow ? edge + 54 : edge) + 'px;text-align:right;')
        const top = el(dial, 'speedrow', 'display:flex;align-items:baseline;justify-content:flex-end;gap:' + (small ? 6 : 10) + 'px;')
        el(top, 'speed', 'font-variant-numeric:tabular-nums;font-size:' + (small ? 52 : 104) + 'px;font-weight:700;line-height:.85;letter-spacing:-.02em;', String(state.speed))
        el(top, 'unit', 'font-size:' + (small ? 15 : 20) + 'px;', 'km/h')
        const revs = el(dial, 'revs', 'display:flex;gap:3px;justify-content:flex-end;align-items:flex-end;margin-top:' + (small ? 6 : 12) + 'px;')
        for (let i = 0; i < 12; i++) el(revs, 'rev' + i, 'width:' + (small ? 8 : 15) + 'px;height:' + (small ? 7 : 9) + 'px;background:' + (i / 12 < state.revs ? (i > 9 ? '#ff5a36' : i > 7 ? sign : '#fff') : '#ffffff38') + ';')
        el(revs, 'gear', 'font-size:' + (small ? 18 : 26) + 'px;font-weight:700;line-height:.8;min-width:1.1em;', state.gear)
        // How far it is, with the splits and the ghost.
        if (!low) {
          const way = el(root, 'way', 'position:absolute;right:max(' + edge + 'px,env(safe-area-inset-right,0px));top:' + (narrow ? 130 : edge + 6) + 'px;bottom:' + (narrow ? 330 : 190) + 'px;width:6px;background:#0a0f1288;border-radius:3px;')
          el(way, 'done', 'position:absolute;left:0;right:0;bottom:0;border-radius:3px;background:#fff;height:' + (state.done * 100).toFixed(1) + '%;')
          state.splits.forEach((s, i) => el(way, 'mark' + i, 'position:absolute;left:-4px;right:-4px;height:2px;background:#fff;bottom:' + (s * 100).toFixed(1) + '%;'))
          if (state.ghost !== undefined) el(way, 'ghost', 'position:absolute;left:-5px;width:16px;height:4px;border-radius:2px;background:#8fe6ff;bottom:' + (state.ghost * 100).toFixed(1) + '%;')
        }
        if (state.call) el(root, 'call', soft + 'position:absolute;left:0;right:0;top:' + (small ? 30 : 34) + '%;text-align:center;font-size:' + (state.call.length < 4 ? (small ? 110 : 190) : small ? 28 : 42) + 'px;font-weight:700;line-height:1;', state.call)
        if (state.hint) el(root, 'hint', 'padding:10px 14px;border-radius:4px;background:#14181ab8;position:absolute;left:max(' + edge + 'px,env(safe-area-inset-left,0px));bottom:' + (edge + (narrow ? 150 : 58)) + 'px;font-size:' + (narrow ? 15 : 18) + 'px;line-height:1.5;white-space:pre-line;', state.hint)
        const row = el(root, 'tools', 'position:absolute;left:max(' + edge + 'px,env(safe-area-inset-left,0px));' + (state.touch ? 'top:' + (small ? 112 : 170) + 'px;' : 'bottom:' + edge + 'px;') + 'display:flex;gap:6px;')
        for (const [id, text] of [['reset', 'Back to the road'], ['view', 'View'], ['home', 'Leave']]) el(row, id, din + 'min-height:44px;padding:8px 12px;border-radius:4px;font-size:16px;font-weight:600;background:#14181a99;color:#fff;', state.touch && id === 'reset' ? 'Reset' : text, id)
      })
    },
    result(state) {
      page.show((root) => {
        const { narrow, low } = page, small = narrow || low
        el(root, 'shade', 'position:absolute;inset:0;background:linear-gradient(' + (narrow ? '0deg' : '90deg') + ',#0a0f12d0 0%,#0a0f1280 42%,#0a0f1200 72%);')
        const box = el(root, 'result', 'position:absolute;left:max(' + left() + ',env(safe-area-inset-left,0px));bottom:' + (small ? 14 : 44) + 'px;width:min(540px,calc(100vw - 32px));max-height:calc(100vh - 28px);')
        el(box, 'head', soft + 'font-size:' + (low ? 30 : small ? 42 : 76) + 'px;font-weight:700;line-height:.9;letter-spacing:-.01em;', state.head)
        el(box, 'sub', soft + 'font-size:' + (small ? 16 : 21) + 'px;margin:' + (small ? '6px 0 8px' : '10px 0 16px') + ';', state.sub)
        const table = el(box, 'table', 'background:' + sheet + ';color:' + ink + ';border-radius:4px;overflow:hidden;margin-bottom:12px;font-variant-numeric:tabular-nums;')
        const rows = low ? state.table.filter((r) => r.you || r.place < 4) : state.table
        rows.forEach((r, i) => {
          const row = el(table, 'row' + i, 'display:grid;grid-template-columns:1.7em 1fr auto 5.2em;gap:10px;align-items:baseline;padding:' + (small ? '4px 12px' : '6px 16px') + ';font-size:' + (small ? 17 : 20) + 'px;font-weight:' + (r.you ? 700 : 600) + ';background:' + (r.you ? sign : 'transparent') + ';' + (i ? 'border-top:1px solid #14181a1f;' : ''))
          el(row, 'row' + i + 'p', '', String(r.place))
          el(row, 'row' + i + 'n', '', r.name)
          el(row, 'row' + i + 't', '', clock(r.time))
          el(row, 'row' + i + 'g', 'text-align:right;color:' + (r.you ? ink : dim) + ';', r.place === 1 ? '' : gap(r.gap))
        })
        if (state.medal >= 0 && !low) medal(el(box, 'medal', soft + 'font-size:19px;margin-bottom:12px;'), 'won', state.medal, medals[state.medal][0] + ' time')
        const row = el(box, 'row', 'display:flex;flex-wrap:wrap;gap:8px;')
        state.buttons.forEach(([text, action], i) => button(row, 'go' + i, text, action, !i))
      })
    },
  }
}
