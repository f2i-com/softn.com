/** Where the marble was, ten times a second, kept as whole numbers. The best run flies along as a firefly. */
export function makeTape(old = []) {
  const now = []
  return {
    write(time, { x, z }) {
      while (now.length < 2400 && now.length / 2 <= time * 10) now.push(Math.round(x * 20), Math.round(z * 20))
    },
    /** The place of the best run at that time, or nothing after its end. */
    read(time) {
      const at = time * 10, i = Math.floor(at), k = at - i
      if (i * 2 + 3 >= old.length) return
      return { x: (old[i * 2] * (1 - k) + old[i * 2 + 2] * k) / 20, z: (old[i * 2 + 1] * (1 - k) + old[i * 2 + 3] * k) / 20 }
    },
    taken: () => now,
  }
}
