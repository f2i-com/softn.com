import { clock, gap } from '../../arcade/src/keys.js'
import { makePage } from '../../arcade/src/page.js'
import { classes, medals } from './rivals.js'
import { foot, middle, runs, top } from './runs.js'

// The signs beside a piste: round discs in the colour of the run, white panels, navy ink, and the slanted bars of the board.
const navy = '#14284a', snow = '#f6f8f7', red = '#d8292f', blue = '#1f5fc4', yellow = '#ffd23f', ice = '#bfe0ee', win = '#0f7a4f'
const face = 'font-family:Futura,"Avenir Next","Century Gothic","URW Gothic",Montserrat,"Trebuchet MS",sans-serif;'
const metal = ['#d9a514', '#9aa6ad', '#b9713a']
/** How hard a run is, as its sign shows it. */
export const signs = [{ tone: blue, word: 'Blue run' }, { tone: '#101418', word: 'Black run' }, { tone: red, word: 'Red run' }]
const cut = (d = 12) => 'clip-path:polygon(0 0,100% 0,calc(100% - ' + d + 'px) 100%,0 100%);'

/** A run seen from above, in a box of `wide` by `high`. */
export function linePath(run, wide, high, edge = 6) {
  const xs = run.line, low = Math.min(...xs), size = Math.max(...xs) - low, s = (wide - edge * 2) / Math.max(size, 80), left = (wide - size * s) / 2, at = (z) => [left + (middle(run, z) - low) * s, edge + ((top - z) / (top - foot)) * (high - edge * 2)]
  return { path: 'M' + Array.from({ length: 41 }, (_, i) => at(top - ((top - foot) * i) / 40).map((v) => v.toFixed(1)).join(' ')).join(' L'), at }
}

