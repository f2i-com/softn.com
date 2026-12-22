import { layout } from './layout.js'
import { menu } from './menu.js'
import { NESW } from './routes.js'
import { X, Z, clamp } from './camera.js'
import { START, MACHINES } from './scenario.js'
import { CROSSING, preview, info, obstruction, quietReady } from './sim.js'
import { printed } from './pad.js'

export const clock = (t) =>
  String(Math.floor(t / 600)).padStart(2, '0') +
  ':' +
  String(Math.floor(t / 10) % 60).padStart(2, '0')
/** Round the button that a gamepad is on. */
const ringed = 'outline:3px solid #fff4dc;outline-offset:2px;'
export const amber = '#ffb547',
  ice = '#58e5d1',
  paper = '#fff4dc',
  dim = '#b4c9d2',
  ink = '#071422',
  dark = '#0b1825f5'
const mono = 'Consolas,monospace'
const edge = 'border:1px solid #7894a642;border-radius:8px;box-shadow:0 5px 17px #030a1266;'
const panel = 'background:' + dark + ';' + edge
const group =
  panel + 'z-index:5;' + 'padding:5px;display:flex;gap:4px;align-items:center;pointer-events:auto;'
const base = 'box-sizing:border-box;position:static;margin:0;white-space:pre-line;'
const cap = (str) => str.charAt(0).toUpperCase() + str.slice(1)

export function reached(s, id) {
  return NESW.some((d) => s.roads[s.seams[id].cell + d])
}
export function hint(s) {
  if (s.free) return ['Free play   /   ' + s.produced + ' plates made', 'lift']
  if (s.shipped === 60)
    return s.power.spare >= 20
      ? ['Hold 20 kW spare   ' + ((150 - s.hold) / 10).toFixed(1) + ' s', 'power']
      : ['Park the fleet or switch off the crusher.', 'power']
  if (s.shipped + s.stock >= 60) return ['Ship the last plates to the lift.', 'lift']
  if (!s.seams.A.ore && !s.seams.B.ore) {
    if (s.trucks.some((t) => t.cargo)) return ['Unload the final haul.', 'fleet']
    if (s.raw || s.crusherOre || s.output || s.beltPlate)
      return ['Process the last load.', 'crusher']
    if (s.stock > 0) return ['Ship the remaining stock.', 'lift']
    if (s.generators.length) return ['Remove a generator for 6 plates.', 'salvage']
    return ['Park and scrap a spare truck.', 'fleet']
  }
  if (!reached(s, 'A') && !reached(s, 'B')) {
    if (!s.cuts.length) return ['Cut a path to the amber seam.', 'opening']
    return [
      'Opening the haul road…   ' + Math.ceil((30 * s.cuts.length - s.cutWork) / 10) + ' s',
      'dig',
    ]
  }
  if (!s.seams.A.ore && !reached(s, 'B') && !s.cuts.length)
    return ['Choose a route to Iron B.', 'routes']
  if (!s.trucks.some((t) => t.mode !== 'park'))
    return [
      'Assign H01 to Iron ' + (s.seams.A.ore && reached(s, 'A') ? 'A' : 'B') + '.',
      'dispatch',
    ]
  if (!s.stats.moved) return ['Follow H01 to the loading face.', 'fleet']
  if (!s.produced) return ['First load in. Watch the crusher.', 'crusher']
  if (!s.stock && !s.stats.firstShip && s.beltPlate)
    return ['Follow the plate along the belt.', 'belt']
  if (s.produced < 4) return ['Make 4 plates to unlock H02.', 'lift']
  if (s.produced < 8 && s.trucks.length === 1 && !s.generators.length)
    return ['Hire H02 for 4 plates or save 6 for power.', 'fleet']
  if (!reached(s, 'B') && !s.cuts.length) return ['Choose a route to Iron B.', 'routes']
  if (!s.seams.A.ore && !s.trucks.some((t) => t.mode === 'B' || t.mode === 'auto'))
    return ['Dispatch a truck to Iron B.', 'fleet']
  if (s.trucks.some((t) => t.mode === 'A') && reached(s, 'B') && !s.seams.A.ore)
    return ['Switch A trucks to Auto.', 'fleet']
  if (!s.generators.length && s.stock >= 6) return ['Build a generator for 24 extra kW.', 'build']
  if (!s.surplus) return ['Surplus shipping is off. Check the lift.', 'lift']
  return ['Deliver 60 plates to the lift.', 'lift']
}

// The unfinished end of a shortcut can lie beyond the shelf. Quote the
// hazard for the whole named route. Freehand strokes only describe the cut.
export function cutRisk(s, name, cells) {
  if (name === 'short') return '+' + CROSSING + ' per load'
  if (name === 'quiet' || name === 'opening') return 'Quiet'
  return cells.some((i) => s.map.shelf.includes(i)) ? 'Shelf in cut' : 'No shelf in cut'
}

