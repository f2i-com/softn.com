import { makePage } from '../../arcade/src/page.js'
import { umbrellas } from './umbrellas.js'

// The board of a station: letters on flaps that fall over. Everything else is paint on its steel case.
const face = 'font-family:"Arial Narrow","Helvetica Neue Condensed","Roboto Condensed","Liberation Sans Narrow","Helvetica Neue",Arial,sans-serif;font-stretch:condensed;'
const cream = '#f6eed9', steel = '#26343f', red = '#c5352a', brass = '#e2ab3f', flap = (top, foot) => 'background:linear-gradient(' + top + ' 0,' + top + ' 49%,#05070a 49%,#05070a 52%,' + foot + ' 52%,' + foot + ' 100%);'
const plain = flap('#1a2027', '#12171c'), warm = flap('#d23c2f', '#b52f25'), plate = 'background:' + steel + ';box-shadow:inset 0 0 0 1px #ffffff1c,inset 0 1px 0 #ffffff30,0 10px 34px #0a122480;border-radius:8px;'
const star = 'M12 2.2l2.9 6.4 6.9.8-5.1 4.7 1.4 6.9L12 17.6 5.9 21l1.4-6.9L2.2 9.4l6.9-.8z', sun = 'M12 7.6a4.4 4.4 0 1 0 .01 0zM12 2v2.6M12 19.4V22M2 12h2.6M19.4 12H22M4.9 4.9l1.9 1.9M17.2 17.2l1.9 1.9M4.9 19.1l1.9-1.9M17.2 6.8l1.9-1.9'
const roof = 'M2.5 13C3 7 7 3.6 12 3.6S21 7 21.5 13c-1.6-1.5-3.2-1.5-4.75 0-1.55-1.5-3.2-1.5-4.75 0-1.55-1.5-3.2-1.5-4.75 0C5.7 11.5 4.1 11.5 2.5 13z', stick = 'M12 3.6V2.2M12 13v6.3a2.1 2.1 0 0 0 4.2 0'
export const minutes = (s) => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0')
export function makeDisplay(act, tick) {
  const page = makePage('skyport', face + 'color:' + cream + ';font-size:18px;line-height:1.25;font-variant-numeric:tabular-nums;', act), { el, draw } = page, turns = new Map()
  let now = 0
  const safe = (side, px) => side + ':max(' + px + 'px,env(safe-area-inset-' + side + ',0px));'
  /** A flap that falls over when its text changes. `wait` is how long it takes until then. */
  const fall = (parent, id, text, high, css, { wait = 0, back = plain, first = '' } = {}) => {
    let t = turns.get(id)
    if (!t) turns.set(id, (t = { from: first, to: first, at: -9 }))
    if (t.to !== text) Object.assign(t, { from: t.to, to: text, at: now + wait, told: false })
    const k = (now - t.at) / 0.17, early = k < 0.5, squeeze = k < 0 || k >= 1 ? 1 : Math.abs(1 - 2 * k)
    if (k >= 0 && !t.told) {
      t.told = true
      tick()
    }
    const box = el(parent, id, 'position:relative;overflow:hidden;border-radius:' + Math.max(2, Math.round(high * 0.08)) + 'px;height:' + high + 'px;line-height:' + high + 'px;' + back + css)
    el(box, id + 't', 'position:relative;white-space:nowrap;transform:scaleY(' + squeeze.toFixed(2) + ');', early ? t.from : t.to)
    return box
  }
  const digits = (parent, id, text, high, back) => {
    const row = el(parent, id, 'display:flex;gap:' + Math.max(1, Math.round(high * 0.05)) + 'px;align-items:center;')
    ;[...text].forEach((c, i) => {
      if (c === ':' || c === '.') el(row, id + i, 'font-size:' + high * 0.7 + 'px;line-height:1;font-weight:700;', c)
      else fall(row, id + i, c, high, 'width:' + Math.round(high * 0.62) + 'px;font-size:' + Math.round(high * 0.8) + 'px;font-weight:700;text-align:center;', { back })
    })
  }
  const button = (parent, id, text, action, main, more = '') => el(parent, id, face + 'min-height:46px;padding:0 ' + (main ? 22 : 16) + 'px;font-size:' + (main ? 21 : 18) + 'px;font-weight:' + (main ? 700 : 400) + ';border-radius:5px;' + (main ? 'background:' + red + ';color:#fff;' : 'background:#ffffff14;color:' + cream + ';') + more, text, action)
  const stars = (parent, id, count, size, grow) => {
    const row = el(parent, id, 'display:flex;gap:' + Math.round(size / 9) + 'px;flex:none;')
    for (let i = 0; i < 3; i++) draw(row, id + i, 'display:block;width:' + size + 'px;height:' + size + 'px;' + (grow ? 'transform:scale(' + grow(i) + ') rotate(' + (i - 1) * 7 + 'deg);' : ''), 24, 24, [[star, i < count ? brass : '#ffffff50', 1.4, i < count ? brass : 'none']])
  }
  const tokens = (parent, id, got, size) => {
    const row = el(parent, id, 'display:flex;gap:' + Math.round(size / 8) + 'px;flex:none;')
    got.forEach((on, i) => draw(row, id + i, 'display:block;width:' + size + 'px;height:' + size + 'px;', 24, 24, [[sun, on ? brass : '#ffffff4a', 2, on ? brass : 'none']]))
  }
  const icon = (parent, id, name, action, lines) => {
    const b = el(parent, id, 'width:46px;height:46px;padding:0;display:grid;place-items:center;' + plate + 'color:' + cream + ';', undefined, action)
    b.title = name
    b.setAttribute('aria-label', name)
    draw(b, id + 'x', 'width:25px;height:25px;display:block;', 24, 24, lines.map((d) => [d, cream, 2]))
  }
  const tools = (root, state, more) => {
    const box = el(root, 'tools', 'position:absolute;z-index:1;display:flex;gap:7px;' + safe('top', 12) + safe('right', 12))
    icon(box, 'sound', ['Sound is off', 'Sounds without music', 'Sounds and music'][state.sound], 'sound', state.sound ? ['M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z', state.sound === 2 ? 'M15 9a4 4 0 0 1 0 6M17.5 6.5a7.5 7.5 0 0 1 0 11' : 'M15 9a4 4 0 0 1 0 6'] : ['M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z', 'M15.5 9.5l5 5M20.5 9.5l-5 5'])
    icon(box, 'fine', state.fine ? 'Fine picture. Press for a faster one' : 'Faster picture. Press for a finer one', 'fine', state.fine ? ['M12 3.5l2.2 6.3 6.3 2.2-6.3 2.2L12 20.5l-2.2-6.3L3.5 12l6.3-2.2z'] : ['M13 3L6 13.5h5L10.5 21 18 10.5h-5z'])
    if (more) icon(box, 'pause', 'Pause', 'pause', ['M8.5 5v14M15.5 5v14'])
  }
  /** The name of the game, one letter on each flap. They run through the alphabet when the board is new. */
  const title = (parent, high, age) => {
    const row = el(parent, 'name', 'display:flex;gap:' + Math.max(2, Math.round(high * 0.055)) + 'px;')
    row.setAttribute('aria-label', 'Skyport')
    ;[...'SKYPORT'].forEach((c, i) => {
      const left = 0.35 + i * 0.16 - age, step = Math.floor(age / 0.09), run = left > 0, k = run ? Math.abs(1 - 2 * ((age / 0.09) % 1)) : 1
      if (run && step !== title.step && i === 6) {
        title.step = step
        tick()
      }
      const box = el(row, 'name' + i, 'overflow:hidden;border-radius:' + Math.round(high * 0.07) + 'px;width:' + Math.round(high * 0.72) + 'px;height:' + high + 'px;line-height:' + Math.round(high * 1.03) + 'px;font-size:' + Math.round(high * 0.88) + 'px;font-weight:700;text-align:center;' + (run ? plain : warm))
      el(box, 'name' + i + 't', 'transform:scaleY(' + Math.max(0.1, k).toFixed(2) + ');', run ? String.fromCharCode(65 + ((step * 7 + i * 5) % 26)) : c)
    })
  }
  const shelf = (parent, state, size) => {
    const have = state.tokens, row = el(parent, 'shelf', 'display:flex;align-items:center;justify-content:space-between;')
    umbrellas.forEach(({ name, colour, tokens: need }, i) => {
      const open = have >= need, on = state.umbrella === i, b = el(row, 'umb' + i, 'width:' + size + 'px;height:' + size + 'px;padding:0;display:grid;place-items:center;border-radius:5px;background:' + (on ? '#ffffff26' : 'none') + ';color:' + cream + ';' + (open ? '' : 'cursor:default;'), undefined, open ? 'umbrella-' + i : 'locked-' + i)
      b.title = open ? name + ' umbrella' : name + ' umbrella, for ' + need + ' tokens'
      b.setAttribute('aria-label', b.title)
      if (open) draw(b, 'umb' + i + 'x', 'display:block;width:' + (size - 12) + 'px;height:' + (size - 12) + 'px;', 24, 24, [[stick, '#b98d5a', 1.6], [roof, colour === '#1c1f24' ? '#ffffff70' : 'none', 0.8, colour]])
      else {
        draw(b, 'umb' + i + 'x', 'display:block;grid-area:1/1;opacity:.3;width:' + (size - 12) + 'px;height:' + (size - 12) + 'px;', 24, 24, [[stick, '#ffffff', 1.4], [roof, '#ffffff', 1.4]])
        el(b, 'umb' + i + 'n', 'grid-area:1/1;font-size:16px;font-weight:700;', String(need))
      }
    })
  }
  const roster = (parent, state, high, cols) => {
    const table = el(parent, 'roster', 'display:grid;gap:3px ' + (cols > 1 ? 10 : 0) + 'px;grid-template-columns:repeat(' + cols + ',minmax(0,1fr));' + (cols > 1 ? 'grid-template-rows:repeat(4,auto);grid-auto-flow:column;' : ''))
    state.list.forEach(({ name, hour, stars: count, coins }, i) => {
      const next = state.next === i, wait = 0.25 + i * 0.07, back = next ? warm : plain, size = Math.round(high * 0.56), tight = cols > 1 ? 0.72 : 1, room = Math.round(high * 0.24 * tight * tight)
      const row = el(table, 'row' + i, face + 'display:flex;gap:3px;width:100%;padding:0;background:none;color:' + cream + ';font-size:' + size + 'px;', undefined, 'stage-' + i)
      row.setAttribute('aria-label', name + ', ' + hour + ', ' + count + ' of 3 stars, ' + coins + ' of 3 tokens')
      fall(row, 'row' + i + 'a', hour, high, 'width:' + Math.round(high * (cols > 1 ? 1.42 : 1.6)) + 'px;flex:none;text-align:center;', { wait, back })
      fall(row, 'row' + i + 'b', name, high, 'flex:1;min-width:0;padding-left:' + Math.round(high * 0.3 * tight) + 'px;font-weight:700;text-align:left;', { wait: wait + 0.05, back })
      const c = el(row, 'row' + i + 'c', 'display:flex;align-items:center;gap:' + room + 'px;padding:0 ' + room + 'px;border-radius:3px;height:' + high + 'px;' + back)
      stars(c, 'row' + i + 's', count, Math.round(high * 0.5 * tight))
      tokens(c, 'row' + i + 'k', [0, 1, 2].map((k) => k < coins), Math.round(high * 0.44 * tight))
    })
  }
  return {
    page,
    clock(t) {
      now = t
    },
    title(state) {
      page.show((root) => {
        const { narrow, low } = page, wide = !narrow && !low, tall = window.innerHeight, high = low ? 32 : narrow ? 34 : tall < 700 ? 34 : 39
        const board = el(root, 'board', plate + 'position:absolute;box-sizing:border-box;display:flex;flex-direction:column;' + (narrow ? 'left:8px;right:8px;' + safe('bottom', 8) + 'padding:12px;gap:10px;' : low ? safe('left', 10) + 'top:50%;transform:translateY(-50%);width:min(560px,66vw);padding:10px 12px;gap:8px;' : safe('left', 34) + 'top:50%;transform:translateY(-50%);width:470px;padding:22px 24px 20px;gap:' + (tall < 700 ? 11 : 16) + 'px;'))
        const head = el(board, 'head', 'display:flex;align-items:center;justify-content:space-between;gap:12px;')
        title(head, low ? 40 : narrow ? Math.min(62, Math.floor((window.innerWidth - 60) / 5.6)) : 76, state.age)
        if (low) button(head, 'play', state.start, 'stage-' + state.next, true, 'white-space:nowrap;')
        if (wide) el(board, 'what', 'line-height:1.35;', 'A harbour above the clouds. Carry the mail to every airship before it casts off.')
        roster(board, state, high, low ? 2 : 1)
        if (!low) {
          button(board, 'play', state.start, 'stage-' + state.next, true, 'width:100%;min-height:50px;')
          shelf(board, state, narrow ? 38 : 46)
          if (wide && tall > 640) el(board, 'shelft', 'font-size:16px;opacity:.85;', state.note ?? state.tokens + ' of 24 tokens. They are for umbrellas in other colours.')
        }
        tools(root, state)
      })
    },
    play(state) {
      page.show((root) => {
        const { narrow, low } = page, small = narrow || low, { run, left, reach } = state, late = left < 10.5
        // When the ship leaves, and which stars are still to be had.
        const card = el(root, 'card', plate + 'position:absolute;display:flex;align-items:center;gap:' + (small ? 8 : 14) + 'px;padding:' + (small ? '6px 9px' : '9px 13px') + ';' + safe('top', 12) + (small ? safe('left', 12) : 'left:50%;transform:translateX(-50%);'))
        if (!small) el(card, 'cardt', 'font-size:18px;line-height:1.1;width:52px;', 'Casts off in')
        digits(card, 'time', minutes(Math.max(0, Math.ceil(left))), small ? 34 : 46, late ? warm : plain)
        const side = el(card, 'cards', 'display:grid;gap:' + (small ? 3 : 5) + 'px;justify-items:center;')
        stars(side, 'reach', reach, small ? 16 : 21)
        tokens(side, 'got', run.got, small ? 14 : 18)
        for (const { id, x, y, text, shown, up } of state.pops) el(root, 'pop' + id, 'position:absolute;left:' + (x - 110) + 'px;width:220px;top:' + Math.round(y - up) + 'px;text-align:center;font-size:' + (small ? 19 : 23) + 'px;font-weight:700;text-shadow:0 1px 3px #0b1524,0 0 14px #0b1524b0;opacity:' + shown + ';', text)
        if (state.word) {
          const box = el(root, 'word', plate + 'position:absolute;box-sizing:border-box;padding:' + (small ? '9px 13px' : '13px 19px') + ';font-size:' + (small ? 17 : 20) + 'px;opacity:' + state.word.shown + ';' + (narrow ? 'left:12px;right:12px;' + 'top:calc(max(12px,env(safe-area-inset-top,0px)) + 62px);' : low ? 'left:50%;transform:translateX(-50%);max-width:44vw;' + safe('top', 12) : 'left:50%;transform:translateX(-50%);max-width:560px;' + safe('bottom', 30)))
          el(box, 'wordt', 'text-align:' + (small ? 'left' : 'center') + ';', state.word.text)
        }
        if (state.touch) {
          // Left thumb: to and fro. Right thumb: jump.
          const { hold } = state, size = small ? 74 : 92, ring = 'position:absolute;border-radius:50%;box-sizing:border-box;border:2px solid ' + cream + 'b0;background:#0b152460;display:grid;place-items:center;'
          const pad = el(root, 'pads', 'position:absolute;' + safe('left', 20) + safe('bottom', 24) + 'width:' + size * 1.9 + 'px;height:' + size + 'px;border-radius:' + size + 'px;box-sizing:border-box;border:2px solid ' + cream + 'b0;background:#0b152460;')
          el(pad, 'knob', 'position:absolute;top:6px;left:' + (size * 0.45 + 6 + hold.x * size * 0.42) + 'px;width:' + (size - 16) + 'px;height:' + (size - 16) + 'px;border-radius:50%;background:' + cream + (hold.x ? 'e0' : '90') + ';')
          draw(pad, 'padx', 'position:absolute;inset:0;width:100%;height:100%;', 190, 100, [['M22 50l12-12M22 50l12 12M168 50l-12-12M168 50l-12 12', cream, 5]])
          draw(el(root, 'jump', ring + safe('right', 24) + safe('bottom', 24) + 'width:' + size * 1.1 + 'px;height:' + size * 1.1 + 'px;' + (hold.up ? 'background:' + cream + '60;' : '')), 'jumpx', 'width:52%;height:52%;display:block;', 24, 24, [['M12 20V5M5.5 11.5L12 5l6.5 6.5', cream, 3]])
        }
        tools(root, state, true)
      })
    },
    pause(state) {
      page.show((root) => {
        el(root, 'shade', 'position:absolute;inset:0;background:#0a122480;')
        const card = el(root, 'board', plate + 'position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:min(340px,calc(100% - 24px));box-sizing:border-box;padding:' + (page.low ? '14px 18px' : '22px 24px 24px') + ';')
        el(card, 'pname', 'font-size:32px;font-weight:700;line-height:1;', state.stage.name)
        el(card, 'pwhat', 'margin:8px 0 ' + (page.low ? 10 : 18) + 'px;', state.stage.about + '.')
        const box = el(card, 'pbox', 'display:grid;gap:9px;')
        button(box, 'go', 'Go on', 'pause', true)
        button(box, 'again', 'Start this stage again', 'again')
        button(box, 'home', 'All stages', 'home')
        tools(root, state)
      })
    },
    over(state) {
      page.show((root) => {
        const { narrow, low } = page, { still, mine, run, stage } = state, small = narrow || low, shown = (i) => still > 0.9 + i * 0.36
        const card = el(root, 'board', plate + 'position:absolute;box-sizing:border-box;' + (narrow ? 'left:10px;right:10px;' + safe('bottom', 10) + 'padding:16px 18px 18px;' : safe('left', low ? 12 : 44) + 'top:50%;transform:translateY(-50%);width:' + (low ? 340 : 400) + 'px;padding:' + (low ? '12px 16px' : '24px 26px 26px') + ';'))
        el(card, 'oname', 'font-size:' + (small ? 27 : 36) + 'px;font-weight:700;line-height:1;', mine.lost ? 'The ship has left' : stage.name)
        el(card, 'owhat', 'margin:' + (low ? 5 : 8) + 'px 0 ' + (low ? 8 : 16) + 'px;', mine.lost ? 'The mail for this one stays here. Another ship leaves right away.' : 'On board with ' + mine.left + (mine.left === 1 ? ' second' : ' seconds') + ' to spare.')
        if (!mine.lost) {
          const row = el(card, 'orow1', 'display:flex;align-items:center;justify-content:space-between;margin-bottom:' + (low ? 8 : 16) + 'px;'), count = [0, 1, 2].filter((i) => i < mine.stars && shown(i)).length
          digits(row, 'otime', mine.time, low ? 36 : 46)
          stars(row, 'ostar', count, low ? 34 : 46, (i) => (i < mine.stars && shown(i) ? 1 + 0.6 * Math.max(0, 1 - (still - 0.9 - i * 0.36) * 6) : 1).toFixed(2))
          const table = el(card, 'olist', 'border-top:1px solid #ffffff40;'), line = (id, name, put) => {
            const one = el(table, id, 'display:flex;justify-content:space-between;align-items:center;gap:12px;padding:' + (low ? 3 : 7) + 'px 0;border-bottom:1px solid #ffffff24;')
            el(one, id + 'a', '', name)
            put(one, id + 'b')
          }
          line('l0', 'Tokens', (one, id) => tokens(one, id, run.got, 22))
          line('l1', mine.record ? 'Your best time' : 'Best time', (one, id) => el(one, id, 'font-weight:700;', mine.best + (mine.gain ? ', ' + mine.gain + ' s faster' : '')))
          if (!low) line('l2', 'Falls', (one, id) => el(one, id, 'font-weight:700;', run.falls ? String(run.falls) : 'None'))
        }
        if (mine.hint && !(low && mine.gift)) el(card, 'ohint', 'margin-top:' + (low ? 7 : 12) + 'px;', mine.hint)
        if (mine.gift) {
          const row = el(card, 'ogift', 'display:flex;align-items:center;gap:10px;margin-top:' + (low ? 7 : 12) + 'px;')
          draw(row, 'ogiftx', 'display:block;flex:none;width:34px;height:34px;', 24, 24, [[stick, '#b98d5a', 1.6], [roof, '#ffffff70', 0.8, mine.gift.colour]])
          el(row, 'ogiftt', '', mine.gift.name + ' umbrella for ' + mine.gift.tokens + ' tokens. You carry it now.')
        }
        const row = el(card, 'orow', 'display:flex;flex-wrap:wrap;gap:9px;margin-top:' + (low ? 10 : 20) + 'px;')
        button(row, 'onext', mine.next, mine.go, true)
        if (mine.go !== 'again') button(row, 'oagain', 'Again', 'again')
        button(row, 'ohome', 'All stages', 'home')
        tools(root, state)
      })
    },
  }
}
