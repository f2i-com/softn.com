import { makePage } from '../../arcade/src/page.js'
import { hold, keyOf } from './harbour.js'
import { brands } from './paint.js'
import { thousands } from './rules.js'
import { classes, medals, shifts } from './shifts.js'

// The colours of signal flags, and a stowage plan on white paper.
const navy = '#0d2036', blue = '#0b4ea2', yellow = '#ffce1f', red = '#d5232e', white = '#fbfbf6'
const face = 'font-family:"Avenir Next Condensed","Franklin Gothic Medium","Roboto Condensed","Arial Narrow",Arial,sans-serif;'
const area = (x, y, w, h, fill) => ['M' + x + ' ' + y + 'h' + w + 'v' + h + 'h-' + w + 'z', 'none', 0, fill]
/** The flags of the international code that spell the name of the game. Each is 30 by 24. */
const flags = {
  C: [area(0, 0, 30, 24, blue), area(0, 4.8, 30, 14.4, white), area(0, 9.6, 30, 4.8, red)],
  A: [area(0, 0, 14, 24, white), ['M14 0H30L23 12L30 24H14Z', 'none', 0, blue]],
  R: [area(0, 0, 30, 24, red), area(12, 0, 6, 24, yellow), area(0, 9, 30, 6, yellow)],
  G: [area(0, 0, 30, 24, yellow), area(5, 0, 5, 24, blue), area(15, 0, 5, 24, blue), area(25, 0, 5, 24, blue)],
  O: [area(0, 0, 30, 24, yellow), ['M0 0H30V24Z', 'none', 0, red]],
  D: [area(0, 0, 30, 24, yellow), area(0, 4.5, 30, 15, blue)],
  P: [area(0, 0, 30, 24, blue), area(9, 7, 12, 10, white)],
}
const medalTone = ['#f2b91d', '#c3ccd3', '#c4814a']
const time = (s) => {
  const n = Math.max(0, Math.ceil(s))
  return Math.floor(n / 60) + ':' + String(n % 60).padStart(2, '0')
}
export function makeDisplay(act) {
  const page = makePage('cargo', face + 'color:' + white + ';font-weight:500;line-height:1.25;', act), { el, draw } = page
  const button = (parent, id, text, action, main) => el(parent, id, face + 'min-height:46px;padding:' + (main ? '10px 30px' : '10px 16px') + ';font-size:' + (main ? 21 : 16) + 'px;font-weight:' + (main ? 700 : 500) + ';border-radius:3px;background:' + (main ? yellow : '#0d2036d9') + ';color:' + (main ? navy : white) + ';', text, action)
  const flag = (parent, name, letter, high, more = '') => draw(parent, name, 'display:block;width:' + high * 1.25 + 'px;height:' + high + 'px;' + more, 30, 24, flags[letter])
  /** The name in flags, on a line that sags. */
  const bunting = (parent, high) => {
    const row = el(parent, 'flags', 'display:flex;gap:' + high * 0.2 + 'px;margin-bottom:' + high * 0.35 + 'px;')
    ;[...'CARGO DROP'].forEach((letter, i) => {
      if (letter === ' ') el(row, 'flag' + i, 'width:' + high * 0.55 + 'px;')
      else flag(row, 'flag' + i, letter, high, 'transform:translateY(' + (high * 0.34 * (1 - ((i - 4.5) / 4.5) ** 2)).toFixed(1) + 'px) rotate(' + ((4.5 - i) * -1.1).toFixed(1) + 'deg);')
    })
  }
  const shade = (root, narrow) => el(root, 'shade', 'position:absolute;inset:0;background:linear-gradient(' + (narrow ? '0deg' : '90deg') + ',#081523f2 0%,#081523c8 ' + (narrow ? 46 : 30) + '%,#08152300 ' + (narrow ? 82 : 62) + '%);')
  const medal = (parent, name, which, size, dark) => draw(parent, name, 'display:block;width:' + size + 'px;height:' + size + 'px;flex:none;', 20, 20, which >= 0 ? [['M10 1.5a8.5 8.5 0 1 0 .01 0z', 'none', 0, medalTone[which]], ['M10 5a5 5 0 1 0 .01 0z', '#0d203666', 1.4, 'none']] : [['M10 2a8 8 0 1 0 .01 0z', dark ? '#0d203666' : '#fbfbf666', 1.4, 'none']])

  /** The ship cut across at its three bays, as the plan of the officer shows it. */
  function plan(parent, css, { stow, moves, next, clock }) {
    const cell = 13, high = 11, wide = cell * 5, gap = 13, lines = [], aim = moves[next], ahead = new Map()
    moves.slice(next).forEach((m, i) => m.to && ahead.set(keyOf(m.to), i))
    const out = aim?.from && !stow.hung ? keyOf(aim.from) : ''
    for (let bay = 0; bay < 3; bay++) {
      const x0 = 5 + bay * (wide + gap), y0 = 4 + high * 3
      lines.push(['M' + (x0 - 4) + ' ' + (y0 + 1.5) + 'h' + (wide + 8) + 'v5q-1 9 -14 9h-' + (wide - 20) + 'q-13 0 -14 -9z', 'none', 0, '#c9d3da'])
      for (let row = 0; row < 5; row++) for (let tier = 0; tier < hold.tiers; tier++) {
        const key = bay + ',' + row + ',' + tier, i = stow.taken.get(key), box = 'M' + (x0 + row * cell + 0.8) + ' ' + (y0 - (tier + 1) * high + 0.8) + 'h' + (cell - 1.6) + 'v' + (high - 1.6) + 'h-' + (cell - 1.6) + 'z', c = stow.cargo[i]
        const now = ahead.get(key) === 0 || key === out
        if (now) lines.push([box, navy, 1.6, Math.sin(clock * 6) > -0.2 ? yellow : c ? brands[c.brand].tone : white])
        else if (c) lines.push([box, 'none', 0, c.fixed ? '#8d9ba7' : c.kind === 'tank' ? '#c94a26' : brands[c.brand].tone])
        else if (ahead.has(key)) lines.push([box, '#7b8b99', 0.9, white])
        else lines.push(['M' + (x0 + row * cell + 5.5) + ' ' + (y0 - tier * high - 5.5) + 'h2', '#c3ccd3', 0.9, 'none'])
      }
    }
    draw(parent, 'plan', 'display:block;width:100%;height:auto;' + css, 3 * wide + 2 * gap + 10, 56, lines)
  }
  /** The load above its place, seen from the driver: a square on a square. */
  function sight(parent, size, crane, stow) {
    const n = stow.near, wide = 104, high = 74, lines = [['M52 37m-30.3 -12.2h60.6v24.4h-60.6z', white, 1.6, '#fbfbf61f'], ['M52 31v12M46 37h12', '#fbfbf699', 1, 'none']]
    if (n) {
      const o = crane.object, s = 10, far = Math.hypot(n.x - o.position.x, n.z - o.position.z), x = Math.max(-34, Math.min(34, (o.position.x - n.x) * s)), y = Math.max(-26, Math.min(26, (o.position.z - n.z) * s)), good = far < 0.12
      lines.push(['M' + (52 + x - 30.3).toFixed(1) + ' ' + (37 + y - 12.2).toFixed(1) + 'h60.6v24.4h-60.6z', good ? navy : yellow, 2.2, good ? yellow : '#ffce1f40'])
    }
    draw(parent, 'sight', 'display:block;width:' + size + 'px;height:' + (size * high) / wide + 'px;', wide, high, lines)
  }
  return {
    page,
    title(state) {
      page.show((root) => {
        const { narrow, low } = page, small = narrow || low
        shade(root, narrow)
        const box = el(root, 'title', 'position:absolute;left:max(' + (narrow ? 16 : 56) + 'px,env(safe-area-inset-left,0px));right:16px;bottom:' + (small ? 14 : 44) + 'px;')
        if (!low) bunting(box, narrow ? 22 : 34)
        el(box, 'name', 'font-size:' + (low ? '34px' : narrow ? '54px' : 'clamp(64px,7.4vw,108px)') + ';font-weight:700;line-height:.95;letter-spacing:-.015em;margin-bottom:' + (small ? 8 : 16) + 'px;', 'Cargo Drop')
        const list = el(box, 'list', 'width:' + (narrow ? '100%' : low ? '440px' : '470px') + ';max-width:100%;margin-bottom:' + (small ? 8 : 14) + 'px;border-radius:3px;overflow:hidden;')
        ;[...shifts, { id: 'raft', name: 'Rafts', about: 'Stack five boxes on a raft, then the next. Lose three and it is over.' }].forEach((s, i) => {
          const on = state.pick === i, best = state.best[s.id], row = el(list, 'pick' + i, face + 'display:grid;width:100%;grid-template-columns:auto 1fr auto;column-gap:12px;align-items:center;padding:' + (low ? '5px 12px' : '9px 14px') + ';min-height:' + (low ? 34 : 44) + 'px;background:' + (on ? white : '#0d2036c4') + ';color:' + (on ? navy : white) + ';', undefined, 'pick-' + i)
          row.setAttribute('aria-pressed', String(on))
          medal(row, 'pick' + i + 'm', best ? (best.medal ?? -1) : -1, small ? 16 : 20, on)
          el(row, 'pick' + i + 'n', 'font-size:' + (small ? 17 : 20) + 'px;font-weight:700;', s.name)
          el(row, 'pick' + i + 'b', 'font-size:' + (small ? 15 : 17) + 'px;font-variant-numeric:tabular-nums;', best ? thousands(best.pay) : '')
          if (on && !low) el(row, 'pick' + i + 'a', 'grid-column:2 / 4;font-size:' + (small ? 15 : 17) + 'px;margin-top:2px;', s.about)
        })
        const level = el(box, 'levels', 'display:flex;flex-wrap:wrap;gap:' + (small ? 6 : 8) + 'px;align-items:center;margin-bottom:' + (small ? 8 : 18) + 'px;')
        classes.forEach((c, i) => {
          const on = state.level === i
          el(level, 'level' + i, face + 'min-height:' + (low ? 36 : 44) + 'px;padding:6px 15px;font-size:16px;font-weight:' + (on ? 700 : 500) + ';border-radius:3px;background:' + (on ? white : '#0d2036c4') + ';color:' + (on ? navy : white) + ';', c.name, 'level-' + i).setAttribute('aria-pressed', String(on))
        })
        if (!small) el(level, 'levela', 'font-size:16px;margin-left:6px;', classes[state.level].about)
        const row = el(box, 'row', 'display:flex;flex-wrap:wrap;gap:8px;align-items:center;')
        button(row, 'play', 'Start the shift', 'play', true)
        button(row, 'sound', ['Sound off', 'Sound, no music', 'Sound and music'][state.sound], 'sound')
        button(row, 'fine', state.fine ? 'Best picture' : 'Faster picture', 'fine')
      })
    },
    play({ s, crane, stow, clock, hint, touch, toasts, below }) {
      page.show((root) => {
        const { narrow, low } = page, small = narrow || low, edge = small ? 10 : 24, ship = s.mode === 'ship', left = s.limit - s.time, late = ship && left < 45, m = s.moves[s.next]
        const at = 'max(' + edge + 'px,env(safe-area-inset-left,0px))', right = 'max(' + edge + 'px,env(safe-area-inset-right,0px))'
        // The paper: what the ship is, when it sails, and where the boxes go.
        const card = el(root, 'card', 'position:absolute;left:' + at + ';top:' + edge + 'px;width:' + (narrow ? 'calc(100% - ' + (edge * 2 + 28) + 'px)' : low ? '236px' : 'clamp(270px,25vw,350px)') + ';background:' + white + ';color:' + navy + ';border-radius:3px;padding:' + (small ? '8px 12px' : '13px 16px 12px') + ';box-shadow:0 6px 22px #04101c66;' + (narrow ? 'display:grid;grid-template-columns:1fr 44%;column-gap:12px;align-items:center;' : ''))
        const head = el(card, 'head', 'display:flex;align-items:center;gap:10px;')
        flag(head, 'flag', ship ? 'P' : 'G', small ? 18 : 24, 'flex:none;' + (late && Math.sin(clock * 7) > 0 ? 'opacity:.35;' : ''))
        el(head, 'when', 'font-size:' + (small ? 16 : 20) + 'px;font-weight:700;line-height:1.1;font-variant-numeric:tabular-nums;color:' + (late ? red : navy) + ';', ship ? shipOf(s) + ' sails in ' + time(left) : 'Raft ' + (s.round + 1) + ', ' + s.height + ' of 5')
        if (ship) plan(card, narrow ? 'grid-column:2;grid-row:1 / 3;' : 'margin:' + (small ? 6 : 11) + 'px 0 ' + (small ? 4 : 8) + 'px;', { stow, moves: s.moves, next: s.next, clock })
        else el(card, 'spare', 'font-size:' + (small ? 14 : 16) + 'px;' + (narrow ? 'grid-column:2;grid-row:1;' : 'margin-top:6px;'), s.spare + (s.spare === 1 ? ' box' : ' boxes') + ' left to lose')
        const text = !ship ? s.tower + (s.tower === 1 ? ' box' : ' boxes') + ' stacked' : !m ? 'All aboard' : (stow.hung ? (m.from ? 'Set it on the truck' : 'Set it at bay ' + (m.to.bay + 1)) : m.from ? 'Fetch the box from bay ' + (m.from.bay + 1) : 'Take the box from the truck') + ', ' + (s.next + 1) + ' of ' + s.moves.length
        el(card, 'todo', 'font-size:' + (small ? 14 : 17) + 'px;' + (narrow ? 'grid-column:1;' : ''), text)
        // Pay, and what has just been earned.
        const money = el(root, 'money', 'position:absolute;right:' + right + ';top:' + (narrow ? edge + 104 : edge) + 'px;text-align:right;text-shadow:0 1px 5px #04101ccc,0 0 14px #04101c80;')
        el(money, 'pay', 'font-size:' + (small ? 28 : 46) + 'px;font-weight:700;line-height:1;font-variant-numeric:tabular-nums;', thousands(s.pay))
        el(money, 'clean', 'font-size:' + (small ? 15 : 18) + 'px;color:' + yellow + ';', s.clean > 1 ? s.clean + ' clean moves' : '')
        toasts.slice(-2).forEach((t) => {
          const k = Math.min(1, t.age * 7, (t.long - t.age) * 4), tone = t.kind === 'bad' ? red : t.kind === 'good' ? yellow : white
          const note = el(root, 'toast' + t.id, 'position:absolute;left:50%;top:' + (narrow ? 222 : 92) + 'px;margin-top:' + (toasts.indexOf(t) - Math.max(0, toasts.length - 2)) * (small ? 50 : 76) + 'px;transform:translate(-50%,' + ((1 - k) * -14).toFixed(1) + 'px);opacity:' + k.toFixed(2) + ';background:' + tone + ';color:' + (t.kind === 'bad' ? white : navy) + ';padding:' + (small ? '6px 14px' : '9px 20px') + ';border-radius:3px;text-align:center;white-space:nowrap;')
          el(note, 'toast' + t.id + 't', 'font-size:' + (small ? 18 : 27) + 'px;font-weight:700;line-height:1.1;', t.text)
          if (t.more) el(note, 'toast' + t.id + 'm', 'font-size:' + (small ? 14 : 17) + 'px;', t.more)
        })
        // The instrument of the crane.
        const n = stow.near, gap = Math.max(0, n?.gap ?? below)
        const dial = el(root, 'dial', 'position:absolute;' + (touch ? 'left:50%;transform:translateX(-50%);' : 'right:' + right + ';') + (touch && low ? 'top:' + edge + 'px;' : 'bottom:' + (edge + (touch && narrow ? 152 : 0)) + 'px;') + 'display:flex;align-items:center;gap:' + (small ? 10 : 16) + 'px;background:#0d2036d9;border-radius:3px;padding:' + (small ? '6px 10px' : '10px 16px') + ';font-variant-numeric:tabular-nums;')
        sight(dial, small ? 84 : 128, crane, stow)
        const words = el(dial, 'words', 'width:' + (small ? 76 : 104) + 'px;')
        el(words, 'mass', 'font-size:' + (small ? 14 : 17) + 'px;', stow.hung ? stow.hung.mass + ' tonnes' : 'Empty')
        el(words, 'gap', 'font-size:' + (small ? 20 : 28) + 'px;font-weight:700;line-height:1.1;', gap.toFixed(1) + ' m')
        el(words, 'gapw', 'font-size:' + (small ? 13 : 15) + 'px;', n ? 'above it' : 'free below')
        if (hint) el(root, 'hint', 'position:absolute;' + (touch ? (narrow ? 'left:' + at + ';width:196px;top:' + (edge + 88) + 'px;' : 'left:calc(' + at + ' + 270px);right:160px;top:96px;') : low ? 'left:calc(' + at + ' + 272px);right:78px;max-width:350px;top:' + edge + 'px;' : small ? 'left:' + at + ';right:' + right + ';bottom:100px;' : 'left:' + at + ';bottom:' + (edge + 58) + 'px;max-width:390px;') + 'background:' + white + ';color:' + navy + ';border-radius:3px;padding:' + (small ? '8px 12px' : '12px 16px') + ';font-size:' + (low ? 13 : small ? 14 : 17) + 'px;line-height:' + (touch || low ? 1.35 : 1.5) + ';white-space:pre-line;', !low ? hint : touch ? hint.split('\n').pop() : hint.replace(/crane\n(\w)/, (_, c) => 'crane, ' + c.toLowerCase()))
        const row = el(root, 'tools', 'position:absolute;display:flex;gap:6px;' + (touch ? 'right:' + right + ';top:' + (narrow ? edge + 156 : edge + 56) + 'px;' : 'left:' + at + ';bottom:' + edge + 'px;'))
        for (const [id, label] of [['view', 'View'], ['home', 'Leave']]) el(row, id, face + 'min-height:44px;padding:8px 14px;font-size:15px;border-radius:3px;background:#0d2036d9;color:' + white + ';', label, id)
      })
    },
    over(state) {
      page.show((root) => {
        const { narrow, low } = page, small = narrow || low, { s, mine } = state, ship = s.mode === 'ship'
        shade(root, narrow)
        const box = el(root, 'over', 'position:absolute;left:max(' + (narrow ? 16 : 56) + 'px,env(safe-area-inset-left,0px));right:16px;bottom:' + (small ? 14 : 44) + 'px;')
        const left = s.moves.length - s.next
        el(box, 'overhead', 'font-size:' + (small ? 22 : 32) + 'px;font-weight:700;line-height:1.1;', ship ? (s.end === 'done' ? shipOf(s) + ' sails with everything aboard' : shipOf(s) + ' sails, and ' + left + (left === 1 ? ' box is' : ' boxes are') + ' left behind') : s.tower + (s.tower === 1 ? ' box' : ' boxes') + ' stacked, ' + s.round + (s.round === 1 ? ' raft' : ' rafts') + ' filled')
        const row1 = el(box, 'sum', 'display:flex;align-items:center;gap:' + (small ? 12 : 20) + 'px;margin:' + (small ? 4 : 10) + 'px 0;')
        el(row1, 'overpay', 'font-size:' + (low ? 48 : small ? 60 : 104) + 'px;font-weight:700;line-height:1;letter-spacing:-.015em;font-variant-numeric:tabular-nums;', thousands(s.pay))
        if (ship && mine.medal >= 0) medal(row1, 'overmedal', mine.medal, small ? 40 : 66)
        const lines = [['Boxes in place', String(s.placed)], ['Longest clean run', String(s.best)], ...(s.over ?? []).map(([k, v]) => [k, (v < 0 ? '\u2212' : '+') + thousands(Math.abs(v))]), ...(s.lost ? [['Lost', String(s.lost)]] : [])]
        if (ship && mine.next) lines.push([medals[mine.next.medal] + ' from', thousands(mine.next.pay)])
        const list = el(box, 'sums', 'width:' + (narrow ? '100%' : '360px') + ';max-width:100%;background:' + white + ';color:' + navy + ';border-radius:3px;padding:' + (small ? '8px 12px' : '12px 18px') + ';margin-bottom:' + (small ? 10 : 18) + 'px;box-sizing:border-box;' + (low ? 'display:grid;grid-template-columns:1fr 1fr;column-gap:20px;width:460px;' : ''))
        lines.forEach(([k, v], i) => {
          const line = el(list, 'sum' + i, 'display:flex;justify-content:space-between;gap:12px;font-size:' + (small ? 15 : 18) + 'px;padding:' + (small ? 1 : 2) + 'px 0;')
          el(line, 'sum' + i + 'k', '', k)
          el(line, 'sum' + i + 'v', 'font-weight:700;font-variant-numeric:tabular-nums;', v)
        })
        const row = el(box, 'row', 'display:flex;flex-wrap:wrap;gap:8px;align-items:center;')
        const on = ship && s.end === 'done' && s.shift < shifts.length - 1
        button(row, 'play', on ? 'Next shift' : 'Once more', on ? 'next' : 'play', true)
        if (on) button(row, 'again', 'Once more', 'play')
        button(row, 'home', 'Leave', 'home')
        if (mine.record) el(row, 'record', 'font-size:' + (small ? 16 : 20) + 'px;color:' + yellow + ';margin-left:6px;', 'Your best pay so far')
      })
    },
  }
}
const shipOf = (s) => shifts[s.shift].ship
