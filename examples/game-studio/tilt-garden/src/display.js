import { clock, gap } from '../../arcade/src/keys.js'
import { makePage } from '../../arcade/src/page.js'
import { marbles } from './looks.js'
import { medals } from './play.js'

// Strips of paper that hang side by side, one for each garden, in the colour of its season.
const face = 'font-family:Optima,Candara,"Gill Sans","Gill Sans Nova","Noto Sans",Calibri,sans-serif;', shade = 'text-shadow:0 1px 3px #0009,0 0 18px #0007;'
export const papers = ['#b8466f', '#a33a63', '#2f7d5b', '#286b4e', '#c2611c', '#a94f14', '#3c5f95', '#2b4474']
const beads = ['#ffd873,#d9930f 55%,#6b3f00', '#ffffff,#a9b7c6 55%,#4b5868', '#f3b98b,#a85a2a 55%,#4c2208']
/** A glass bead in the metal of a medal, or an empty ring. */
const bead = (medal, size) => 'width:' + size + 'px;height:' + size + 'px;border-radius:50%;box-sizing:border-box;flex:none;' + (medal >= 0 ? 'background:radial-gradient(circle at 34% 28%,' + beads[medal] + ');box-shadow:0 1px 3px #0006;' : 'border:1.5px solid #ffffff8c;')
const lantern = 'M12 2.5v2M5 9.5l7-5 7 5zM7.5 9.5h9v6h-9zM6 15.5h12M12 15.5v5M8 21h8'
export function makeDisplay(act) {
  const page = makePage('garden', face + 'color:#fff;font-weight:500;line-height:1.25;font-variant-numeric:lining-nums;', act), { el, draw } = page
  const button = (parent, id, text, action, main) => el(parent, id, face + 'min-height:46px;padding:' + (main ? '10px 32px' : '10px 18px') + ';font-size:' + (main ? 21 : 17) + 'px;border-radius:3px;' + (main ? 'background:#fff;color:#2c2130;font-weight:700;box-shadow:0 3px 14px #0007;' : 'background:#241b22c9;color:#fff;box-shadow:inset 0 0 0 1px #ffffff40;'), text, action)
  const petals = (parent, id, found, size) => {
    const row = el(parent, id, 'display:flex;gap:2px;')
    found.forEach((on, i) => draw(row, id + i, 'width:' + size + 'px;height:' + size + 'px;display:block;', 24, 24, [[[0, 1, 2, 3, 4].map((k) => {
      const at = (a, r) => (12 + r * Math.sin(a)).toFixed(1) + ' ' + (12 - r * Math.cos(a)).toFixed(1), a = k * 1.2566
      return 'M12 12C' + at(a - 0.75, 9) + ' ' + at(a - 0.4, 12) + ' ' + at(a, 10) + 'C' + at(a + 0.4, 12) + ' ' + at(a + 0.75, 9) + ' 12 12'
    }).join(''), on ? 'none' : '#ffffff8c', on ? 0 : 1.4, on ? '#ffd3e2' : 'none']]))
  }
  const strips = (parent, state, wide, cols) => {
    const row = el(parent, 'strips', 'display:grid;grid-template-columns:repeat(' + cols + ',' + wide + ');gap:' + (page.narrow ? '7px' : 'clamp(6px,.9vw,14px)') + ';')
    state.gardens.forEach(({ name, medal, best, found }, i) => {
      const s = el(row, 'strip' + i, 'display:flex;flex-direction:column;box-sizing:border-box;width:100%;text-align:left;color:#fff;border-radius:2px;background:linear-gradient(#ffffff1f,#fff0 30%,#0002),' + papers[i] + ';padding:' + (page.narrow ? '8px 8px 9px' : page.low ? '8px 10px' : '13px 13px 14px') + ';height:' + (page.narrow ? 104 : page.low ? 106 : 172) + 'px;box-shadow:0 6px 18px #0008,inset 0 0 0 1px #ffffff2e;' + (state.next === i ? 'outline:2px solid #fff;outline-offset:2px;' : ''), undefined, 'garden-' + i)
      el(s, 'strip' + i + 'a', 'font-size:' + (page.narrow || page.low ? 13 : 16) + 'px;opacity:.8;', String(i + 1))
      el(s, 'strip' + i + 'b', 'font-size:' + (page.narrow ? 14 : page.low ? 14 : 'clamp(15px,1.45vw,20px)') + (page.narrow || page.low ? 'px' : '') + ';font-weight:700;line-height:1.12;flex:1;margin-top:2px;', name)
      if (found.length) petals(s, 'strip' + i + 'f', found, page.narrow || page.low ? 13 : 17)
      const end = el(s, 'strip' + i + 'c', 'display:flex;align-items:center;gap:7px;margin-top:5px;font-size:' + (page.narrow || page.low ? 13 : 15) + 'px;font-variant-numeric:lining-nums tabular-nums;')
      el(end, 'strip' + i + 'd', bead(medal, page.narrow || page.low ? 13 : 17))
      el(end, 'strip' + i + 'e', best ? '' : 'opacity:.75;', best ? clock(best) : 'New')
    })
  }
  const dots = (parent, state) => {
    const box = el(parent, 'marbles', 'display:flex;gap:' + (page.narrow ? 5 : 8) + 'px;align-items:center;')
    marbles.forEach(({ name, inner, outer, at }, i) => {
      const open = state.points >= at
      if (!open && marbles[i - 1]?.at > state.points) return
      const b = el(box, 'marble' + i, 'width:44px;height:44px;padding:0;background:none;display:grid;place-items:center;border-radius:50%;' + (state.kind === i ? 'box-shadow:0 0 0 2px #fff;' : ''), undefined, open ? 'marble-' + i : 'locked')
      b.title = open ? name : 'At ' + at + ' points'
      b.setAttribute('aria-label', b.title)
      el(b, 'marble' + i + 'x', 'width:32px;height:32px;border-radius:50%;' + (open ? 'background:radial-gradient(circle at 35% 26%,#fff 0 9%,#fff0 20%),conic-gradient(from 40deg,' + inner + ',' + outer + ',' + inner + ',' + outer + ',' + inner + ');box-shadow:inset 0 -4px 9px #0005,0 2px 5px #0008;' : 'border:2px dashed #ffffff88;box-sizing:border-box;'))
    })
    const next = marbles.find((m) => m.at > state.points)
    if (next && !page.narrow) el(box, 'marblenext', 'font-size:15px;opacity:.9;margin-left:4px;max-width:12em;' + shade, 'Next marble in ' + (next.at - state.points) + (next.at - state.points === 1 ? ' point' : ' points'))
  }
  const icon = (parent, id, name, action, lines) => {
    const b = el(parent, id, 'width:46px;height:46px;padding:0;display:grid;place-items:center;border-radius:50%;background:#241b22b8;color:#fff;', undefined, action)
    b.title = name
    b.setAttribute('aria-label', name)
    draw(b, id + 'x', 'width:24px;height:24px;display:block;', 24, 24, lines.map((d) => [d, '#fff', 1.9]))
  }
  const tools = (root, state, more) => {
    const box = el(root, 'tools', 'position:absolute;top:max(12px,env(safe-area-inset-top,0px));right:max(12px,env(safe-area-inset-right,0px));display:flex;gap:8px;')
    if (more) {
      icon(box, 'again', 'Start again', 'again', ['M5 12a7 7 0 1 0 2.2-5.1', 'M7.6 2.8v4.4h4.4'])
      icon(box, 'home', 'All gardens', 'home', ['M4 5h4v14H4z', 'M10 5h4v14h-4z', 'M16 5h4v14h-4z'])
    }
    icon(box, 'sound', ['Sound is off', 'Sounds without music', 'Sounds and music'][state.sound], 'sound', state.sound ? ['M4 9.5v5h3.5L12 18.5v-13L7.500 9.5z', state.sound === 2 ? 'M15 9a4 4 0 0 1 0 6M17.500 6.500a7.500 7.500 0 0 1 0 11' : 'M15 9a4 4 0 0 1 0 6'] : ['M4 9.5v5h3.5L12 18.5v-13L7.500 9.5z', 'M15.500 9.500l5 5M20.500 9.500l-5 5'])
    icon(box, 'fine', state.fine ? 'Fine picture. Press for a faster one' : 'Faster picture. Press for a finer one', 'fine', state.fine ? ['M12 3.500l2.200 6.300 6.300 2.200-6.300 2.200L12 20.500l-2.200-6.300L3.500 12l6.300-2.200z'] : ['M13 3L6 13.500h5L10.500 21 18 10.500h-5.200z'])
  }
  return {
    page,
    title(state) {
      page.show((root) => {
        const { narrow, low } = page
        el(root, 'shade', 'position:absolute;inset:0;background:linear-gradient(0deg,#120c10ee 0%,#120c1099 ' + (narrow ? 46 : 30) + '%,#120c1000 ' + (narrow ? 72 : 56) + '%),linear-gradient(180deg,#120c10a8,#120c1000 26%);')
        const top = el(root, 'top', 'position:absolute;left:max(' + (narrow ? 16 : 44) + 'px,env(safe-area-inset-left,0px));top:' + (low ? 10 : narrow ? 18 : 30) + 'px;right:' + (narrow ? 120 : 200) + 'px;')
        el(top, 'name', 'font-size:' + (low ? '38px' : narrow ? '44px' : 'clamp(56px,6.4vw,92px)') + ';font-weight:400;line-height:.95;letter-spacing:-.01em;' + shade, 'Tilt Garden')
        if (!low && !narrow) el(top, 'what', 'font-size:19px;margin-top:8px;max-width:24em;' + shade, 'Lean the tray and roll a glass marble through a year of small gardens.')
        const box = el(root, 'low', 'position:absolute;left:max(' + (narrow ? 12 : 44) + 'px,env(safe-area-inset-left,0px));right:max(' + (narrow ? 12 : 44) + 'px,env(safe-area-inset-right,0px));bottom:max(' + (narrow || low ? 12 : 30) + 'px,env(safe-area-inset-bottom,0px));')
        const bar = el(box, 'bar', 'display:flex;flex-wrap:wrap;align-items:center;gap:10px ' + (narrow ? 8 : 14) + 'px;margin-bottom:' + (narrow || low ? 12 : 20) + 'px;')
        button(bar, 'play', state.next ? 'Play garden ' + (state.next + 1) : 'Play', 'garden-' + state.next, true)
        button(bar, 'year', 'The whole year' + (state.year && !narrow ? ', ' + clock(state.year) : ''), 'year')
        dots(bar, state)
        strips(box, state, 'minmax(0,1fr)', narrow ? 4 : 8)
        tools(root, state)
      })
    },
    play(state) {
      page.show((root) => {
        const { narrow, low } = page, { board, play } = state, small = narrow || low
        el(root, 'dim', 'position:absolute;left:0;top:0;width:' + (small ? 230 : 330) + 'px;height:' + (small ? 190 : 260) + 'px;background:radial-gradient(farthest-side at 0 0,#120c10a0,#120c1000);')
        const top = el(root, 'where', 'position:absolute;left:max(14px,env(safe-area-inset-left,0px));top:max(12px,env(safe-area-inset-top,0px));' + shade)
        el(top, 'clock', 'font-size:' + (small ? 30 : 44) + 'px;line-height:1;font-variant-numeric:lining-nums tabular-nums;', clock(play.time))
        const aim = el(top, 'aim', 'display:flex;align-items:center;gap:7px;font-size:' + (small ? 14 : 17) + 'px;margin-top:5px;font-variant-numeric:lining-nums tabular-nums;'), now = play.time ? board.times.findIndex((t) => play.time <= t) : 0
        el(aim, 'aimb', bead(now, small ? 13 : 16))
        el(aim, 'aimt', '', now < 0 ? 'No hurry now' : medals[now] + ' until ' + clock(board.times[now]).slice(0, -3))
        const row = el(top, 'lit', 'display:flex;gap:' + (small ? 2 : 4) + 'px;margin:7px 0 0 -3px;align-items:center;')
        if (board.lanterns) play.lit.forEach((on, i) => draw(row, 'lit' + i, 'width:' + (small ? 24 : 30) + 'px;height:' + (small ? 24 : 30) + 'px;display:block;' + (on ? 'filter:drop-shadow(0 0 6px #ffae3c);' : ''), 24, 24, [[lantern, on ? '#ffe0a0' : '#ffffffb8', 1.5, on ? '#ff9a2e' : 'none']]))
        else board.bowls.forEach((_, i) => el(row, 'full' + i, 'width:' + (small ? 18 : 22) + 'px;height:' + (small ? 18 : 22) + 'px;border-radius:50%;box-sizing:border-box;margin:3px;border:2px solid #fff;' + (play.lit[i] ? 'background:#fff;' : '')))
        if (play.found.length) petals(top, 'found', play.found, small ? 18 : 22)
        if (state.year) el(top, 'sum', 'font-size:' + (small ? 14 : 17) + 'px;margin-top:6px;', 'Garden ' + (state.at + 1) + ' of 8, ' + clock(state.year.sum + play.time) + ' in all')
        tools(root, state, true)
        if (state.word) el(root, 'word', 'position:absolute;left:12px;right:12px;margin:0 auto;width:fit-content;bottom:' + (small ? 16 : 26) + 'px;max-width:34em;box-sizing:border-box;text-align:center;white-space:pre-line;padding:11px 22px;background:#241b22d6;border-radius:3px;font-size:' + (small ? 15 : 18) + 'px;opacity:' + state.word.shown + ';', state.word.text)
        const { hold } = state
        if (hold) {
          el(root, 'ring', 'position:absolute;width:' + hold.r * 2 + 'px;height:' + hold.r * 2 + 'px;left:' + (hold.x - hold.r) + 'px;top:' + (hold.y - hold.r) + 'px;border-radius:50%;box-sizing:border-box;border:2px solid #ffffff80;background:#0002;')
          el(root, 'knob', 'position:absolute;width:44px;height:44px;left:' + Math.round(hold.x + hold.dx * hold.r - 22) + 'px;top:' + Math.round(hold.y + hold.dz * hold.r - 22) + 'px;border-radius:50%;background:#ffffffd0;box-shadow:0 2px 8px #0008;')
        }
      })
    },
    over(state) {
      page.show((root) => {
        const { narrow, low } = page, { board, at, mine, points } = state, small = narrow || low
        const card = el(root, 'card', 'position:absolute;' + (narrow ? 'left:12px;right:12px;bottom:max(12px,env(safe-area-inset-bottom,0px));' : 'right:max(' + (low ? 14 : 56) + 'px,env(safe-area-inset-right,0px));top:50%;transform:translateY(-50%);width:' + (low ? 330 : 372) + 'px;') + 'box-sizing:border-box;padding:' + (low ? '14px 20px 16px' : '24px 28px 28px') + ';border-radius:3px;background:linear-gradient(#ffffff1c,#fff0 40%,#0002),' + papers[at] + ';box-shadow:0 16px 50px #000a,inset 0 0 0 1px #ffffff30;')
        el(card, 'cardname', 'font-size:' + (small ? 20 : 25) + 'px;font-weight:700;', board.name)
        const line = el(card, 'cardline', 'display:flex;align-items:center;gap:14px;margin:' + (low ? '6px 0' : '14px 0 8px') + ';')
        el(line, 'cardbead', bead(mine.medal, low ? 34 : 50))
        const words = el(line, 'cardwords', '')
        el(words, 'cardtime', 'font-size:' + (low ? 34 : 48) + 'px;line-height:1;font-variant-numeric:lining-nums tabular-nums;', clock(mine.time))
        el(words, 'cardmedal', 'font-size:16px;margin-top:4px;', (mine.medal >= 0 ? medals[mine.medal] : 'Bronze is ' + clock(board.times[2]).slice(0, -3)) + (mine.before ? ', ' + gap(mine.time - mine.before) : ''))
        if (mine.found.length) petals(card, 'cardfound', mine.found, small ? 22 : 28)
        const next = board.times[mine.medal < 0 ? 2 : mine.medal - 1], more = [mine.record && mine.before ? 'Your best time in this garden.' : '', mine.lost ? 'The marble got lost ' + (mine.lost === 1 ? 'once.' : mine.lost + ' times.') : '', next && mine.medal > 0 ? medals[mine.medal - 1] + ' is ' + clock(next).slice(0, -3) + '.' : '', mine.marble ? 'You have won a new marble: ' + mine.marble + '.' : ''].filter(Boolean)
        if (more.length) el(card, 'cardmore', 'font-size:16px;margin-top:' + (low ? 5 : 12) + 'px;white-space:pre-line;', more.join('\n'))
        if (state.year) el(card, 'cardyear', 'font-size:17px;font-weight:700;margin-top:10px;', (state.year.done ? 'The whole year in ' : 'The year so far: ') + clock(state.year.sum) + (state.year.record ? ', your best' : ''))
        const row = el(card, 'cardrow', 'display:flex;flex-wrap:wrap;gap:10px;margin-top:' + (low ? 12 : 22) + 'px;')
        button(row, 'next', state.year?.done || at === 7 ? 'All gardens' : 'Next garden', state.year?.done || at === 7 ? 'home' : 'next', true)
        if (!state.year) button(row, 'again', 'Again', 'again')
        if (at !== 7 && !state.year?.done) button(row, 'home', 'All gardens', 'home')
        if (points !== undefined && !low) el(card, 'cardpoints', 'font-size:15px;opacity:.85;margin-top:14px;', points + (points === 1 ? ' point' : ' points') + ' from medals and blossoms')
        tools(root, state)
      })
    },
  }
}
