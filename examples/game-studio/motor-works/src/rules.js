/** The five parts of a car. Each is a job for one kind of shot. */
export const jobs = [
  { id: 'engine', name: 'Engine', todo: 'Hit the bumpers', need: 12 },
  { id: 'wheels', name: 'Wheels', todo: 'Spin the spinner', need: 16 },
  { id: 'gearbox', name: 'Gearbox', todo: 'Drop the targets', need: 4 },
  { id: 'exhaust', name: 'Exhaust', todo: 'Shoot the ramps', need: 2 },
  { id: 'paint', name: 'Paint', todo: 'Shoot the loops', need: 2 },
]
const saves = 9, combo = 4.5
export const thousands = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+$)/g, ' ')

/**
 * What the touches on the table are worth, and what happens next. `play` moves the balls.
 * `tell` gets everything that somebody should see or hear: ('say', text, small), ('sound', name), ('show', what).
 */
export function makeRules(tell) {
  let play
  const s = {
    scene: 'over', score: 0, ball: 0, balls: 3, job: 0, count: 0, done: false, fitted: [], cars: 0,
    lanes: [false, false, false], times: 1, skill: -1, oil: [false, false, false], kick: false, lock: false, locked: 0,
    multi: null, jackpot: 0, save: 0, again: false, extra: false, chain: 0, chained: 0, tilt: 0, tilted: false, hits: 0, bonus: 0,
  }
  const say = (text, small = '') => tell('say', text, small), sound = (name) => tell('sound', name)
  const need = () => jobs[s.job].need + (s.job === 2 || s.cars === 0 ? 0 : Math.min(3, s.cars) * Math.ceil(jobs[s.job].need / 4))
  const points = (n) => {
    if (s.tilted) return 0
    n *= s.multi === 'drive' ? 2 : 1
    s.score += n
    if (!s.extra && s.score >= 600000) {
      s.extra = s.again = true
      say('Extra ball')
      sound('extra')
    }
    return n
  }
  let scoopLeft = 0, refill = 0, raise = 0, queue = 0, shootIn = 0, after = 0, busy = null
  /** Work on the job of the moment. */
  function work(id, n = 1) {
    if (s.multi === 'drive' || s.done || jobs[s.job].id !== id || s.tilted) return
    s.count = Math.min(need(), s.count + n)
    if (s.count < need()) return
    s.done = true
    say(jobs[s.job].name + ' ready', 'Take it to the garage')
    sound('ready')
  }
  function shot(name, value) {
    s.chain = s.chained > 0 ? s.chain + 1 : 1
    s.chained = combo
    points(value)
    if (s.chain > 1) {
      say('Combo ' + s.chain, thousands(points(value * s.chain)))
      sound('combo')
    }
    if (!s.multi) return
    if (s.multi === 'drive') {
      say('Jackpot', thousands(points(20000)))
      sound('jackpot')
    } else if (s.jackpot < 2 && (name === 'left' || name === 'right') && s.last !== name) {
      s.last = name
      s.jackpot++
      say('Jackpot', thousands(points(30000)))
      sound('jackpot')
      if (s.jackpot === 2) say('Super jackpot is lit', 'Shoot the garage')
    }
  }
  /** The garage does one thing for each ball: the most important one. */
  function garage() {
    if (s.tilted) return (scoopLeft = 0.6)
    if (s.multi === 'shift' && s.jackpot === 2) {
      s.jackpot = 0
      s.last = null
      say('Super jackpot', thousands(points(100000)))
      sound('super')
      tell('show', 'super')
      scoopLeft = 1.8
    } else if (s.done) fit()
    else if (s.lock && !s.multi) {
      s.lock = false
      s.oil.fill(false)
      s.locked++
      points(10000)
      if (s.locked < 2) {
        say('Ball locked', 'One more starts the full shift')
        sound('lock')
        play.balls.splice(play.balls.findIndex((b) => b.held), 1)
        serve(true)
        s.save = Math.max(s.save, saves)
      } else {
        s.locked = 0
        Object.assign(s, { multi: 'shift', jackpot: 0, last: null, save: 12 })
        say('Full shift', 'Three balls: shoot the ramps')
        sound('multi')
        tell('show', 'multi')
        queue = 2
        scoopLeft = 2.4
      }
    } else {
      const gift = Math.floor(Math.random() * 4)
      if (gift === 0 && !s.kick) {
        s.kick = true
        say('Kickback lit', 'From the toolbox')
      } else if (gift === 1 && s.times < 5) {
        s.times++
        say('Bonus ' + s.times + 'X', 'From the toolbox')
      } else if (gift === 2 && !s.multi && s.job !== 2 && s.count < need() - 1) {
        say(jobs[s.job].name + ' moves on', 'From the toolbox')
        work(jobs[s.job].id)
      } else say('Toolbox', thousands(points(7500)))
      points(2500)
      sound('box')
      scoopLeft = 1.3
    }
  }
  function fit() {
    const { id, name } = jobs[s.job]
    s.fitted.push(id)
    s.done = false
    s.count = 0
    points(40000 + s.cars * 10000)
    tell('show', 'fit', id)
    sound('fit')
    scoopLeft = 3.2
    if (s.fitted.length < jobs.length) {
      s.job = jobs.findIndex((j) => !s.fitted.includes(j.id))
      say(name + ' fitted', 'Next: ' + jobs[s.job].todo.toLowerCase())
      return
    }
    // The car is complete, and is driven.
    Object.assign(s, { multi: 'drive', jackpot: 0, save: 22, locked: 0 })
    queue = 3
    scoopLeft = 4.2
    say('Test drive', 'Everything counts double')
    sound('drive')
    tell('show', 'drive')
  }
  function delivered() {
    s.cars++
    s.fitted = []
    s.job = s.count = 0
    say('Car ' + s.cars + ' delivered', thousands(points(150000 * s.cars)))
    sound('delivered')
    tell('show', 'delivered')
  }
  /** Another ball on the plunger. With `auto` the machine shoots it. */
  function serve(auto) {
    play.serve()
    if (auto) shootIn = 0.7
  }
  function ball() {
    Object.assign(s, { scene: 'play', lanes: [false, false, false], times: 1, skill: Math.floor(Math.random() * 3), kick: true, save: 0, fresh: true, tilt: 0, tilted: false, hits: 0, bonus: 0, multi: null, chained: 0 })
    say(s.again ? 'Shoot again' : 'Ball ' + s.ball, s.done ? 'Take it to the garage' : jobs[s.job].todo)
    s.again = false
    serve(false)
    tell('show', 'ball')
  }
  function drained() {
    const left = play.balls.length + queue
    if (s.save > 0 && !s.tilted) {
      if (left) queue++
      else {
        say('Ball saved')
        sound('save')
        serve(true)
      }
      return
    }
    if (left === 1 && s.multi) {
      if (s.multi === 'drive') delivered()
      else say('Shift is over')
      s.multi = null
    }
    if (left) return
    s.scene = 'bonus'
    s.bonus = s.tilted ? 0 : (s.hits * 200 + s.fitted.length * 5000) * s.times
    after = s.tilted ? 1.6 : 2.8
    sound(s.tilted ? 'tilt' : 'drain')
    if (!s.tilted) {
      s.score += s.bonus
      say('Bonus ' + thousands(s.bonus), s.times > 1 ? 'Times ' + s.times : '')
    }
  }
  const heard = {
    bumper() {
      points(500)
      work('engine')
      sound('bumper')
    },
    sling() {
      points(150)
      sound('sling')
    },
    drop({ id }) {
      points(1500)
      work('gearbox')
      sound('drop')
      if ([0, 1, 2, 3].every((i) => play.down(i))) {
        points(10000)
        say('All four down', thousands(10000))
        raise = 1.1
      }
      tell('show', 'drop', id)
    },
    stand({ id }) {
      points(1000)
      sound('stand')
      if (s.oil[id] || s.lock) return
      s.oil[id] = true
      if (!s.oil.every(Boolean)) return
      points(5000)
      s.kick = true
      s.lock = !s.multi
      say(s.multi ? 'Kickback lit' : 'Lock is lit', s.multi ? '' : 'Shoot the garage')
      sound('ready')
      if (!s.lock) s.oil.fill(false)
    },
    line({ id, up, speed, ball }) {
      if (id === 'spinner') {
        if (up && speed > 6) ball.loop = 1
        else if (!up && ball.loop === 2) loop(ball)
      } else if (id === 'loop') {
        if (up && speed > 6) ball.loop = 2
        else if (!up && ball.loop === 1) loop(ball)
      } else if (id.startsWith('lane')) lane(+id[4])
      else if (id === 'outL' && !up && s.kick && !s.tilted) {
        s.kick = false
        Object.assign(ball, { vx: 0.6, vz: -27 })
        say('Kickback')
        sound('kick')
        tell('show', 'kick')
      } else if (id.startsWith('in') && !up) points(1000)
      else if (id.startsWith('out') && !up) {
        points(3000)
        sound('out')
      }
    },
    ramp({ id }) {
      say(id === 'left' ? 'Left ramp' : 'Right ramp', thousands(5000))
      sound('ramp')
      shot(id, 5000)
      work('exhaust')
    },
    scoop() {
      sound('scoop')
      if (!busy) garage()
      busy = true
    },
    shoot() {
      sound('launch')
      if (s.fresh) s.save = saves
    },
    drain: drained,
  }
  function loop(ball) {
    ball.loop = 0
    say('Loop', thousands(6000))
    sound('loop')
    shot('loop', 6000)
    work('paint')
  }
  function lane(i) {
    points(1000)
    if (s.skill >= 0) {
      if (i === s.skill) {
        say('Skill shot', thousands(points(15000)))
        sound('skill')
      }
      s.skill = -1
    }
    sound('lane')
    s.lanes[i] = true
    if (!s.lanes.every(Boolean)) return
    s.lanes.fill(false)
    if (s.times < 5) s.times++
    points(5000)
    say('Bonus ' + s.times + 'X')
    sound('combo')
  }
  return {
    state: s,
    need,
    bind(p) {
      play = p
    },
    hear(what, data) {
      if (s.scene !== 'play') return
      if (s.tilted && what !== 'drain' && what !== 'scoop') return
      if (['bumper', 'sling', 'drop', 'stand', 'ramp', 'line'].includes(what)) {
        s.hits++
        if (what !== 'line' || !data.id.startsWith('lane')) s.skill = -1
      }
      heard[what]?.(data)
    },
    /** The shot that is worth most now. */
    want() {
      if (s.done || s.lock || (s.multi === 'shift' && s.jackpot === 2)) return 'garage'
      if (s.multi) return s.last === 'left' ? 'right' : 'left'
      return ['bumpers', 'loopL', 'drops', s.last === 'left' ? 'right' : 'left', 'loopL'][s.job]
    },
    /** A turn of the spinner. */
    spun() {
      if (s.scene !== 'play') return
      points(200)
      work('wheels')
    },
    begin() {
      play.balls.length = 0
      for (let i = 0; i < 4; i++) play.drop(i, false)
      scoopLeft = refill = raise = queue = shootIn = 0
      busy = null
      Object.assign(s, { score: 0, ball: 1, job: 0, count: 0, done: false, fitted: [], cars: 0, oil: [false, false, false], lock: false, locked: 0, again: false, extra: false })
      ball()
    },
    /** Both flippers move the lit lanes, as every player expects. */
    turn(side) {
      const { lanes } = s
      if (side > 0) lanes.unshift(lanes.pop())
      else lanes.push(lanes.shift())
      if (s.skill >= 0) s.skill = (s.skill + (side > 0 ? 1 : 2)) % 3
    },
    nudge(x, z) {
      if (s.tilted || s.scene !== 'play' || play.waiting()) return
      play.nudge(x, z)
      s.tilt += 1
      sound('nudge')
      if (s.tilt > 2.7) {
        s.tilted = true
        s.multi = null
        queue = 0
        play.flip(0, false)
        play.flip(1, false)
        say('Tilt')
        sound('tilt')
      } else if (s.tilt > 1.7) say('Careful', 'One more push is a tilt')
    },
    step(dt) {
      if (s.scene === 'bonus') {
        after -= dt
        if (after > 0) return
        if (!s.again) s.ball++
        if (s.ball > s.balls) {
          s.scene = 'over'
          tell('show', 'over')
        } else ball()
        return
      }
      if (s.scene !== 'play') return
      s.tilt = Math.max(0, s.tilt - dt * 0.3)
      s.chained = Math.max(0, s.chained - dt)
      // The time to save a ball runs while a ball is in play.
      if (s.save > 0 && !play.waiting() && !busy) s.save -= dt
      if (!play.waiting()) s.fresh = false
      if (raise > 0 && (raise -= dt) <= 0) {
        for (let i = 0; i < 4; i++) play.drop(i, false)
        sound('raise')
      }
      if (busy) {
        scoopLeft -= dt
        if (scoopLeft <= 0) {
          if (play.balls.some((b) => b.held)) {
            play.eject()
            sound('eject')
            tell('show', 'eject')
          }
          if (play.balls.some((b) => b.held)) scoopLeft = 0.5
          else busy = null
        }
      }
      if (queue > 0 && !play.balls.some((b) => b.x > 2.15) && (refill -= dt) <= 0) {
        queue--
        refill = 0.9
        serve(true)
      }
      if (shootIn > 0 && (shootIn -= dt) <= 0) play.shoot(0.55 + Math.random() * 0.4)
    },
  }
}
