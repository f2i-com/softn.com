const clamp = (v, a, b) => Math.min(b, Math.max(a, v))
const degree = 57.29578

/** Watches a ride, names what happens in it and gives it a score from 0 to 10. */
export function makeJudge(ride) {
  let way = 0, turned = 0, low = 0, high = 0, speed = 0, critical = 0, still = 0, raw = 0, tube = 0, done = {}, last = ''
  const judge = {
    /** What has just been done, for the display. */
    calls: [],
    moves: [],
    longest: 0,
    score: 0,
    /** How much a wave has to hold here for about six points. */
    par: 7.6,
    begin() {
      way = turned = still = raw = tube = 0
      done = {}
      last = ''
      judge.calls.length = judge.moves.length = 0
      judge.longest = judge.score = 0
    },
    /** Points for something that is not a turn, such as the take-off. */
    add,
    step(dt) {
      for (const e of ride.events) {
        if (e.kind === 'exit') {
          if (e.time > 0.7) {
            judge.longest = Math.max(judge.longest, e.time)
            add(e.time > 3.5 ? 'Deep tube' : e.time > 1.6 ? 'Tube' : 'Cover-up', 1.15 * e.time ** 1.15 * (0.75 + 0.4 * clamp(e.depth, 0, 1.6)), e.time.toFixed(1) + ' s')
          }
        } else if (e.kind === 'land') {
          const spin = Math.round((e.spin * degree) / 180) * 180
          const name = e.spin * degree > 300 ? 'Full rotation' : e.spin * degree > 190 ? 'Air reverse' : 'Air'
          if (e.time > 0.35) add(name, (1 + e.high * 0.75 + Math.max(0, spin - 90) / 130) * (e.off > 0.9 ? 0.6 : 1), e.high.toFixed(1) + ' m')
        }
      }
      if (ride.mode !== 'ride') {
        way = 0
        return
      }
      if (ride.covered) {
        tube += dt
        way = 0
        return
      }
      tube = 0
      const now = Math.abs(ride.turning) > 0.85 ? Math.sign(ride.turning) : 0
      if (now && now === way) {
        still = 0
        turned += Math.abs(ride.turning) * dt
        low = Math.min(low, ride.height)
        high = Math.max(high, ride.height)
        speed = Math.max(speed, ride.speed)
        critical = Math.max(critical, Math.exp(-((ride.phase + 0.15) ** 2) / 1.6))
      } else if (way && (now || (still += dt) > 0.12)) {
        close()
        way = 0
      }
      if (now && !way) {
        way = now
        turned = still = critical = 0
        low = high = ride.height
        speed = ride.speed
      }
    },
  }
  function close() {
    const angle = turned * degree,
      q = clamp((speed / 10.5) ** 1.3, 0.4, 1.4) * (0.55 + 0.7 * critical)
    if (way > 0) {
      if (low < 0.4 && angle > 45) {
        // A good turn at the bottom sets up what follows. It is hardly counted by itself.
        if (last === 'Cutback' && angle > 95) add('Roundhouse', 1 * q)
        else raw += 0.12 * q
        last = 'Bottom turn'
      }
      return
    }
    if (angle > 118) add('Cutback', 1.25 * q)
    else if (high > 0.72 && angle > 48) add(high > 0.93 ? 'Off the lip' : 'Snap', (high > 0.93 ? 1.1 : 0.85) * q)
    else if (high > 0.5 && angle > 45) add('Top turn', 0.5 * q)
  }
  function add(name, points, more = '') {
    // Doing the same thing again is worth less each time.
    const seen = done[name] ?? 0
    done[name] = seen + 1
    last = name
    const worth = points * 0.72 ** seen
    if (worth < 0.05) return
    raw += worth
    const before = judge.score
    judge.score = Math.min(10, Math.round(1000 * (1 - Math.exp(-raw / judge.par))) / 100)
    judge.moves.push(name)
    judge.calls.push({ name, more, points: judge.score - before })
  }
  return judge
}
