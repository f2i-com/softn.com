import { Scene } from 'three'
import { terrain } from '../src/terrain.js'
import { create } from '../src/sim.js'
import { large } from './large.mjs'
import { performance } from 'node:perf_hooks'
for (const s of [create(), large()]) {
  const land = terrain({ scene: new Scene() })
  const u = { plan: [], route: [], sel: -1, tool: 'dig', turn: 0 }
  const times = []
  for (let i = 0; i < 240; i++) {
    u.sel = 32 * (3 + Math.floor(i / 24)) + 3 + (i % 24)
    u.plan = [u.sel]
    const start = performance.now()
    land.draw(s, u)
    times.push(performance.now() - start)
  }
  times.sort((a, b) => a - b)
  console.log(
    s.roads.filter(Boolean).length +
      ' tiles. Preview median ' +
      times[120].toFixed(3) +
      ' ms, p95 ' +
      times[228].toFixed(3) +
      ' ms'
  )
}