/** What the buttons of a gamepad do just now. */
function legend(u) {
  const { ok, use, menu } = u.pad,
    { back, speed, pause } = printed
  const says = u.ring
    ? [ok, 'Choose', back, 'Back', 'Left stick', 'To the mine']
    : u.plan.length
      ? [use, 'Confirm', back, 'Cancel', 'Hold ' + ok, u.tool === 'dig' ? 'Draw' : 'Move']
      : u.tool === 'dig'
        ? ['Hold ' + ok, 'Draw', 'D-pad', 'Buttons', back, 'Cancel']
        : u.tool === 'build'
          ? [ok, 'Place', 'D-pad', 'Buttons', back, 'Cancel']
          : u.tab
            ? ['D-pad', 'Buttons', back, 'Close', ok, 'Select']
            : u.paused
              ? [pause, 'Go on', ok, 'Select', 'D-pad', 'Buttons', menu, 'Menu']
              : [ok, 'Select', use, 'Follow the hint', 'D-pad', 'Buttons', speed, 'Speed', menu, 'Menu']
  return says.map((word, i) => (i ? (i % 2 ? '  ' : '   •   ') : '') + word).join('')
}

const phase = {
  idle: 'Standby',
  out: 'Outbound',
  loadQueue: 'Staging',
  load: 'Loading',
  back: 'Inbound',
  unloadQueue: 'Queued',
  unload: 'Tipping',
}
function alert(u) {
  const s = u.s
  if (u.slot.status === 'error') return ['Save unavailable   /   Retry', 'menu']
  if (u.note) return [u.note, u.target]
  if (s.power.spare < 0) return ['Power deficit. Park a truck or add a generator.', 'power']
  if (s.shipped === 60 && !s.won && s.power.spare < 20)
    return [
      s.enabled.crusher
        ? 'Switch off the crusher to free 18 kW.'
        : 'Park haulers and stop cutting.',
      'power',
    ]
  if (s.resonance) return ['Crusher at 50% — divert loaded traffic or park a truck.', 'routes']
  for (const m of ['cutter', 'depot', 'crusher', 'belt'])
    if (!s.enabled[m] && s.shipped < 60 && (m !== 'cutter' || s.cuts.length))
      return ['Switch on the ' + m + ' to restart.', 'power']
  if (s.stock === 40 && !s.free) return ['Warehouse full. Ship plates.', 'lift']
  if (s.produced >= 8 && s.seams.A.ore > 0 && s.seams.A.ore < 24)
    return ['Iron A   /   ' + Math.ceil(s.seams.A.ore / 4) + ' loads left', 'routes']
  const t = s.trucks.find(
    (t) => t.mode !== 'park' && t.phase === 'idle' && !t.pending && info(s, t.id).reason,
  )
  if (t) return [t.id + '   ' + info(s, t.id).reason, 'find:' + t.id]
  if (s.cuts.length)
    return [
      'Cutting   /   ' +
        s.cuts.length +
        ' left   /   ' +
        Math.ceil((s.cuts.length * 30 - s.cutWork) / 10) +
        ' s',
      'dig',
    ]
}

