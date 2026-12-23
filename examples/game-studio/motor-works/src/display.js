import { makePage } from '../../arcade/src/page.js'
import { jobs, thousands } from './rules.js'

// A job card on the wall of the works: cream paper, dark blue ink, a stamp for what is done.
const ink = '#122044', paper = '#f4e8cb', amber = '#f7a823', cherry = '#d92b43', dim = '#8c8871', mint = '#0f7f68'
const face = 'font-family:Bahnschrift,"DIN Alternate","DIN Condensed","Barlow Semi Condensed","Roboto Condensed","Arial Narrow",Arial,sans-serif;'

export function makeDisplay(act) {
  const page = makePage('motor', face + 'color:' + paper + ';font-weight:600;line-height:1.2;', act), { el, draw } = page
  const button = (parent, id, text, action, main) => el(parent, id, face + 'min-height:46px;padding:' + (main ? '10px 34px' : '10px 16px') + ';font-size:' + (main ? 22 : 16) + 'px;font-weight:' + (main ? 700 : 600) + ';border-radius:' + (main ? 23 : 5) + 'px;background:' + (main ? cherry : '#1d2f5ee6') + ';color:' + (main ? '#fff8e6' : paper) + ';' + (main ? 'box-shadow:inset 0 0 0 3px #fff8e6,0 0 0 3px ' + cherry + ';margin:3px 6px 3px 3px;' : ''), text, action)
  const best = (box, scores, small, mark) => {
    const list = el(box, 'best', 'background:' + paper + ';color:' + ink + ';padding:' + (small ? '10px 14px' : '14px 20px 16px') + ';width:' + (small ? 250 : 330) + 'px;max-width:100%;box-sizing:border-box;margin-bottom:' + (small ? 12 : 18) + 'px;font-variant-numeric:tabular-nums;')
    el(list, 'besthead', 'font-size:' + (small ? 14 : 16) + 'px;border-bottom:2px solid ' + ink + ';padding-bottom:4px;margin-bottom:5px;', 'Best shifts')
    scores.slice(0, small ? 3 : 5).forEach((s, i) => {
      const on = s === mark, row = el(list, 'best' + i, 'display:grid;grid-template-columns:1.3em 1fr auto;gap:8px;font-size:' + (small ? 15 : 19) + 'px;padding:2px 0;' + (on ? 'color:' + cherry + ';' : ''))
      el(row, 'best' + i + 'n', '', String(i + 1))
      el(row, 'best' + i + 's', 'font-weight:700;', thousands(s.score))
      el(row, 'best' + i + 'c', 'font-size:.82em;align-self:center;', s.cars ? s.cars + (s.cars === 1 ? ' car' : ' cars') : s.parts ? s.parts + (s.parts === 1 ? ' part' : ' parts') : '')
    })
  }
  return {
    page,
    title(state) {
      page.show((root) => {
        const { narrow, low } = page, small = narrow || low
        el(root, 'shade', 'position:absolute;inset:0;background:linear-gradient(' + (narrow ? '0deg' : '90deg') + ',#080a16f5 0%,#080a16c4 ' + (narrow ? '34%' : '26%') + ',#080a1600 ' + (narrow ? '62%' : '56%') + ');')
        const box = el(root, 'title', 'position:absolute;left:max(' + (narrow ? 18 : 60) + 'px,env(safe-area-inset-left,0px));right:18px;bottom:' + (small ? 18 : 54) + 'px;')
        el(box, 'name', 'font-size:' + (low ? '50px' : narrow ? '64px' : 'clamp(76px,9vw,132px)') + ';font-weight:700;line-height:.84;letter-spacing:-.02em;white-space:pre-line;color:' + paper + ';margin-bottom:' + (small ? 12 : 22) + 'px;', low ? 'Motor Works' : 'Motor\nWorks')
        if (!low) el(box, 'what', 'font-size:' + (narrow ? 16 : 20) + 'px;font-weight:500;max-width:22em;margin-bottom:' + (narrow ? 14 : 22) + 'px;', 'Shoot the parts of a car together, one job at a time. Then take it for a drive.')
        if (state.best.length && !low) best(box, state.best, small)
        const row = el(box, 'row', 'display:flex;flex-wrap:wrap;gap:8px;align-items:center;')
        button(row, 'play', 'Play', 'play', true)
        button(row, 'sound', ['Sound off', 'Sound, no music', 'Sound and music'][state.sound], 'sound')
        button(row, 'fine', state.fine ? 'Best picture' : 'Faster picture', 'fine')
      })
    },
    play(state) {
      page.show((root) => {
        const { narrow, low } = page, { s } = state, wide = !narrow && window.innerWidth / window.innerHeight > 1.35, small = !wide || low, edge = small ? 10 : 26, left = 'max(' + edge + 'px,env(safe-area-inset-left,0px))', job = jobs[s.job]
        if (!wide) el(root, 'top', 'position:absolute;left:0;right:0;top:0;height:120px;background:linear-gradient(180deg,#080a16e6 0%,#080a16a8 55%,#080a1600 100%);')
        const at = el(root, 'left', 'position:absolute;left:' + left + ';top:' + edge + 'px;' + (wide ? 'width:' + (low ? 190 : 'clamp(200px,21vw,300px)') + (low ? 'px' : '') + ';' : 'right:' + edge + 'px;'))
        const head = el(at, 'head', 'display:flex;' + (wide ? 'flex-direction:column;' : 'justify-content:space-between;align-items:baseline;') + 'font-variant-numeric:tabular-nums;text-shadow:0 1px 6px #05060e;')
        el(head, 'score', 'font-size:' + (wide ? (low ? 30 : 'clamp(34px,3.7vw,54px)') : 30) + (wide && !low ? '' : 'px') + ';font-weight:700;line-height:1;letter-spacing:-.01em;', thousands(s.score))
        el(head, 'ball', 'font-size:' + (small ? 15 : 18) + 'px;color:' + amber + ';' + (wide ? 'margin:4px 0 ' + (low ? 8 : 16) + 'px;' : ''), 'Ball ' + Math.min(s.ball, s.balls) + ' of ' + s.balls + (s.times > 1 ? ', bonus ' + s.times + 'X' : ''))
        const todo = s.tilted ? 'Tilt' : s.multi === 'drive' ? 'Test drive: every shot is a jackpot' : s.multi === 'shift' ? (s.jackpot === 2 ? 'Super jackpot: the garage' : 'Jackpots: both ramps') : s.done ? 'Take it to the garage' : job.todo
        if (wide) {
          const card = el(at, 'card', 'background:' + paper + ';color:' + ink + ';padding:' + (low ? '8px 12px 9px' : '15px 18px 17px') + ';transform:rotate(-1.1deg);box-shadow:0 10px 26px #04050caa;')
          el(card, 'cardhead', 'display:flex;justify-content:space-between;font-size:' + (low ? 13 : 16) + 'px;border-bottom:2px solid ' + ink + ';padding-bottom:' + (low ? 3 : 6) + 'px;margin-bottom:' + (low ? 3 : 8) + 'px;', 'Job card, car ' + (s.cars + 1))
          jobs.forEach((j, i) => {
            const done = s.fitted.includes(j.id), now = i === s.job && !done && s.multi !== 'drive'
            if (low && !now) return
            const row = el(card, 'job' + i, 'padding:' + (low ? 2 : 4) + 'px 0;display:grid;grid-template-columns:auto 1fr auto;column-gap:9px;align-items:center;font-size:' + (low ? 15 : 18) + 'px;color:' + (now || done ? ink : dim) + ';')
            draw(row, 'box' + i, 'display:block;width:17px;height:17px;', 17, 17, [['M2 2 H15 V15 H2 Z', now ? cherry : done ? mint : dim, 2, 'none'], ...(done ? [['M4.5 8.5 L7.5 12 L15.5 1.5', mint, 3, 'none']] : [])])
            el(row, 'job' + i + 'n', 'font-weight:' + (now ? 700 : 600) + ';', j.name)
            el(row, 'job' + i + 'c', 'font-size:.86em;font-variant-numeric:tabular-nums;', now ? (s.done ? 'ready' : s.count + ' of ' + state.need) : done ? 'fitted' : '')
          })
          el(card, 'todo', 'margin-top:' + (low ? 4 : 10) + 'px;background:' + (s.multi || s.done ? cherry : ink) + ';color:#fff8e6;padding:' + (low ? '4px 8px' : '7px 11px') + ';font-size:' + (low ? 14 : 17) + 'px;font-weight:700;', todo)
          if (!low && (s.locked || s.lock)) el(card, 'locked', 'margin-top:7px;font-size:15px;color:#2458a8;', s.lock ? 'Garage: lock ball ' + (s.locked + 1) + ' of 2' : 'One ball is locked. Light OIL again')
        } else el(at, 'strip', 'display:flex;justify-content:space-between;gap:10px;margin-top:5px;background:' + (s.multi || s.done ? cherry : paper) + ';color:' + (s.multi || s.done ? '#fff8e6' : ink) + ';padding:6px 11px;font-size:15px;font-weight:700;font-variant-numeric:tabular-nums;', todo).appendChild(el(at.lastChild, 'stripcount', '', s.done || s.multi ? s.fitted.length + ' of 5 fitted' : s.count + ' of ' + state.need))
        if (state.hint) el(root, 'hint', 'position:absolute;' + (wide ? 'right:max(' + edge + 'px,env(safe-area-inset-right,0px));top:' + edge + 'px;text-align:left;' : 'left:50%;transform:translateX(-50%);bottom:' + (state.touch ? 96 : 74) + 'px;width:max-content;max-width:88%;') + 'background:#0a1024e0;border-left:4px solid ' + amber + ';padding:' + (small ? '8px 12px' : '12px 17px') + ';font-size:' + (small ? 14 : 17) + 'px;font-weight:500;line-height:1.55;white-space:pre-line;', state.hint)
        const row = el(root, 'tools', 'position:absolute;display:flex;gap:6px;right:max(' + edge + 'px,env(safe-area-inset-right,0px));bottom:' + edge + 'px;')
        for (const [id, text] of [...(state.touch ? [['nudge', 'Nudge']] : []), ['view', 'View'], ['home', 'Leave']]) el(row, id, face + 'min-height:44px;padding:8px 14px;font-size:15px;font-weight:600;border-radius:5px;background:#1d2f5ed9;color:' + paper + ';', text, id)
      })
    },
    over(state) {
      page.show((root) => {
        const { narrow, low } = page, small = narrow || low
        el(root, 'shade', 'position:absolute;inset:0;background:linear-gradient(' + (narrow ? '0deg' : '90deg') + ',#080a16f5 0%,#080a16c4 30%,#080a1600 ' + (narrow ? 72 : 58) + '%);')
        const box = el(root, 'over', 'position:absolute;left:max(' + (narrow ? 18 : 60) + 'px,env(safe-area-inset-left,0px));right:18px;bottom:' + (small ? 18 : 54) + 'px;')
        el(box, 'overhead', 'font-size:' + (small ? 20 : 26) + 'px;color:' + amber + ';', state.record ? 'The best shift so far' : 'End of the shift')
        el(box, 'overscore', 'font-size:' + (low ? 50 : small ? 58 : 100) + 'px;font-weight:700;line-height:.95;letter-spacing:-.02em;font-variant-numeric:tabular-nums;', thousands(state.score))
        el(box, 'oversub', 'font-size:' + (small ? 16 : 20) + 'px;font-weight:500;margin:6px 0 ' + (small ? 12 : 20) + 'px;', state.sub)
        if (!low) best(box, state.best, small, state.mine)
        const row = el(box, 'row', 'display:flex;flex-wrap:wrap;gap:8px;align-items:center;')
        button(row, 'play', 'Play again', 'play', true)
        button(row, 'home', 'Leave', 'home')
      })
    },
  }
}
