import { layout } from './layout.js'
import { clock, amber, ice, dim, ink, paper } from './hud.js'
import { printed } from './pad.js'

function report(s) {
  const r = s.result
  return [
    ['SHIFT TIME', clock(r.tick)],
    ['ORE MOVED', r.moved + ' t'],
    ['PLATES / MIN', r.ppm.toFixed(1)],
    ['FLEET WAIT', clock(r.queued)],
    ['PEAK', r.peak + '%'],
    ['CROSSINGS', String(r.crossings)],
  ]
}
const tips = [
  [
    '01   /   Open the face',
    'Choose Dig. Drag from the end of a road to the amber seam, then confirm. You can also select the hint to preview a path.',
  ],
  [
    '02   /   Send a hauler',
    'In Fleet, set H01 to A or Auto. Every two ore make one plate. The lift ships extra plates and holds eight for upgrades.',
  ],
  [
    '03   /   Listen to the rock',
    'Tap the shelf meter or open the route planner in Fleet. A loaded truck disturbs the shelf. At 60% the crusher slows until the cave settles to 30%.',
  ],
  [
    '04   /   Take the lift',
    'Ship 60 plates. Keep 20 kW spare for 15 seconds. Build a generator, park the fleet or switch off the crusher.',
  ],
  [
    'CONTROLS',
    'Drag to pan. Scroll or pinch to zoom. With a tool selected, use two fingers to move the view. Q / E rotate. Home centres. D digs, B builds and F opens Fleet. Space pauses. 1 / 2 / 3 set speed. P opens the menu.',
  ],
]

function padControls({ ok, use, menu }) {
  const { back, speed, pause, zoom, turn } = printed
  return (
    'The left stick moves the marker, and the view at its edge. ' +
    ok +
    ' selects. With a tool, hold it and move to draw. ' +
    use +
    ' confirms a preview or follows the hint. ' +
    back +
    ' goes back. The d-pad goes through the buttons on the screen.\nThe right stick pans. ' +
    zoom +
    ' zoom. ' +
    turn +
    ' rotate. Press the left stick to centre and the right stick for the whole map. ' +
    speed +
    ' sets the speed. ' +
    pause +
    ' pauses. ' +
    menu +
    ' opens the menu.'
  )
}

