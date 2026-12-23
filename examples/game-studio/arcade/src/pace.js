/**
 * Whether the pictures come late, second after second. `late` takes the time since the picture before, in
 * milliseconds. One long pause does not count, such as the one while a scene is built, and neither does a page
 * that nobody was looking at. Four in a row do: every picture takes that long. `most` is the time that is still in time.
 */
export function makePace(most = 25) {
  let share = 0, seen = 0, long = 0
  return {
    late(interval) {
      if (interval > 1000) return ++long > 3
      long = 0
      seen += interval
      share += ((interval > most ? 1 : 0) - share) * Math.min(0.1, interval / 2500)
      return seen > 3000 && share > 0.7
    },
  }
}