// The ZIPP DOM bridge only receives changed text and styles. Reuse buttons
// across frames so focusing, dragging and scrolling survive live counters.
export function hud(act, cam, objects) {
  for (const id of ['score', 'restart', 'message', 'pad'])
    document.getElementById(id).style.display = 'none'
  const root = document.createElement('div')
  root.id = 'shift'
  root.style.cssText =
    'position:absolute;inset:0;overflow:hidden;pointer-events:none;user-select:none;z-index:3;color:' +
    paper +
    ';font:500 14px/1.38 system-ui,sans-serif'
  document.body.appendChild(root)
  const nodes = new Map()
  let frame = 0,
    ring = '',
    drawn = 0
  function el(parent, id, css, text = '', action = '') {
    let rec = nodes.get(id)
    if (!rec) {
      const node = document.createElement(action ? 'button' : 'div')
      node.id = 'ds-' + id
      rec = { node }
      nodes.set(id, rec)
      if (action) {
        node.addEventListener('pointerenter', () => (node.style.filter = 'brightness(1.2)'))
        node.addEventListener('pointerleave', () => (node.style.filter = ''))
      }
      if (action)
        node.addEventListener('click', () => {
          act(rec.action)
          document.getElementById('view').focus()
        })
    }
    const n = rec.node
    rec.action = action
    rec.frame = frame
    rec.at = drawn++
    if (id === ring) css = ringed + css
    if (rec.parent !== parent) {
      parent.appendChild(n)
      rec.parent = parent
    }
    if (rec.css !== css) {
      n.style.cssText = base + css
      rec.css = css
    }
    if (rec.text !== text && text !== '') {
      n.textContent = text
    } else if (!text && rec.text) n.textContent = ''
    rec.text = text
    return n
  }
  function button(parent, id, label, key, active = false, extra = '') {
    return el(
      parent,
      id,
      'position:static;z-index:auto;min-height:44px;min-width:44px;flex:0 0 auto;padding:6px 12px;cursor:pointer;pointer-events:auto;touch-action:manipulation;-webkit-tap-highlight-color:transparent;border-radius:6px;font:700 14px/1.24 system-ui;background:' +
        (active ? amber : '#1a3041') +
        ';color:' +
        (active ? ink : paper) +
        ';border:1px solid ' +
        (active ? '#ffd18b' : '#6f95ac42') +
        ';' +
        extra,
      label,
      key,
    )
  }
  function draw(u) {
    frame++
    ring = u.ring
    const { s, tool, tab } = u,
      { power: p } = s
    const w = window.innerWidth,
      h = window.innerHeight,
      { compact, sheet, flat, stage, panelWidth, panelHeight } = layout(w, h, tab),
      small = stage < 600,
      tight = compact && tab && !sheet
    const margin = compact ? 6 : 16
    const abs = 'position:absolute;',
      inset = (name) => name + ':max(' + margin + 'px,env(safe-area-inset-' + name + ',0px));',
      left = inset('left'),
      top = inset('top'),
      right = inset('right'),
      bottom = inset('bottom'),
      stageEdge = tight ? 'right:' + (panelWidth + 12) + 'px;' : right
    el(
      root,
      'vignette',
      abs +
        'inset:0;background:radial-gradient(ellipse 78% 76% at 50% 44%,transparent 52%,#03102087 100%)',
    )
    if (u.menu) {
      menu(u, root, el, button)
      hideUnused()
      return
    }
    const rail = el(
      root,
      'rail',
      abs +
        left +
        top +
        group +
        (compact ? stageEdge + 'justify-content:space-between;gap:3px;padding:3px' : ''),
    )
    function metric(id, title, value, color, key, ratio) {
      const fraction = (clamp(ratio, 0, 1) * 100).toFixed(1) + '%'
      const bar =
        ';background:linear-gradient(to right,' +
        color +
        ' ' +
        fraction +
        ',#344959 ' +
        fraction +
        ') center bottom/78% 2px no-repeat'
      button(
        rail,
        id,
        title + '\n' + value,
        key,
        false,
        'order:-2;flex:auto;min-height:46px;padding:2px ' +
          (compact ? (stage < 350 ? 2 : 5) : 16) +
          'px;white-space:pre;background:transparent;border:0;border-radius:0;border-right:1px solid #385060;font:700 ' +
          (compact ? (stage < 350 ? 11 : 12) : 14) +
          'px/1.45 ' +
          mono +
          ';text-align:left;color:' +
          color +
          bar,
      )
    }
    metric('shipped', 'LIFT', s.shipped + '/60', amber, 'lift', s.shipped / 60)
    metric('stock', 'STOCK', s.stock + '/40', paper, 'lift', s.stock / 40)
    metric(
      'grid',
      'POWER',
      (p.spare >= 0 ? '+' : '') + p.spare + ' kW',
      p.spare < 0 ? '#ff8976' : ice,
      'power',
      p.spare / Math.max(20, p.supply - 12),
    )
    if (stage >= 413)
      metric(
        'cave',
        'SHELF',
        s.disturbance + '%',
        s.resonance ? amber : ice,
        'routes',
        s.disturbance / 100,
      )
    const speed = compact ? rail : el(root, 'speedbar', abs + right + top + group)
    if (stage > 515)
      el(speed, 'time', 'order:-1;padding:0 12px;font:bold 16px ' + mono, clock(s.tick))
    const keyCss = compact ? 'width:44px;padding:0;font-size:16px;' : ''
    button(speed, 'pause', u.paused ? '▶' : 'Ⅱ', 'pause', u.paused, keyCss)
    if (compact)
      button(
        speed,
        'speed',
        u.speed + '×',
        String(u.speed === 4 ? 1 : u.speed * 2),
        u.speed > 1,
        keyCss,
      )
    else for (const n of [1, 2, 4]) button(speed, 'speed' + n, n + '×', String(n), u.speed === n)
    button(speed, 'menu', '☰', 'menu', false, keyCss)
    const rows = el(
      root,
      'hintbox',
      abs +
        left +
        'z-index:4;top:' +
        (compact ? 64 : 84) +
        'px;max-width:' +
        Math.min(stage - margin * 2, compact ? 375 : 455) +
        'px;display:grid;gap:4px;',
    )
    const n = alert(u)
    const critical = u.paused || s.resonance || s.power.spare < 0 || u.slot.status === 'error'
    const planning = compact && !!tab
    if ((!s.settings.skip || (s.shipped === 60 && !s.free)) && !planning && !(flat && critical)) {
      const [message, key] = hint(s)
      button(
        rows,
        'hint',
        message + '   ›',
        key,
        false,
        panel +
          'border-left:4px solid ' +
          amber +
          ';text-align:left;font-size:' +
          (small || flat ? 13 : 15) +
          'px',
      )
    }
    if ((u.paused || n) && (!planning || critical || u.note) && (!flat || critical || u.note))
      button(
        rows,
        'notice',
        u.paused
          ? 'Paused   /   ' +
              s.commands.length +
              ' order' +
              (s.commands.length === 1 ? '' : 's') +
              ' pending'
          : n[0],
        u.paused ? 'pause' : n[1],
        false,
        'color:' + ice + ';text-align:left;background:' + dark,
      )
    if (u.pad && !s.settings.skip && !flat)
      el(
        rows,
        'padHint',
        'padding:6px 10px;border-radius:6px;font-size:13px;color:' + dim + ';background:' + dark,
        legend(u),
      )
    if (!compact && !tab) {
      const prod = el(root, 'plant', abs + right + bottom + group)
      button(
        prod,
        'line',
        'ORE  ' + s.raw + '/24   /   ' + s.stats.rpm + ' PL/min',
        'crusher',
        false,
        'background:transparent;border:0;color:' + dim + ';font:700 13px ' + mono,
      )
    }
    const dock = el(
      root,
      'tools',
      abs +
        bottom +
        group +
        (compact
          ? stage <= 580
            ? left + stageEdge
            : stageEdge + 'width:370px;'
          : 'left:50%;transform:translateX(-50%);'),
    )
    for (const key of ['inspect', 'dig', 'build', 'fleet'])
      button(
        dock,
        key,
        cap(key),
        key,
        key === 'fleet' ? tab === key : key === tool && tab !== 'fleet',
        compact
          ? 'padding:4px 2px;flex:1;font-size:' + (stage < 350 ? 13 : 14) + 'px;'
          : 'min-width:88px',
      )
    if (compact && !tab) {
      const quick = el(
        root,
        'quick',
        abs +
          left +
          (stage <= 580 ? 'bottom:calc(68px + env(safe-area-inset-bottom,0px));' + right : bottom) +
          'display:flex;gap:4px;align-items:center;',
      )
      for (const [k, label] of [
        ['left', '↶'],
        ['home', '⌂'],
        ['right', '↷'],
      ])
        button(quick, 'q' + k, label, k, false, 'font-size:19px;background:' + dark)
      if (stage <= 515)
        el(
          quick,
          'smallTime',
          'margin-left:auto;font:bold 13px ' +
            mono +
            ';padding:5px;border-radius:4px;background:' +
            dark,
          clock(s.tick),
        )
      if (stage <= 580 || stage >= 690)
        button(
          quick,
          'routeQuick',
          stage < 413 ? 'Shelf  ' + s.disturbance + '%' : 'Routes',
          'routes',
          false,
          'padding:6px 9px;color:' + (s.resonance ? amber : ice) + ';background:' + dark,
        )
    }
    if (!compact) {
      const nav = el(root, 'nav', abs + bottom + left + group)
      for (const [k, label] of [
        ['left', '↶'],
        ['home', '⌂'],
        ['right', '↷'],
        ['out', '−'],
        ['in', '+'],
      ])
        if (w > 960 || k === 'home') button(nav, k, label, k, false, 'font-size:19px')
      if (w > 1170) button(nav, 'overview', 'Map', 'overview')
    }
    if (!flat && !sheet && s.trucks.length > 1 && tool === 'inspect') {
      for (const t of s.trucks) {
        const pos = objects.get(t.id).position
        const [x, y] = cam.screen(pos.x, pos.z, 1.88)
        if (y < 100 || x < 34 || x > w - 34 || y > h - 74) continue
        const color = t.cargo ? amber : ice
        el(
          root,
          'unit' + t.id,
          abs +
            'left:' +
            Math.round(x) +
            'px;top:' +
            Math.round(y) +
            'px;transform:translate(-50%,-100%);padding:2px 6px;border-radius:4px;background:#08141dea;border-left:2px solid ' +
            color +
            ';color:' +
            paper +
            ';font:bold 12px ' +
            mono +
            ';white-space:nowrap;',
          t.id + (t.cargo ? '   +' + t.cargo : ''),
        )
      }
    }
    for (const [id, i] of [
      ['A', s.map.a],
      ['B', s.map.b],
    ]) {
      const [x, y] = cam.screen(X(i), Z(i), 2.28)
      if (
        x > 0 &&
        x < stage &&
        y > 85 &&
        y < h - 70 &&
        !(tab && flat) &&
        !(tab && sheet && y > h - panelHeight - 70)
      ) {
        const a = s.seams[id]
        el(
          root,
          'iron' + id,
          abs +
            'left:' +
            (compact ? clamp(x, 55, stage - 55) : x) +
            'px;top:' +
            y +
            'px;transform:translate(-50%,-100%);background:#101b24e8;padding:5px 9px;border-bottom:2px solid ' +
            amber +
            ';font:700 13px ' +
            mono +
            ';color:' +
            amber +
            ';white-space:nowrap;',
          id === 'B' && s.produced < 8
            ? '?  SIGNAL'
            : 'IRON ' +
                id +
                '   ' +
                a.ore +
                (a.ore < 24 && !compact ? '  / ' + Math.ceil(a.ore / 4) + ' loads' : ''),
        )
      }
    }
    if (tab) {
      const side = el(
        root,
        'side',
        abs +
          panel +
          'z-index:6;pointer-events:auto;overflow:auto;overscroll-behavior:contain;touch-action:pan-y;display:flex;flex-direction:column;' +
          (compact
            ? flat || h < 670
              ? 'padding:6px 8px;gap:4px;font-size:13px;'
              : 'padding:7px 10px;gap:6px;font-size:13px;'
            : 'padding:12px;gap:8px;') +
          (sheet
            ? left +
              right +
              'bottom:calc(68px + env(safe-area-inset-bottom,0px));max-height:' +
              panelHeight +
              'px;'
            : compact
              ? top + right + bottom + 'width:' + panelWidth + 'px;'
              : right + 'top:86px;max-height:' + (h - 180) + 'px;width:298px;'),
      )
      const panelKey = tab + (tab === 'fleet' ? u.track : '') + !!u.plan.length
      if (u.lastTab !== panelKey) side.scrollTop = 0
      u.lastTab = panelKey
      let order = 0
      function row(name, extra = '') {
        return el(
          side,
          name,
          'order:' +
            order++ +
            ';display:flex;align-items:center;gap:5px;flex-wrap:wrap;flex-shrink:0;' +
            extra,
        )
      }
      const split = 'flex:1;padding:4px 3px;min-width:44px;font-size:13px;'
      function title(label) {
        const r = row(
          'heading',
          compact ? 'position:sticky;top:-7px;background:#0b1825;z-index:2;flex-wrap:nowrap;' : '',
        )
        el(r, 'title', 'font:800 ' + (compact ? 17 : 19) + 'px system-ui;flex:1;', label)
        if (compact && tab === 'fleet')
          button(
            r,
            'mapBtn',
            panelWidth < 260 && !sheet ? 'Routes' : 'Route planner',
            'routes',
            false,
            'color:' + ice + ';padding:4px 8px;font-size:13px;',
          )
        if (compact && tab === 'routes')
          button(r, 'fleetLink', 'Fleet', 'fleet', false, 'color:' + ice)
        button(r, 'close', '×', 'cancel', false, 'order:3;font-size:21px;width:44px;padding:0;')
      }
      function text(id, value, color = dim) {
        el(side, id, 'order:' + order++ + ';color:' + color + ';flex-shrink:0;', value)
      }
      function wide(id, label, key = id, active = false) {
        button(side, id, label, key, active, 'order:' + order++ + ';width:100%;')
      }
      if (tab === 'dig' || tab === 'build') {
        title(tab === 'dig' ? 'Excavation' : 'Generator')
        if (u.plan.length) {
          const check = preview(
            s,
            tab === 'dig' ? 'cut' : 'build',
            tab === 'dig' ? { cells: u.plan } : { cell: u.sel },
          )
          if (tab === 'build')
            text(
              'footprint',
              '1 tile   /   6 plates   /   +24 kW\nGrid link on all four sides. ' +
                (check.ok ? 'Routes stay open.' : ''),
              ice,
            )
          if (check.cells)
            text(
              'estimate',
              check.cells.length +
                ' cells   /   ' +
                check.cells.length * 3 +
                ' s   /   ' +
                cutRisk(s, u.planName, check.cells),
              ice,
            )
          if (u.planName === 'quiet' && !compact)
            text('quietOrder', 'Enable quiet return for Iron B.')
          if (check.reason) text('why', check.reason, amber)
          if (compact) {
            const actions = row('planActions')
            button(actions, 'cancel', 'Cancel', 'cancel', false, split)
            if (check.ok || u.paused) button(actions, 'confirm', 'Confirm', 'confirm', true, split)
          } else {
            if (check.ok || u.paused) wide('confirm', 'Confirm', 'confirm', true)
            wide('cancel', 'Cancel preview', 'cancel')
          }
        } else if (tab === 'dig') {
          text(
            'help',
            u.pad
              ? 'Hold ' + u.pad.ok + ' at the end of a road and move into the basalt.'
              : compact
              ? 'Tap adjacent tiles or drag from a road.'
              : 'Drag from a road into the basalt. Confirm the highlighted cut.',
          )
          if (compact) {
            const cuts = row('quickPlans')
            if (!reached(s, 'A')) button(cuts, 'opening', 'Preview A', 'opening', true, split)
            button(cuts, 'routesBtn', 'Plan Iron B', 'routes', false, split)
          } else {
            if (!reached(s, 'A')) wide('opening', 'Preview path to A', 'opening', true)
            wide('routesBtn', 'Plan route to Iron B', 'routes')
          }
        } else text('help', 'Select an open tile.   6 plates   /   +24 kW')
        if (s.cuts.length && tab === 'dig')
          wide('cancelCut', 'Cancel ' + s.cuts.length + ' queued cuts')
      } else if (tab === 'fleet') {
        title('Fleet')
        if (!compact)
          text(
            'rates',
            s.stats.rpm + ' plates / min    ' + (s.stats.wait / 10).toFixed(1) + ' s waiting / min',
            ice,
          )
        const selected = s.trucks.find((t) => t.id === u.track) || s.trucks[0]
        if (compact) {
          const choices = row('fleetChoices')
          let offered = false
          for (const id of ['H01', 'H02', 'H03']) {
            const t = s.trucks.find((t) => t.id === id)
            if (t) button(choices, 'find' + id, id, 'find:' + id, selected === t, split)
            else if (!offered) {
              const cost = id === 'H02' ? 4 : 8
              button(
                choices,
                'buy' + id,
                '+ ' + id + ' / ' + cost + ' pl',
                'buy:' + id,
                false,
                split + 'flex:1.55;color:' + (s.stock >= cost ? amber : dim),
              )
              offered = true
            }
          }
        }
        for (const t of compact ? [selected] : s.trucks) {
          const v = info(s, t.id)
          const r = row(t.id)
          if (!compact)
            button(
              r,
              'find' + t.id,
              t.id,
              'find:' + t.id,
              false,
              'color:' + (u.track === t.id ? ice : paper),
            )
          el(
            r,
            'state' + t.id,
            'flex:1;font:700 13px ' + mono,
            phase[t.phase] +
              ' ' +
              (t.target || '') +
              '   ' +
              t.cargo +
              '/4\nETA ' +
              (v.eta / 10).toFixed(1) +
              ' s   Last ' +
              (t.lastCycle / 10).toFixed(1) +
              ' s',
          )
          const modes = row('modes' + t.id)
          for (const k of ['auto', 'A', 'B', 'park'])
            button(
              modes,
              t.id + k,
              cap(k),
              'assign:' + t.id + ':' + k,
              (t.pending || t.mode) === k,
              'flex:1;padding:4px',
            )
          if (t.pending || v.reason)
            text(
              'wait' + t.id,
              t.pending ? 'After unloading   /   ' + cap(t.pending) : v.reason,
              ice,
            )
          if (t.id !== 'H01' && t.mode === 'park' && t.phase === 'idle')
            wide(
              'scrap' + t.id,
              'Scrap ' + t.id + '   +' + (t.id === 'H02' ? 4 : 8) + ' plates',
              'scrap:' + t.id,
            )
        }
        if (compact) {
          text(
            'rates',
            s.stats.rpm + ' plates/min  •  ' + (s.stats.wait / 10).toFixed(1) + ' s wait/min',
            ice,
          )
          wide('parkAll', 'Park all trucks', 'park')
        }
        if (!compact)
          for (const id of ['H02', 'H03'])
            if (!s.trucks.some((t) => t.id === id)) {
              const price = id === 'H02' ? 4 : 8
              wide(
                'buy' + id,
                'Hire ' + id + '   /   ' + price + ' plates',
                'buy:' + id,
                s.stock >= price,
              )
              break
            }
        if (u.track) {
          const t = s.trucks.find((t) => t.id === u.track)
          if (t) {
            const values = [t.stats.moving, t.stats.servicing, t.stats.queued, t.stats.idle]
            const plot = row('timeUse')
            plot.style.gap = '0'
            for (let i = 0; i < 4; i++) {
              el(
                plot,
                'class' + i,
                'height:5px;flex:' +
                  values[i] +
                  ';background:' +
                  ['#50dfcf', '#699cd4', '#ffb547', '#4c6477'][i],
              )
            }
            text(
              'timeLegend',
              t.id +
                '   Travel / service / queue / idle\n' +
                values.map((n) => clock(n)).join('   '),
              dim,
            )
          }
        }
        if (!compact) {
          wide('mapBtn', 'Route planner', 'routes')
          wide('parkAll', 'Park all trucks', 'park')
        }
      } else if (tab === 'routes') {
        title('Iron B')
        text(
          'readB',
          s.seams.B.ore + ' ore   /   Shelf ' + s.disturbance + '%   /   Peak ' + s.peak + '%',
          ice,
        )
        const plans = compact && row('paths', 'align-items:stretch;flex-wrap:nowrap;')
        for (const key of ['short', 'quiet']) {
          const n = [...START, ...s.map[key]].filter(
            (i) => !s.roads[i] && !s.cuts.includes(i),
          ).length
          if (compact) {
            const duration = n
              ? n + ' tiles / ' + n * 3 + ' s'
              : s.map[key].every((i) => s.roads[i])
                ? 'Open'
                : 'Queued'
            const risk = key === 'short' ? '+' + CROSSING + ' / load' : 'Bypass shelf'
            const label = cap(key) + '\n' + duration + '\n' + risk
            const style =
              split +
              'line-height:1.5;background:#172c3c;border-top:2px solid ' +
              (key === 'short' ? amber : ice) +
              ';color:' +
              (key === 'short' ? amber : ice) +
              ';'
            if (n) button(plans, key, label, key, false, style)
            else
              el(
                plans,
                key + 'Done',
                style + 'text-align:center;font-weight:700;border-radius:5px;',
                label,
              )
            continue
          }
          if (n) wide(key, cap(key) + '   /   ' + n + ' tiles   /   ' + n * 3 + ' s')
          else
            text(
              key + 'Done',
              cap(key) +
                ' route   /   ' +
                (s.map[key].every((i) => s.roads[i]) ? 'Open' : 'Queued'),
              ice,
            )
          text(
            key + 'Info',
            key === 'short'
              ? '+' + CROSSING + ' disturbance per loaded crossing'
              : 'Bypass the living shelf.',
            key === 'short' ? amber : ice,
          )
        }
        const toggles = compact && row('bypassOptions')
        for (const id of ['B', 'A']) {
          const on = s.seams[id].quiet
          if (compact)
            button(
              toggles,
              'bypass' + id,
              'Quiet return ' + id + ' ' + (on ? 'ON' : 'OFF'),
              'bypass:' + id,
              on,
              split,
            )
          else
            wide(
              'bypass' + id,
              'Quiet return ' + id + '   ' + (on ? 'ON' : 'OFF'),
              'bypass:' + id,
              on,
            )
        }
        if (s.seams.B.quiet && !quietReady(s, 'B'))
          text('pending', 'Using the old road until a quiet route opens.', amber)
        if (!compact) wide('fleetLink', 'Dispatch trucks', 'fleet')
      } else if (tab === 'lift') {
        title('Evacuation lift')
        text('goal', s.shipped + ' / 60 plates shipped   •   20 kW for 15 s')
        text(
          'liftCount',
          s.shipped === 60
            ? 'Power held   ' + (s.hold / 10).toFixed(1) + ' / 15 s'
            : s.produced + ' produced   /   ' + s.stock + ' in stock',
          ice,
        )
        if (compact) {
          const shipping = row('shipping')
          if (s.shipped < 60)
            button(
              shipping,
              'ship',
              'Ship now / ' + Math.min(s.stock, 60 - s.shipped),
              'ship',
              true,
              split,
            )
          else
            button(
              shipping,
              'standby',
              'Auto standby ' + (s.standby ? 'ON' : 'OFF'),
              'standby',
              s.standby,
              split,
            )
          button(
            shipping,
            'surplus',
            'Surplus ' + (s.surplus ? 'ON' : 'OFF'),
            'surplus',
            false,
            split,
          )
        } else {
          wide('ship', 'Ship now   /   ' + s.stock, 'ship', true)
          wide('surplus', 'Ship surplus   ' + (s.surplus ? 'ON' : 'OFF'))
        }
        const r = row('hold')
        button(r, 'lower', '−', 'lower')
        el(r, 'keep', 'flex:1;text-align:center', s.reserve + ' held back')
        button(r, 'raise', '+', 'raise')
        if (s.shipped === 60 && !compact)
          wide('standby', 'Auto standby   ' + (s.standby ? 'ON' : 'OFF'), 'standby', s.standby)
        wide('gridBtn', 'Site grid', 'power')
      } else if (tab === 'power' || tab === 'reactor') {
        title('Site grid')
        const shortPanel = compact && (flat || h < 670)
        text(
          'balance',
          shortPanel
            ? p.demand + ' kW demand / ' + p.supply + ' kW supply'
            : p.demand + ' kW requested   /   ' + p.supply + ' kW supplied',
          ice,
        )
        text(
          'countdown',
          s.shipped === 60
            ? 'Lift power   ' + (s.hold / 10).toFixed(1) + ' / 15 s'
            : 'Lift needs 20 spare kW for 15 s',
          amber,
        )
        if (!shortPanel)
          text(
            'loads',
            'Life support   12 kW   /   Haulers   ' +
              s.trucks.filter(
                (t) =>
                  t.phase !== 'idle' ||
                  (t.mode !== 'park' && !(s.shipped === 60 && s.standby && !s.free)),
              ).length *
                6 +
              ' kW',
          )
        let switches
        for (const [id, kw] of [
          ['depot', 6],
          ['belt', 4],
          ['crusher', 18],
          ['cutter', 8],
        ]) {
          if (compact) {
            if (id === 'depot' || id === 'crusher') switches = row('group' + id)
            button(
              switches,
              'sw' + id,
              cap(id) + '   ' + kw + ' kW\n' + (s.enabled[id] ? (p[id] ? 'ON' : 'IDLE') : 'OFF'),
              'switch:' + id,
              false,
              split + 'color:' + (s.enabled[id] ? ice : amber),
            )
            continue
          }
          wide(
            'sw' + id,
            cap(id) + '   ' + kw + ' kW     ' + (s.enabled[id] ? (p[id] ? 'ON' : 'IDLE') : 'OFF'),
            'switch:' + id,
          )
        }
        if (compact) {
          const gridActions = row('gridActions')
          button(gridActions, 'park', 'Park fleet', 'park', false, split)
          if (s.shipped === 60)
            button(
              gridActions,
              'autoBtn',
              'Standby ' + (s.standby ? 'ON' : 'OFF'),
              'standby',
              s.standby,
              split,
            )
          else button(gridActions, 'construct', '+24 kW / 6 pl', 'build', false, split)
          if (shortPanel) text('loads', 'Life support 12 kW  •  6 kW per hauler')
        } else {
          if (s.shipped === 60)
            wide('autoBtn', 'Auto standby   ' + (s.standby ? 'ON' : 'OFF'), 'standby', s.standby)
          wide('park', 'Park all trucks')
          wide('construct', 'Build generator   /   6 plates', 'build')
        }
      } else if (tab === 'generator') {
        const gen = s.generators.find((g) => g.cell === u.sel)
        if (gen) {
          title('Generator ' + gen.id)
          text('link', 'Grid output   ' + (gen.on ? 24 : 0) + ' kW')
          wide('toggleGen', gen.on ? 'Switch off' : 'Switch on', 'switch:' + gen.id)
          wide('remove', 'Remove   /   +6 plates')
        }
      } else {
        title(cap(tab))
        text('cell', 'Grid   ' + (u.sel % 32) + ', ' + (u.sel >> 5))
        if (['belt', 'crusher', 'depot'].includes(tab)) {
          text(
            'machine',
            'Hopper  ' +
              s.raw +
              '/24   •   Output  ' +
              s.output +
              '/4\nCrusher  ' +
              Math.floor(s.crusherWork / 1.2) +
              '%   •   Belt  ' +
              s.beltPlate,
          )
          const flow = tab === 'belt' ? s.beltWork / 20 : s.crusherWork / 120
          text(
            'flow',
            tab === 'belt'
              ? 'Transfer   /   2 s'
              : tab === 'depot'
                ? 'Hopper to crusher   /   2 ore per plate'
                : s.resonance
                  ? 'Half speed   /   12 s per plate'
                  : 'Full speed   /   6 s per plate',
            ice,
          )
          el(
            side,
            'work',
            'order:' +
              order++ +
              ';height:6px;flex-shrink:0;background:linear-gradient(to right,' +
              amber +
              ' ' +
              Math.floor(flow * 100) +
              '%,#304454 ' +
              Math.floor(flow * 100) +
              '%);',
          )
          text('block', obstruction(s, tab) || '', amber)
        }
        if (tab === 'iron A') {
          text('iron', s.seams.A.ore + ' ore   /   ' + s.seams.A.reserved + ' reserved')
          wide('autoA', 'Assign H01 to A', 'assign:H01:A')
        }
        if (tab === 'basalt') wide('cutHere', 'Dig here', 'cutHere')
        if (tab === 'road') wide('buildHere', 'Build here', 'buildHere')
        if (tab in s.enabled)
          wide('toggle', s.enabled[tab] ? 'Switch off' : 'Switch on', 'switch:' + tab)
        wide('fleetBtn', 'Fleet', 'fleet')
      }
    } else u.lastTab = ''
    hideUnused()
  }
  function hideUnused() {
    for (const rec of nodes.values())
      if (rec.frame !== frame && rec.css !== null) {
        rec.node.style.display = 'none'
        rec.css = null
      }
  }
  return Object.assign(draw, {
    /** The buttons on the screen in the order they were drawn, for a gamepad. */
    buttons: () =>
      [...nodes]
        .filter(([, rec]) => rec.action && rec.frame === frame)
        .sort(([, a], [, b]) => a.at - b.at)
        .map(([id, { node, action, parent }]) => ({
          id,
          node,
          action,
          panel: !!parent.closest('#ds-side') && parent.id !== 'ds-heading',
        })),
    reveal: (id) => nodes.get(id)?.node.scrollIntoView?.({ block: 'nearest' }),
  })
}
