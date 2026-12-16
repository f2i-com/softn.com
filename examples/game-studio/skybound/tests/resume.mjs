/** Five cold starts of the same exported file in a single browser context.
 * Only normal controls and the player's onscreen readouts drive the route. */
import assert from 'node:assert/strict'
import { copyFileSync } from 'node:fs'
import { dist } from '../tools/studio.mjs'
import { session } from './browser.mjs'

// Keep one immutable copy even if the project is rebuilt while QA is running.
copyFileSync(dist + 'Skybound.softn', dist + 'Recovery.softn')
const { open, browser } = await session()
let app = await open('Recovery')
const delay = ms => app.page.waitForTimeout(ms)
const tap = async k => { await app.key.press(k); await delay(180) }
const coords = async () => String(await app.say('#nav')).split('/').map(Number)
const check = async text => app.wait(text, '#quest')
async function move(x, z) {
  const keys = new Map([['w', false], ['a', false], ['s', false], ['d', false], ['Shift', false]])
  try {
    for (let i = 0; i < 210; i++) {
      const [px, pz] = await coords()
      const dx = x - px, dz = z - pz
      const distance = Math.hypot(dx, dz)
      assert.ok(Number.isFinite(distance), 'Open coordinates with N')
      if (distance < .69) return
      const desired = { w: dz < -.46, s: dz > .46, a: dx < -.46, d: dx > .46, Shift: distance > 2 }
      for (const [key, pressed] of keys) {
        if (pressed === desired[key]) continue
        if (pressed) await app.key.up(key)
        else await app.key.down(key)
        keys.set(key, !pressed)
      }
      await delay(45)
    }
    throw new Error('Blocked walking from ' + await coords() + ' to ' + [x, z])
  } finally {
    for (const [k, pressed] of keys) if (pressed) await app.key.up(k)
    await delay(120)
  }
}
async function path(...points) {
  for (const [x, z] of points) await move(x, z)
}
async function use(text) {
  await app.wait(text, '#prompt')
  await tap('e')
}
async function resume(label, quest, x, z) {
  if (label !== 'ending') await app.wait('Saved', '#save')
  await app.page.close()
  app = await open('Recovery')
  await app.wait('Continue', '#actions')
  await tap('Enter')
  await check(quest)
  await tap('n')
  await app.wait('/', '#nav')
  const [px, pz] = await coords()
  assert.ok(Math.hypot(x - px, z - pz) < .45, 'Wrong spawn ' + [px, pz])
  assert.doesNotMatch(await app.say('#prompt'), /Skip/)
  assert.doesNotMatch(await app.say('#save'), /Session only|interrupted/)
  await app.shot('resume-' + label)
  console.log(label, [px, pz], await app.say('#quest'))
}
async function fly(back = false) {
  await use('Board')
  await check('Hoop')
  await app.key.down('w')
  try { await check(back ? 'Ring the harbour' : 'Ring the three') }
  finally { await app.key.up('w') }
  await delay(320)
  await tap('n')
}
try {
  await app.wait('New Game', '#actions')
  await tap('o')
  await app.wait('Master', '#actions')
  await tap('1') // muted and reduced motion
  await tap('5')
  console.log('Settings', await app.say('#actions'))
  await tap('p')
  await tap('n')
  await check('Mend')
  await tap('n')
  await move(12, 4)
  await use('Quay coil')
  await check('1 / 3')
  await resume('coil', '1 / 3', 0, 14)
  await move(12, 4)
  assert.doesNotMatch(await app.say('#prompt'), /Quay coil/)
  await path([19, 3], [25, -3], [35, -10], [35, -19.4])
  await use('Mill coil')
  await path([36, -7], [27, -2], [19, 3], [5, 7], [-7, 7], [-14, 5], [-19, -7], [-22, -9])
  await use('Sail patch')
  await path([-19, 1], [-10, 5.5], [1.5, 5.3])
  await use('Repair')
  await resume('repair', 'Take the helm', 1.5, 5.6)
  assert.doesNotMatch(await app.say('#prompt'), /Repair/)
  await path([-3, 5], [-2.2, 4.25])
  await fly()
  await path([0, -5], [-4.8, -9])
  await use('Arch')
  await path([-4, -13], [0, -14])
  await use('Feather')
  await check('2 / 3')
  await resume('bells', '2 / 3', 0, -5)
  await path([0, -5], [4, -8], [5, -11])
  await use('Sun')
  await path([1.2, -15.7], [1.2, -19], [0, -25])
  await use('lens')
  await resume('light', 'Return to the helm', 0, -24.4)
  await path([1.2, -19], [1.2, -13.6], [-3, -11], [-1.3, -7], [0, -4], [0, 14], [-2, 20])
  await fly(true)
  await move(-6, 10)
  await use('Harbour')
  await app.wait('A wind', '#heading')
  await delay(350)
  await resume('ending', 'route is open', 1.5, 5.6)
  await move(-6, 10)
  assert.doesNotMatch(await app.say('#prompt'), /Harbour/)
  await tap('e')
  await check('route is open')
  assert.doesNotMatch(await app.say('#heading'), /A wind/)
  console.log('Five resumes passed')
} finally {
  if (!app.page.isClosed()) {
    console.log(await app.say('#sky'))
    await app.shot('resume-last')
  }
  await browser.close()
}