export function menu(u, root, el, button) {
  const { s, menu, slot } = u,
    w = window.innerWidth,
    h = window.innerHeight
  const { sheet: phone, compact } = layout(w, h),
    flat = h < 490,
    title = menu === 'title',
    end = menu === 'end'
  const full = title || end
  const gradient = phone
    ? 'linear-gradient(0deg,#06101b 0%,#06101bed 28%,#07162666 55%,#07162618 74%,#020b17a3)'
    : 'linear-gradient(90deg,#040f1c 0%,#061320f7 16%,#061523cb 31%,#07172863 48%,transparent 72%)'
  const layer = el(
    root,
    'veil',
    'position:absolute;inset:0;padding:env(safe-area-inset-top,0px) env(safe-area-inset-right,0px) env(safe-area-inset-bottom,0px) env(safe-area-inset-left,0px);pointer-events:auto;overflow:auto;overscroll-behavior:contain;touch-action:pan-y;display:flex;align-items:' +
      (phone && full ? 'flex-end' : 'center') +
      ';justify-content:' +
      (full ? 'flex-start' : 'center') +
      ';background:' +
      (full ? gradient : '#030b17c7') +
      ';',
  )
  const size = Math.min(w * 0.124, h * 0.154, 144)
  const card = el(
    layer,
    'card',
    'display:flex;flex-direction:column;gap:' +
      (flat ? 6 : 12) +
      'px;max-height:99%;overflow:auto;' +
      (full
        ? 'width:' +
          (phone ? '100%' : end ? 'min(490px,50%)' : 'min(412px,43%)') +
          ';margin-left:' +
          (phone ? 0 : '6%') +
          ';padding:' +
          (phone ? '14px 22px 22px' : '12px')
        : 'width:min(425px,96%);background:#0c1b29;border:1px solid #395064;border-top:3px solid ' +
          amber +
          ';border-radius:10px;padding:' +
          (flat ? '12px' : '24px') +
          ';box-shadow:0 22px 72px #0008;'),
  )
  let seq = 0
  const order = () => 'order:' + seq++ + ';flex-shrink:0;'
  const text = (id, str, css) => el(card, id, order() + css, str)
  const tag = (id, str, col = ice) =>
    text(id, str, 'color:' + col + ';font:700 12px/1.5 Consolas,monospace;letter-spacing:2px')
  const big = (str) =>
    text('menuTitle', str, 'font:900 ' + (flat ? 26 : 34) + 'px/1.02 system-ui;letter-spacing:-1px')
  const copy = (id, str, col = dim) =>
    text(id, str, 'color:' + col + ';font:500 14px/1.55 system-ui;')
  const choice = (key, label, active = false) =>
    button(
      card,
      'opt-' + key,
      label,
      key,
      active,
      order() +
        'min-height:' +
        (flat ? 44 : 49) +
        'px;letter-spacing:.3px;font-size:15px;text-align:left;padding-left:18px;',
    )
  function pair(a, b) {
    const r = el(card, 'optionsPair', order() + 'display:flex;gap:8px;')
    for (const [key, label] of [a, b])
      button(r, 'opt-' + key, label, key, false, 'flex:1;min-width:44px;padding:5px;')
  }
  const label = s.seed ? 'SEAM   ' + s.seed : 'ECHO BASIN'
  const error = slot.status === 'error'
  if (title) {
    const logo = el(card, 'brand', order() + 'display:flex;gap:13px;align-items:center;')
    const crest = el(logo, 'crest', 'width:34px;height:31px;position:relative;')
    for (let i = 0; i < 3; i++)
      el(
        crest,
        'chevron' + i,
        'position:absolute;left:0;top:' +
          i * 8 +
          'px;width:34px;height:14px;clip-path:polygon(0 0,50% 56%,100% 0,100% 37%,50% 93%,0 37%);background:' +
          [paper, amber, '#dc7122'][i],
      )
    el(
      logo,
      'station',
      'font:bold 12px Consolas,monospace;color:' + paper + ';letter-spacing:2.5px',
      'ECHO BASIN   //   01',
    )
    const word = el(
      card,
      'wordmark',
      order() + 'margin:' + (flat ? '0' : '6px 0 9px') + ';transform:skewX(-6deg);',
    )
    for (const [i, name] of ['DEEP', 'SHIFT'].entries())
      el(
        word,
        'word' + i,
        'font:1000 ' +
          (phone ? Math.min(w * 0.174, h * 0.106) : size) +
          'px/.84 "Arial Black",system-ui;letter-spacing:-.049em;color:' +
          (i ? amber : paper) +
          ';text-shadow:0 4px #020b1599;' +
          (i ? '' : 'letter-spacing:-.04em;'),
        name,
      )
    if (!flat && !phone)
      copy(
        'pitch',
        'Cut through the salt. Keep the trucks moving.\nPower the lift. Let the shelf sleep.',
        paper,
      )
    if (!flat)
      el(
        card,
        'rule',
        order() +
          'height:4px;width:100%;margin:5px 0;background:repeating-linear-gradient(120deg,#dca04d 0px,#dca04d 4px,transparent 4px,transparent 8px);opacity:.56;',
      )
    if (slot.record)
      choice(
        'resume',
        'Resume     /     ' + clock(slot.record.tick) + '      ' + slot.record.shipped + ' of 60',
        true,
      )
    if (slot.status === 'loading') tag('loading', 'OPENING LOG…')
    else choice('start', 'Start Shift     →', !slot.record)
    pair(['help', 'How to Play'], ['settings', 'Settings'])
    if (slot.status === 'recovered')
      copy('recovered', 'Damaged save. The previous shift can be recovered.', amber)
  } else if (end) {
    const r = s.result
    tag('endTag', label + '   /   60 PLATES', amber)
    big('Lift online')
    const stats = el(
      card,
      'summary',
      order() + 'display:grid;grid-template-columns:repeat(3,1fr);gap:7px;',
    )
    for (const [i, [k, v]] of report(s).entries()) {
      const c = el(
        stats,
        'stat' + i,
        'padding:10px 6px;background:#102536ed;border-bottom:2px solid #2a4c59;border-radius:4px;',
      )
      el(c, 'name' + i, 'font:700 10px Consolas,monospace;color:' + dim, k)
      el(c, 'val' + i, 'font:800 ' + (flat ? 16 : 21) + 'px system-ui;', v)
    }
    copy(
      'caveResult',
      s.resonance
        ? 'Shelf in resonance'
        : r.crossings
          ? 'Shelf settled   /   ' + s.disturbance + '%'
          : 'Living shelf undisturbed',
      ice,
    )
    tag('awards', r.badges.length ? r.badges.join('   /   ') : 'SHIFT COMPLETE')
    copy(
      'advice',
      r.crossings
        ? 'Try a quiet return for Silent Shift.'
        : r.tick > 5400
          ? 'Aim for a lift in under nine minutes.'
          : 'Can you repeat this on a new seam?',
      paper,
    )
    choice('free', 'Continue in free play', true)
    pair(['replay', 'Replay seed'], ['new', 'New seam'])
  } else if (menu === 'settings') {
    tag('settingTag', 'PREFERENCES')
    big('Settings')
    for (const [key, label] of [
      ['mute', 'Mute'],
      ['reduced', 'Reduced motion'],
      ['low', 'Low detail'],
      ['skip', 'Skip hints'],
    ])
      if (key === 'low' && compact)
        choice(key, 'Graphics   /   ' + (u.compact ? 'Mobile' : 'Full'), u.compact)
      else choice(key, label + '     /     ' + (s.settings[key] ? 'ON' : 'OFF'), s.settings[key])
    choice('back', 'Back')
  } else if (menu === 'help') {
    big('How to Play')
    for (const [i, [heading, body]] of tips.entries()) {
      tag('topic' + i, heading, amber)
      copy(
        'tip' + i,
        u.pad && heading === 'CONTROLS'
          ? padControls(u.pad)
          : compact && heading === 'CONTROLS'
          ? 'Tap to inspect. Drag to pan. Pinch to zoom and cancel a preview. Tap adjacent tiles to extend a cut, or tap the previous tile to undo. The speed button cycles 1×, 2× and 4×. Swipe up inside a panel for more options.'
          : body,
        paper,
      )
    }
    choice('back', 'Back', true)
  } else if (menu === 'options') {
    tag('optionsTag', label + '   /   ' + clock(s.tick))
    big('Shift paused')
    choice('back', 'Keep mining', true)
    pair(['help', 'How to Play'], ['settings', 'Settings'])
    choice('exit', 'Save & Exit')
    choice('restart', 'Restart this seam')
    if (s.won || s.seed) choice('new', 'New seam')
    copy(
      'saveInfo',
      slot.status === 'saving'
        ? 'Saving…'
        : slot.status === 'recovered'
          ? 'Local save protected. Choose Save & Exit to replace it.'
          : slot.record
            ? 'Local save   /   ' + clock(slot.record.tick)
            : 'Local autosave every 30 shift seconds.',
    )
    if (error) choice('discard', 'Exit without saving')
  } else if (menu === 'confirm') {
    big(u.next === 'resume' ? 'Recover shift?' : 'Replace progress?')
    copy(
      'confirmHelp',
      u.next === 'resume'
        ? 'Use the previous valid revision. Future saves will replace the damaged record.'
        : 'This will replace your current progress in the local save slot.',
    )
    choice('yes', u.next === 'resume' ? 'Recover' : 'Replace', true)
    choice('no', 'Cancel')
  } else if (menu === 'saving') {
    big('Saving…')
  }
  if (error) {
    copy('saveError', 'Save unavailable. ' + slot.error, amber)
    choice('retry', 'Retry save')
  }
}
