import { jobs, thousands } from './rules.js'
import { high, makeSheet, span, wide } from './dots.js'

/** What the dots show: the score, news, and small pictures. */
export function makePanel() {
  const sheet = makeSheet(), news = []
  let clock = 0, shown = 0
  const fit = (text) => (span(text, 2) <= wide - 4 ? 2 : 1)
  return {
    sheet,
    /** Words that stay for a moment. New ones wait for the old ones, but not for long. */
    say(text, small = '') {
      if (news.length > 2) news.splice(1, news.length - 2)
      news.push({ text, small, t: 0, long: small ? 1.9 : 1.5 })
    },
    clear: () => (news.length = 0),
    draw(dt, s, need, best) {
      clock += dt
      sheet.clear()
      const [now] = news
      if (now) {
        now.t += dt
        if (now.t > now.long || (news.length > 1 && now.t > 0.8)) news.shift()
        const size = fit(now.text), y = now.small ? 4 : size === 2 ? 9 : 12
        sheet.middle(now.text, y, size)
        if (now.small) sheet.middle(now.small, 23, 1, 190)
        // It opens from the middle, and what is great flashes.
        const open = Math.min(1, now.t * 6) * (high / 2 + 1)
        for (let j = 0; j < high; j++) if (Math.abs(j - high / 2 + 0.5) > open) sheet.box(0, j, wide, 1, 0)
        if (/jackpot|drive|shift$|ball$|delivered/i.test(now.text) && now.t < 0.7 && Math.floor(now.t * 12) % 2) sheet.invert()
        return sheet
      }
      if (s.scene === 'over') {
        const page = Math.floor(clock / 3.2) % (best.length ? 4 : 2), t = clock % 3.2
        if (page === 0) {
          sheet.middle('Motor Works', 9, 1)
          sheet.box(20, 20, 88, 1, 120)
          sheet.car(Math.round(-30 + t * 52), 21)
        } else if (page === 1) sheet.middle('Press play', 12, 1, Math.floor(t * 3) % 2 ? 90 : 255)
        else if (page === 2) {
          sheet.middle('Best shift', 3, 1, 190)
          sheet.middle(thousands(best[0].score), 14, fit(thousands(best[0].score)))
        } else best.slice(0, 3).forEach((b, i) => {
          sheet.write(String(i + 1), 10, 2 + i * 10, 1, 150)
          const text = thousands(b.score)
          sheet.write(text, 118 - span(text), 2 + i * 10)
        })
        return sheet
      }
      shown += (s.score - shown) * Math.min(1, dt * 9)
      if (Math.abs(s.score - shown) < 60 || shown > s.score) shown = s.score
      const text = thousands(Math.round(shown / 10) * 10), size = fit(text)
      sheet.middle(text, size === 2 ? 3 : 7, size)
      sheet.box(0, 20, wide, 1, 70)
      if (s.scene === 'bonus') return sheet
      sheet.write('Ball ' + s.ball, 2, 23, 1, 160)
      if (s.multi) {
        const word = s.multi === 'drive' ? 'Test drive' : s.jackpot === 2 ? 'Super: garage' : 'Jackpots lit'
        sheet.write(word, wide - 2 - span(word), 23, 1, Math.floor(clock * 4) % 2 ? 255 : 120)
        return sheet
      }
      // How far the job has come, as a bar of dots.
      const { name } = jobs[s.job], all = need, left = wide - 2 - 34
      if (s.done) {
        const word = 'To the garage'
        sheet.write(word, wide - 2 - span(word), 23, 1, Math.floor(clock * 4) % 2 ? 255 : 120)
      } else {
        sheet.write(name, left - 4 - span(name), 23)
        sheet.box(left, 23, 34, 7, 60)
        sheet.box(left + 1, 24, 32, 5, 0)
        sheet.box(left + 1, 24, Math.round((32 * s.count) / all), 5, 255)
      }
      return sheet
    },
  }
}
