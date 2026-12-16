import { test } from 'node:test'
import assert from 'node:assert/strict'
import { soundBank } from '../tools/sound.mjs'

test('game audio stays local, layers flight stems and releases loops on pause and restart', async t => {
  const sounds = soundBank()
  assert.equal(Object.keys(sounds).length, 21)
  assert.ok(JSON.stringify(sounds).length < 1024 * 1024)
  const ids = new Map(Object.entries(sounds).map(([id, uri]) => [uri, id]))
  const live = new Map()
  let serial = 0
  const cues = []
  globalThis.softn = { audio: {
    async play(src, { volume, loop }) {
      const id = ids.get(src)
      assert.ok(id)
      const handle = 'sound-' + ++serial
      if (loop) live.set(handle, { id, volume })
      else cues.push(id)
      return { handle }
    },
    setGain(handle, volume) { live.get(handle).volume = volume },
    stop(handle) { live.delete(handle) },
  } }
  t.after(() => { delete globalThis.softn })
  const { bindAudio, cue, music } = await import('../src/audio.ts')
  bindAudio(sounds)
  let time = 0
  async function mix(scene) {
    for (let i = 0; i < 14; i++) {
      music(time += .1, scene, .8, .9)
      await Promise.resolve()
    }
    return [...live.values()].filter(track => track.volume > 0).map(track => track.id).sort()
  }
  assert.deepEqual(await mix('title'), ['breeze', 'quay'])
  for (const id of ['arch', 'feather', 'sun', 'meow']) cue(id)
  assert.deepEqual(cues, ['arch', 'feather', 'sun', 'meow'])
  const stems = ['breeze', 'sail']
  assert.deepEqual(await mix('flight0'), stems)
  for (const [i, id] of ['drums', 'flute', 'chimes'].entries()) {
    stems.push(id)
    assert.deepEqual(await mix('flight' + (i + 1)), stems.sort())
  }
  assert.deepEqual(await mix('pause'), [])
  assert.equal(live.size, 0)
  music(time += .1, 'tower', 1, 1)
  bindAudio(sounds)
  await Promise.resolve()
  assert.equal(live.size, 0)
})
