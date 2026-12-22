// A game of this folder as a page without a picture, for its tests: the SDK's own game and
// gamepad, the script, and somebody who presses buttons, keys and the mouse.
import { JSDOM } from 'jsdom'
import { Game, gamepadButtons } from '@softn/game'

const ids = ['score', 'restart', 'message', 'pad']

/** `fetch` answers for the backend, and `mouse` is what a browser says when it is asked for the mouse. */
export async function openPage(t, { project, createHooks, fetch, session, mouse, width = 1280, height = 720 }) {
  const { window } = new JSDOM('<canvas id="view" tabindex="0"></canvas>' + ids.map(id => `<div id="${id}"></div>`).join(''), { url: 'http://localhost/' })
  const { document } = window
  Object.assign(window, { fetch, matchMedia: () => ({ matches: false }) })
  for (const [name, value] of [['innerWidth', width], ['innerHeight', height]]) Object.defineProperty(window, name, { value, writable: true })
  const before = new Map(), silent = { play: async () => ({ played: false }), stop() {}, setGain() {}, stopAll() {}, setVolume() {} }
  for (const [name, value] of Object.entries({ window, document, fetch, localStorage: window.localStorage, matchMedia: window.matchMedia, softn: { audio: silent } })) {
    before.set(name, Object.getOwnPropertyDescriptor(globalThis, name))
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })
  }
  let holder = null
  /** The browser hands the mouse over, or takes it back. */
  const lend = to => { holder = to; document.dispatchEvent(new window.Event('pointerlockchange')) }
  Object.defineProperty(document, 'pointerLockElement', { get: () => holder })
  document.exitPointerLock = () => { if (holder) lend(null) }
  let asked = 0
  if (mouse) window.HTMLElement.prototype.requestPointerLock = async function () {
    asked++
    const error = mouse()
    if (error) throw Object.assign(new Error(error), { name: error })
    lend(this)
  }

  // Made as for a simulation, which loads no models, and played as on a page.
  const hooks = createHooks(), game = new Game(structuredClone(project), { ...hooks, session }, undefined, false, true)
  Object.defineProperty(game, 'headless', { value: false })
  t.after(() => {
    game.dispose()
    window.close()
    for (const [name, old] of before) {
      if (old) Object.defineProperty(globalThis, name, old)
      else delete globalThis[name]
    }
  })
  game.restart()
  while (game.preparingPhysics) game.preparePhysics()

  // As the SDK does on a page: what was used last, before the script hears of it.
  const takeUp = device => { game.input.device = device }
  window.addEventListener('keydown', e => { takeUp('keys'); game.setKey(e.key.toLowerCase(), true) }, true)
  window.addEventListener('keyup', e => game.setKey(e.key.toLowerCase(), false), true)
  window.addEventListener('pointerdown', e => takeUp(e.pointerType === 'touch' ? 'touch' : 'keys'), true)
  let pads = []
  const shown = e => { for (let n = e; n?.style; n = n.parentElement) if (n.style.display === 'none') return false; return !!e }
  const page = {
    game, window, document, lend,
    held: () => holder !== null,
    asked: () => asked,
    async frame(n = 1, dt = 1 / 60) {
      for (let i = 0; i < n; i++) {
        if (pads.length) {
          game.input.pad.read(pads, button => { takeUp('gamepad'); return hooks.gamepad?.(game, button) === true })
          if (game.input.pad.used) takeUp('gamepad')
        }
        game.step(dt)
        await new Promise(setImmediate)
      }
    },
    /** What is down and where the sticks lean, until the next call. */
    hold(buttons = [], { lx = 0, ly = 0, rx = 0, ry = 0 } = {}) {
      const down = [buttons].flat()
      pads = [{ mapping: 'standard', axes: [lx, ly, rx, ry], buttons: gamepadButtons.map(name => ({ pressed: down.includes(name), value: Number(down.includes(name)) })) }]
    },
    async tap(...buttons) { for (const button of buttons) { page.hold(button); await page.frame(2); page.hold(); await page.frame(2) } },
    async key(key) {
      const send = type => { const e = new window.KeyboardEvent(type, { key, bubbles: true, cancelable: true }); document.body.dispatchEvent(e); return e }
      const down = send('keydown')
      await page.frame(2)
      send('keyup')
      await page.frame(2)
      return down
    },
    async send(target, type, { x = 0, y = 0, dx = 0, dy = 0, kind = 'mouse' } = {}) {
      const e = new window.MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y })
      for (const [name, value] of Object.entries({ pointerId: 1, pointerType: kind, movementX: dx, movementY: dy })) Object.defineProperty(e, name, { value })
      target.dispatchEvent(e)
      await page.frame(1)
    },
    async click(target, kind) { for (const type of ['pointerdown', 'pointerup', 'click']) await page.send(target, type, { kind }) },
    $: selector => document.querySelector(selector),
    text(selector) { const e = document.querySelector(selector); return shown(e) ? e.textContent : '' },
    buttons: selector => [...document.querySelectorAll(selector)].filter(shown).map(b => b.textContent),
    /** The button that the gamepad is on. */
    marked: selector => [...document.querySelectorAll(selector)].filter(b => shown(b) && /3px/.test(b.style.outline)).map(b => b.textContent).join(),
  }
  await page.frame(3)
  return page
}