export function makeDisplay(act) {
  const page = makePage('snowcap', face + 'color:' + navy + ';font-weight:600;line-height:1.25;', act), { el, draw } = page
  const button = (parent, id, text, action, main) => el(parent, id, face + 'min-height:46px;padding:' + (main ? '11px 34px 11px 22px' : '11px 16px') + ';font-size:' + (main ? 20 : 16) + 'px;font-weight:' + (main ? 700 : 600) + ';background:' + (main ? red : snow) + ';color:' + (main ? '#fff' : navy) + ';' + (main ? cut(14) : ''), text, action)
  const maps = runs.map((run) => linePath(run, 44, 92)), big = runs.map((run) => linePath(run, 40, 200))
  const disc = (parent, id, i, size) => el(parent, id, 'flex:none;width:' + size + 'px;height:' + size + 'px;border-radius:50%;background:' + signs[i].tone + ';color:#fff;display:flex;align-items:center;justify-content:center;font-size:' + Math.round(size * 0.56) + 'px;font-weight:700;line-height:1;', String(i + 1))
  return {
    page,
    title(state) {
      page.show((root) => {
        const { narrow, low } = page, night = state.chosen === 2, veil = night ? '#0c1836' : '#f3f7fa', ink = night ? '#fff' : navy
        el(root, 'shade', 'position:absolute;inset:0;background:linear-gradient(' + (narrow ? '0deg' : '75deg') + ',' + veil + 'f2 0%,' + veil + 'c0 30%,' + veil + '00 ' + (narrow ? 74 : 62) + '%);')
        const box = el(root, 'title', 'position:absolute;left:max(' + (narrow ? 16 : 56) + 'px,env(safe-area-inset-left,0px));right:16px;bottom:' + (narrow || low ? 16 : 48) + 'px;')
        el(box, 'name', 'color:' + ink + ';font-size:' + (low ? '46px' : narrow ? '58px' : 'clamp(72px,9.4vw,138px)') + ';font-weight:700;letter-spacing:-.035em;line-height:.86;margin:0 0 ' + (low ? 12 : 26) + 'px -4px;white-space:pre-line;', low ? 'Snowcap Sprint' : 'Snowcap\nSprint')
        // The three runs side by side, as on the board at the lift.
        const board = el(box, 'board', 'display:flex;width:' + (narrow ? '100%' : 'min(720px,100%)') + ';background:' + snow + ';margin-bottom:12px;')
        runs.forEach((run, i) => {
          const on = i === state.chosen, best = state.best[run.id], sheet = el(board, 'run' + i, 'position:relative;display:flex;flex-direction:' + (narrow ? 'column' : 'row') + ';align-items:' + (narrow ? 'flex-start' : 'center') + ';gap:' + (narrow ? 4 : 12) + 'px;flex:1 1 0;min-width:0;padding:' + (low ? '6px 10px' : narrow ? '12px 10px' : '12px 14px') + ';color:' + (on ? '#fff' : navy) + ';background:' + (on ? navy : 'transparent') + ';', undefined, 'run:' + i)
          if (!low && !narrow) draw(sheet, 'line' + i, 'display:block;width:44px;height:92px;flex:none;', 44, 92, [[maps[i].path, on ? '#ffffff30' : ice, 13], [maps[i].path, i === 1 && on ? '#fff' : signs[i].tone === blue && on ? '#6ea2ff' : signs[i].tone, 3.4]])
          const text = el(sheet, 'text' + i, 'min-width:0;'), head = el(text, 'head' + i, 'display:flex;align-items:center;gap:7px;')
          disc(head, 'disc' + i, i, narrow ? 20 : 24)
          el(head, 'word' + i, 'font-size:' + (narrow ? 13 : 14) + 'px;' + (narrow ? 'display:none;' : ''), signs[i].word)
          el(text, 'name' + i, 'font-size:' + (narrow ? 16 : 20) + 'px;font-weight:700;line-height:1.1;margin-top:6px;', run.name)
          if (!low) el(text, 'more' + i, 'font-size:' + (narrow ? 13 : 14) + 'px;margin-top:3px;', run.sky[0].toUpperCase() + run.sky.slice(1) + ', ' + run.kickers.length + ' jumps')
          const line = el(text, 'best' + i, 'display:flex;align-items:center;gap:6px;font-size:' + (narrow ? 13 : 14) + 'px;font-weight:700;margin-top:2px;font-variant-numeric:tabular-nums;')
          if (best && state.medals[i] >= 0) el(line, 'medal' + i, 'width:12px;height:12px;border-radius:50%;background:' + metal[state.medals[i]] + ';box-shadow:0 0 0 1.5px ' + (on ? '#fff' : navy) + ';')
          el(line, 'time' + i, '', best ? clock(best) : 'No time yet')
        })
        const row = el(box, 'row', 'display:flex;flex-wrap:wrap;gap:8px;')
        button(row, 'cup', 'Start the cup', 'cup', true)
        button(row, 'one', narrow ? 'One run' : 'Ride ' + runs[state.chosen].name + ' only', 'one')
        button(row, 'class', 'Rivals: ' + classes[state.level].name, 'class')
        button(row, 'sound', state.sound ? 'Sound on' : 'Sound off', 'sound')
        button(row, 'fine', state.fine ? 'Best picture' : 'Faster picture', 'fine')
      })
    },
    ride(state) {
      page.show((root) => {
        const { narrow, low } = page, small = narrow || low, edge = small ? 12 : 28, side = 'max(' + edge + 'px,env(safe-area-inset-left,0px))', right = 'max(' + edge + 'px,env(safe-area-inset-right,0px))'
        const at = el(root, 'time', 'position:absolute;left:' + side + ';top:' + edge + 'px;')
        const panel = el(at, 'panel', 'background:' + navy + ';color:#fff;padding:' + (small ? '7px 26px 7px 12px' : '10px 40px 11px 18px') + ';' + cut(small ? 14 : 22))
        const head = el(panel, 'where', 'display:flex;align-items:center;gap:7px;font-size:' + (small ? 13 : 16) + 'px;')
        disc(head, 'wheredisc', state.run, small ? 17 : 21)
        el(head, 'wherename', '', state.where)
        el(panel, 'clock', 'font-variant-numeric:tabular-nums;font-size:' + (small ? 32 : 52) + 'px;font-weight:700;line-height:1.05;letter-spacing:-.02em;', clock(state.time))
        const under = el(at, 'under', 'display:flex;gap:4px;font-size:' + (small ? 13 : 16) + 'px;font-weight:700;margin-top:4px;')
        el(under, 'gates', 'background:' + snow + ';padding:4px 10px;font-variant-numeric:tabular-nums;', 'Gates ' + state.made + ' of ' + state.gates)
        if (state.split) el(under, 'split', 'font-variant-numeric:tabular-nums;color:#fff;padding:4px 10px;background:' + (state.split.gap <= 0 ? win : red) + ';', gap(state.split.gap) + ' ' + state.split.to)
        // Seconds that came off for tricks, or on for gates.
        if (state.news) {
          const good = state.news.seconds <= 0, news = el(root, 'news', 'position:absolute;left:50%;top:' + (small ? (narrow ? 24 : 30) : 20) + '%;transform:translateX(-50%);display:flex;align-items:stretch;white-space:nowrap;font-weight:700;font-size:' + (small ? 18 : 30) + 'px;line-height:1.1;')
          el(news, 'newsname', 'background:' + snow + ';padding:' + (small ? '7px 12px' : '10px 20px') + ';', state.news.text)
          if (state.news.seconds) el(news, 'newstime', 'background:' + (good ? yellow : red) + ';color:' + (good ? navy : '#fff') + ';padding:' + (small ? '7px 20px 7px 12px' : '10px 34px 10px 18px') + ';font-variant-numeric:tabular-nums;' + cut(small ? 10 : 16), gap(state.news.seconds) + ' s')
        }
        const dial = el(root, 'dial', 'position:absolute;right:' + right + ';bottom:' + (state.touch ? (narrow ? 150 : 190) : narrow ? edge + 54 : edge) + 'px;background:' + navy + ';color:#fff;padding:' + (small ? '6px 12px 6px 22px' : '8px 20px 10px 40px') + ';clip-path:polygon(' + (small ? 12 : 22) + 'px 0,100% 0,100% 100%,0 100%);display:flex;align-items:baseline;gap:7px;')
        el(dial, 'speed', 'font-variant-numeric:tabular-nums;font-size:' + (small ? 36 : 64) + 'px;font-weight:700;line-height:1;letter-spacing:-.03em;', String(state.speed))
        el(dial, 'unit', 'font-size:' + (small ? 13 : 17) + 'px;', 'km/h')
        // The run as on the map, with the rider and the ghost.
        if (!low) {
          const { path, at: spot } = big[state.run], dot = (z) => 'M' + spot(Math.min(top, Math.max(foot, z))).map((v) => v.toFixed(1)).join(' ') + ' h.01'
          draw(root, 'map', 'position:absolute;right:' + right + ';top:' + edge + 'px;width:' + (narrow ? 34 : 56) + 'px;height:' + (narrow ? 170 : 280) + 'px;', 40, 200, [[path, '#f6f8f7e6', 13], [path, signs[state.run].tone, 3], ...(state.ghost === undefined ? [] : [[dot(state.ghost), '#39b6e8', 9]]), [dot(state.z), navy, 13], [dot(state.z), yellow, 8]])
        }
        if (state.call && state.call.length < 4) el(root, 'count', 'position:absolute;left:0;right:0;top:34%;text-align:center;font-size:' + (small ? 110 : 180) + 'px;font-weight:700;line-height:1;letter-spacing:-.03em;color:' + (state.night ? '#fff' : navy) + ';', state.call)
        else if (state.call) el(root, 'call', 'position:absolute;left:50%;transform:translateX(-50%);top:' + (small ? 36 : 34) + '%;background:' + navy + ';color:#fff;padding:' + (small ? '7px 14px' : '10px 24px') + ';font-size:' + (small ? 20 : 34) + 'px;font-weight:700;line-height:1.1;white-space:nowrap;font-variant-numeric:tabular-nums;', state.call)
        if (state.hint) el(root, 'hint', 'position:absolute;left:' + side + ';bottom:' + (edge + (narrow ? 150 : 58)) + 'px;background:' + snow + 'e8;padding:10px 14px;font-size:' + (narrow ? 14 : 16) + 'px;line-height:1.55;white-space:pre-line;', state.hint)
        const row = el(root, 'tools', 'position:absolute;left:' + side + ';' + (state.touch ? 'top:' + (small ? 116 : 160) + 'px;' : 'bottom:' + edge + 'px;') + 'display:flex;gap:6px;')
        for (const [id, text] of [['reset', 'Back to the run'], ['view', 'View'], ['home', 'Leave']]) el(row, id, face + 'min-height:44px;padding:8px 12px;font-size:15px;font-weight:600;background:' + snow + 'd9;color:' + navy + ';', state.touch && id === 'reset' ? 'Reset' : text, id)
      })
    },
    result(state) {
      page.show((root) => {
        // The table is shorter where there is no room for all of it.
        const { narrow } = page, low = page.low, tight = window.innerHeight < 640, small = narrow || tight, veil = state.night ? '#0c1836' : '#f3f7fa', ink = state.night ? '#fff' : navy
        el(root, 'shade', 'position:absolute;inset:0;background:linear-gradient(' + (narrow ? '0deg' : '90deg') + ',' + veil + 'f0 0%,' + veil + 'b8 36%,' + veil + '00 66%);')
        const box = el(root, 'result', 'position:absolute;left:max(' + (narrow ? 16 : 56) + 'px,env(safe-area-inset-left,0px));bottom:' + (small ? 14 : 44) + 'px;width:min(540px,calc(100vw - 32px));')
        el(box, 'head', 'color:' + ink + ';font-size:' + (low ? 26 : small ? 36 : 60) + 'px;font-weight:700;line-height:.95;letter-spacing:-.03em;', state.head)
        el(box, 'sub', 'color:' + ink + ';font-size:' + (small ? 14 : 18) + 'px;margin:' + (small ? '6px 0 8px' : '12px 0 14px') + ';', state.sub)
        const table = el(box, 'table', 'background:' + snow + ';margin-bottom:10px;font-variant-numeric:tabular-nums;')
        const rows = tight ? state.table.filter((r) => r.you || r.place < 4) : state.table
        rows.forEach((r, i) => {
          const row = el(table, 'row' + i, 'display:grid;grid-template-columns:1.6em 1fr auto 4.6em;gap:10px;align-items:baseline;padding:' + (small ? '4px 12px' : '6px 16px') + ';font-size:' + (small ? 15 : 18) + 'px;font-weight:' + (r.you ? 700 : 600) + ';' + (r.you ? 'background:' + navy + ';color:#fff;' : i % 2 ? 'background:#e3ebf1;' : ''))
          el(row, 'row' + i + 'p', '', String(r.place))
          el(row, 'row' + i + 'n', '', r.name)
          el(row, 'row' + i + 't', '', clock(r.time))
          el(row, 'row' + i + 'g', 'text-align:right;', r.place === 1 ? '' : gap(r.gap))
        })
        if (state.medal >= 0 && !low) {
          const won = el(box, 'medal', 'display:inline-flex;align-items:center;gap:9px;background:' + yellow + ';padding:7px 26px 7px 14px;font-size:' + (small ? 15 : 18) + 'px;font-weight:700;margin-bottom:12px;' + cut(12))
          el(won, 'medaldisc', 'width:16px;height:16px;border-radius:50%;background:' + metal[state.medal] + ';box-shadow:0 0 0 2px ' + navy + ';')
          el(won, 'medalword', '', medals[state.medal][0] + ' time')
        }
        const row = el(box, 'row', 'display:flex;flex-wrap:wrap;gap:8px;')
        state.buttons.forEach(([text, action], i) => button(row, 'go' + i, text, action, !i))
      })
    },
  }
}
