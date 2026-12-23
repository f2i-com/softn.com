import { makePage } from '../../arcade/src/page.js'
import { routes } from './levels.js'

// White labels with black print, as they stick on every parcel. The only colours are those of the routes.
const face = 'font-family:Bahnschrift,"DIN Alternate","Roboto Condensed","Arial Narrow","Helvetica Neue",Arial,sans-serif;font-stretch:condensed;', ink = '#15181b', paper = 'background:#fff;color:' + ink + ';border-radius:5px;box-shadow:0 2px 3px #0005,0 14px 40px #0007;'
const star = 'M12 2.2l2.9 6.4 6.9.8-5.1 4.7 1.4 6.9L12 17.6 5.9 21l1.4-6.9L2.2 9.4l6.9-.8z'
/** The shapes of the routes, as on the parcels. */
const shapes = ['M12 4.5a7.5 7.5 0 1 0 .01 0z', 'M12 4.2L20.3 18.6H3.7z', 'M5.5 5.5h13v13h-13z', 'M9.3 4h5.4v5.3H20v5.4h-5.3V20H9.3v-5.3H4V9.3h5.3z', star], ask = 'M8.3 9.3a3.8 3.8 0 1 1 5.7 3.2c-1.3.8-2 1.4-2 2.9M12 18.7v.2'
export function makeDisplay(act) {
  const page = makePage('parcels', face + 'color:' + ink + ';font-size:17px;line-height:1.25;font-variant-numeric:tabular-nums;', act), { el, draw } = page
  const safe = (side, px) => side + ':max(' + px + 'px,env(safe-area-inset-' + side + ',0px));'
  const button = (parent, id, text, action, main, more = '') => el(parent, id, face + 'min-height:46px;padding:0 ' + (main ? 24 : 16) + 'px;font-size:' + (main ? 20 : 17) + 'px;border-radius:5px;' + (main ? 'background:' + ink + ';color:#fff;font-weight:700;' : 'background:#fff;color:' + ink + ';box-shadow:inset 0 0 0 1.5px ' + ink + ';') + more, text, action)
  const mark = (parent, id, route, size, more = '') => draw(parent, id, 'display:block;flex:none;width:' + size + 'px;height:' + size + 'px;border-radius:' + Math.round(size * 0.16) + 'px;background:' + (route < 0 ? '#c9c9c4' : routes[route].tone) + ';' + more, 24, 24, [route < 0 ? [ask, ink, 3] : [shapes[route], 'none', 0, '#fff']])
  const stars = (parent, id, count, size, grow) => {
    const row = el(parent, id, 'display:flex;gap:' + Math.round(size / 9) + 'px;flex:none;')
    for (let i = 0; i < 3; i++) draw(row, id + i, 'display:block;width:' + size + 'px;height:' + size + 'px;' + (grow ? 'transform:scale(' + grow(i) + ') rotate(' + (i - 1) * 7 + 'deg);' : ''), 24, 24, [[star, i < count ? ink : '#b9bdc0', 1.4, i < count ? ink : 'none']])
  }
  /** Bars as wide as the letters of a text say. */
  const bars = (parent, id, text, wide, high, more = '') => {
    let x = 0, path = ''
    for (const c of text.repeat(3)) for (const k of [0, 2, 4]) {
      const n = ((c.charCodeAt(0) >> k) & 3) + 1, gap = ((c.charCodeAt(0) >> (k + 1)) & 1) + 1.2
      if (x + n > 120) break
      path += 'M' + x.toFixed(1) + ' 0h' + n * 0.8 + 'v24h' + -n * 0.8 + 'z'
      x += n * 0.8 + gap
    }
    draw(parent, id, 'display:block;width:' + wide + 'px;height:' + high + 'px;' + more, 120, 24, [[path, 'none', 0, ink]]).setAttribute('preserveAspectRatio', 'none')
  }
  const icon = (parent, id, name, action, lines) => {
    const b = el(parent, id, 'width:46px;height:46px;padding:0;display:grid;place-items:center;border-radius:5px;background:#fff;box-shadow:0 2px 10px #0006;color:' + ink + ';', undefined, action)
    b.title = name
    b.setAttribute('aria-label', name)
    draw(b, id + 'x', 'width:25px;height:25px;display:block;', 24, 24, lines.map((d) => [d, ink, 2]))
  }
  const tools = (root, state, more) => {
    const box = el(root, 'tools', 'position:absolute;z-index:1;display:flex;gap:7px;' + safe('top', 12) + safe('right', 12))
    icon(box, 'sound', ['Sound is off', 'Sounds without music', 'Sounds and music'][state.sound], 'sound', state.sound ? ['M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z', state.sound === 2 ? 'M15 9a4 4 0 0 1 0 6M17.5 6.5a7.5 7.5 0 0 1 0 11' : 'M15 9a4 4 0 0 1 0 6'] : ['M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z', 'M15.5 9.5l5 5M20.5 9.5l-5 5'])
    icon(box, 'fine', state.fine ? 'Fine picture. Press for a faster one' : 'Faster picture. Press for a finer one', 'fine', state.fine ? ['M12 3.5l2.2 6.3 6.3 2.2-6.3 2.2L12 20.5l-2.2-6.3L3.5 12l6.3-2.2z'] : ['M13 3L6 13.5h5L10.5 21 18 10.5h-5.2z'])
    if (more) icon(box, 'pause', 'Pause', 'pause', ['M8.5 5v14M15.5 5v14'])
  }
  /** The roster: one line for each shift. */
  const roster = (parent, state, cols, high) => {
    const table = el(parent, 'roster', 'display:grid;grid-template-columns:repeat(' + cols + ',minmax(0,1fr));' + (cols > 1 ? 'grid-template-rows:repeat(5,auto);grid-auto-flow:column;' : '') + 'column-gap:22px;border-top:2px solid ' + ink + ';')
    state.list.forEach(({ name, hour, stars: count, best, night }, i) => {
      const now = state.next === i, row = el(table, 'row' + i, face + 'display:flex;align-items:center;gap:10px;width:100%;height:' + high + 'px;padding:0 8px;color:' + (now ? '#fff' : ink) + ';background:' + (now ? ink : 'none') + ';border-bottom:1px solid #15181b30;font-size:17px;', undefined, 'shift-' + i)
      el(row, 'row' + i + 'a', 'width:44px;flex:none;opacity:.75;', hour)
      el(row, 'row' + i + 'b', 'flex:1;min-width:0;font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;', name)
      if (night) el(row, 'row' + i + 'c', 'opacity:.8;', best ? best + ' parcels' : 'New')
      else {
        const line = el(row, 'row' + i + 'c', 'display:flex;gap:2px;')
        for (let k = 0; k < 3; k++) draw(line, 'row' + i + 's' + k, 'display:block;width:18px;height:18px;', 24, 24, [[star, now ? '#fff' : k < count ? ink : '#a9aeb2', 1.5, k < count ? (now ? '#fff' : ink) : 'none']])
      }
    })
  }
  return {
    page,
    title(state) {
      page.show((root) => {
        const { narrow, low } = page, wide = !narrow && !low, short = window.innerHeight < 780
        const sheet = el(root, 'sheet', paper + 'position:absolute;box-sizing:border-box;' + (narrow ? 'left:10px;right:10px;' + safe('bottom', 10) + 'padding:14px 16px 12px;' : low ? safe('left', 12) + 'top:50%;transform:translateY(-50%);width:min(66%,600px);padding:14px 16px 16px;' : safe('left', 36) + 'top:50%;transform:translateY(-50%);width:412px;padding:' + (short ? '20px 24px 14px' : '26px 28px 22px') + ';'))
        const head = el(sheet, 'head', 'display:flex;align-items:' + (low ? 'center' : 'flex-start') + ';justify-content:space-between;gap:12px;' + (low ? 'margin-bottom:12px;' : ''))
        el(head, 'name', 'font-size:' + (wide ? (short ? 54 : 64) : narrow ? 40 : 30) + 'px;font-weight:700;line-height:.88;letter-spacing:-.02em;' + (low ? 'white-space:nowrap;' : 'width:min-content;'), 'Parcel Express')
        if (low) button(head, 'play', state.start, 'shift-' + state.next, true)
        else bars(head, 'bars', 'PARCEL EXPRESS', wide ? 128 : 104, wide ? (short ? 66 : 80) : 56, 'margin-top:4px;')
        if (wide) el(sheet, 'what', 'margin:' + (short ? '12px 0 11px' : '18px 0 16px') + ';font-size:' + (short ? 17 : 18) + 'px;', 'A sorting centre at night. Turn the sorters, and send every parcel to the lorry with its colour and shape.')
        if (!low) {
          const row = el(sheet, 'routes', 'display:flex;justify-content:space-between;margin:' + (narrow ? '10px 0 12px' : short ? '0 0 13px' : '0 0 20px') + ';font-size:15px;')
          routes.forEach(({ name }, i) => {
            const one = el(row, 'route' + i, 'display:flex;flex-direction:column;align-items:center;gap:3px;')
            mark(one, 'route' + i + 'x', i, narrow || short ? 34 : 42)
            el(one, 'route' + i + 'y', '', name)
          })
          button(sheet, 'play', state.start, 'shift-' + state.next, true, 'width:100%;margin-bottom:' + (narrow || short ? 10 : 16) + 'px;')
        }
        roster(sheet, state, low ? 2 : 1, low || narrow ? 44 : short ? 33 : 38)
        tools(root, state)
      })
    },
    play(state) {
      page.show((root) => {
        const { narrow, low } = page, { shift } = state, small = narrow || low, m = Math.min(5, 1 + Math.floor(shift.streak / 5))
        // Points, and how many parcels in a row were right.
        const card = el(root, 'card', paper + 'position:absolute;display:flex;align-items:stretch;overflow:hidden;' + safe('left', 12) + safe('top', 12))
        const left = el(card, 'cardl', 'padding:' + (small ? '5px 12px 6px' : '9px 16px 10px') + ';min-width:' + (small ? 62 : 92) + 'px;')
        el(left, 'points', 'font-size:' + (small ? 27 : 42) + 'px;font-weight:700;line-height:1;', String(shift.points))
        if (shift.endless) {
          const row = el(left, 'misses', 'display:flex;gap:4px;margin-top:6px;')
          for (let i = 0; i < 3; i++) draw(row, 'miss' + i, 'display:block;width:18px;height:18px;', 24, 24, [['M5 5l14 14M19 5L5 19', i < shift.wrong ? '#d93a2b' : '#c3c7ca', 5]])
        } else el(left, 'count', 'font-size:' + (small ? 14 : 16) + 'px;margin-top:3px;white-space:nowrap;', shift.right + shift.wrong + ' of ' + shift.level.count)
        const right = el(card, 'cardr', 'display:flex;flex-direction:column;justify-content:center;align-items:center;gap:' + (small ? 3 : 6) + 'px;padding:0 ' + (small ? 9 : 13) + 'px;background:' + ink + ';color:#fff;')
        el(right, 'times', 'font-size:' + (small ? 21 : 30) + 'px;font-weight:700;line-height:1;transform:scale(' + state.beat + ');', '\u00d7' + m)
        const row = el(right, 'five', 'display:flex;gap:3px;')
        for (let i = 0; i < 5; i++) el(row, 'five' + i, 'width:' + (small ? 5 : 7) + 'px;height:' + (small ? 5 : 7) + 'px;background:' + (m === 5 || i < shift.streak % 5 ? '#fff' : '#ffffff40') + ';')
        // What comes next.
        const next = [...shift.waiting.flat(), ...shift.next].slice(0, narrow ? 4 : 6), strip = el(root, 'next', paper + 'position:absolute;display:flex;align-items:center;gap:' + (small ? 5 : 8) + 'px;padding:' + (small ? '6px 9px' : '8px 12px') + ';' + (narrow ? safe('left', 12) + 'top:calc(max(12px,env(safe-area-inset-top,0px)) + 62px);' : 'left:50%;transform:translateX(-50%);' + safe('top', 12)))
        el(strip, 'nextt', 'font-size:' + (small ? 14 : 16) + 'px;margin-right:2px;', next.length ? 'Next' : 'No more parcels')
        next.forEach((p, i) => {
          const size = (small ? 26 : 34) - (i ? 6 : 0), one = el(strip, 'next' + i, 'position:relative;flex:none;border-radius:6px;' + (p.hurry ? 'box-shadow:0 0 0 2px #fff,0 0 0 4px #d93a2b;margin:0 3px;' : ''))
          mark(one, 'next' + i + 'x', p.blank ? -1 : p.to, size)
          if (shift.hall.feeds.length > 1) el(one, 'next' + i + 'y', 'position:absolute;right:-4px;bottom:-5px;min-width:14px;height:14px;line-height:14px;font-size:12px;font-weight:700;text-align:center;border-radius:3px;background:' + ink + ';color:#fff;', String(p.from + 1))
        })
        // The numbers of the sorters, for those who play with keys.
        for (const { n, x, y, on } of state.tags) el(root, 'tag' + n, 'position:absolute;left:' + (x - 12) + 'px;top:' + (y - 12) + 'px;width:24px;height:24px;line-height:24px;text-align:center;font-size:17px;font-weight:700;border-radius:4px;background:' + (on ? '#ffd23c' : '#fff') + ';color:' + ink + ';box-shadow:0 1px 4px #0008;', String(n + 1))
        for (const { id, x, y, text, bad, shown, up } of state.pops) el(root, 'pop' + id, 'position:absolute;left:' + (x - 90) + 'px;width:180px;top:' + Math.round(y - 30 - up) + 'px;text-align:center;font-size:' + (small ? 18 : 23) + 'px;font-weight:700;color:' + (bad ? '#ffb3a8' : '#fff') + ';text-shadow:0 1px 2px #000c,0 0 10px #000b;white-space:nowrap;opacity:' + shown + ';', text)
        const held = shift.hall.held, hold = button(root, 'hold', '', 'hold', true, 'position:absolute;' + safe('bottom', small ? 12 : 22) + (narrow ? 'left:12px;right:12px;' : low ? safe('left', 12) : safe('right', 22)) + 'display:flex;align-items:center;justify-content:center;gap:10px;min-height:' + (small ? 48 : 54) + 'px;box-shadow:0 3px 16px #0008;' + (held ? 'background:#ffd23c;color:' + ink + ';' : 'background:#fff;color:' + ink + ';'))
        draw(hold, 'holdx', 'display:block;width:22px;height:22px;', 24, 24, [held ? ['M7 4l13 8-13 8z', ink, 1, ink] : ['M8 2.5h8L21.5 8v8L16 21.5H8L2.5 16V8z', 'none', 0, '#d93a2b']])
        el(hold, 'holdt', '', held ? 'Let the parcels come' : 'Stop the tunnels')
        if (state.keys && !small) el(hold, 'holdk', 'font-size:14px;font-weight:400;padding:2px 7px;border-radius:3px;box-shadow:inset 0 0 0 1px currentColor;', state.keys)
        if (state.word) el(root, 'word', paper + 'position:absolute;' + (narrow ? 'left:12px;right:12px;bottom:calc(max(12px,env(safe-area-inset-bottom,0px)) + 60px);' : safe(low ? 'right' : 'left', small ? 12 : 22) + safe('bottom', small ? 12 : 22) + 'max-width:' + (small ? '46%' : '25em') + ';') + 'box-sizing:border-box;padding:' + (small ? '9px 14px' : '13px 18px') + ';font-size:' + (small ? 16 : 19) + 'px;white-space:pre-line;opacity:' + state.word.shown + ';', state.word.text)
        tools(root, state, true)
      })
    },
    pause(state) {
      page.show((root) => {
        el(root, 'shade', 'position:absolute;inset:0;background:#0b0e1199;')
        const card = el(root, 'sheet', paper + 'position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:min(330px,calc(100% - 24px));box-sizing:border-box;padding:' + (page.low ? '14px 20px' : '22px 24px 24px') + ';')
        el(card, 'pname', 'font-size:32px;font-weight:700;line-height:1;', state.shift.level.name)
        el(card, 'pwhat', 'margin:8px 0 ' + (page.low ? 10 : 18) + 'px;', 'The belts wait for you.')
        const box = el(card, 'pbox', 'display:grid;gap:9px;')
        button(box, 'go', 'Go on', 'pause', true)
        button(box, 'again', 'Start this shift again', 'again')
        button(box, 'home', 'All shifts', 'home')
        tools(root, state)
      })
    },
    over(state) {
      page.show((root) => {
        const { narrow, low } = page, { shift, still, mine } = state, small = narrow || low, shown = (i) => still > 0.5 + i * 0.42
        const card = el(root, 'sheet', paper + 'position:absolute;box-sizing:border-box;' + (narrow ? 'left:12px;right:12px;' + safe('bottom', 12) + 'padding:18px 20px 20px;' : safe('right', low ? 14 : 44) + 'top:50%;transform:translateY(-50%);width:' + (low ? 380 : 392) + 'px;padding:' + (low ? '14px 20px' : '24px 28px 28px') + ';'))
        const head = el(card, 'ohead', 'display:flex;justify-content:space-between;gap:16px;align-items:flex-start;')
        el(head, 'oname', 'font-size:' + (small ? 28 : 38) + 'px;font-weight:700;line-height:.95;', shift.level.name)
        bars(head, 'obars', shift.level.name, small ? 80 : 104, small ? 32 : 46)
        if (!shift.endless) stars(el(card, 'ostars', 'margin:' + (low ? '8px 0 6px' : '18px 0 14px') + ';'), 'ostar', [0, 1, 2].filter((i) => i < shift.stars && shown(i)).length, low ? 40 : 62, (i) => (i < shift.stars && shown(i) ? Math.max(1, 1.7 - (still - 0.5 - i * 0.42) * 5).toFixed(2) : 1))
        else el(card, 'ostars', 'font-size:' + (low ? 40 : 60) + 'px;font-weight:700;line-height:1;margin:' + (low ? '8px 0' : '18px 0 12px') + ';', shift.right + (shift.right === 1 ? ' parcel' : ' parcels'))
        const table = el(card, 'olist', 'border-top:2px solid ' + ink + ';'), line = (id, name, value, strong) => {
          const row = el(table, id, 'display:flex;justify-content:space-between;gap:12px;padding:' + (low ? 3 : 7) + 'px 0;border-bottom:1px solid #15181b30;font-size:' + (low ? 16 : 18) + 'px;' + (strong ? 'font-weight:700;' : ''))
          el(row, id + 'a', '', name)
          el(row, id + 'b', '', value)
        }
        if (!shift.endless) line('l0', 'To the right lorry', shift.right + ' of ' + shift.level.count)
        if (shift.hurried) line('l1', 'Express in time', shift.hurried - shift.late - shift.astray + ' of ' + shift.hurried)
        line('l2', 'Most in a row', String(shift.longest))
        if (!low) line('l3', 'Cages without a mistake', String(shift.clean))
        line('l4', 'Points', shift.points + (mine.before && !low ? (mine.record ? ', your best' : ', best ' + mine.before) : ''), true)
        if (!low && mine.hint) el(card, 'ohint', 'margin-top:12px;', mine.hint)
        const row = el(card, 'orow', 'display:flex;flex-wrap:wrap;gap:9px;margin-top:' + (low ? 10 : 20) + 'px;')
        button(row, 'onext', mine.next, mine.go, true)
        if (mine.go !== 'again') button(row, 'oagain', 'Again', 'again')
        if (mine.go !== 'home') button(row, 'ohome', 'All shifts', 'home')
        tools(root, state)
      })
    },
  }
}
