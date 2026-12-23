/** What a game remembers between two visits. Without storage it lasts as long as the game is open. */
export const makeStore = (key) => ({
  read() {
    try {
      return JSON.parse(localStorage.getItem(key)) ?? {}
    } catch {
      return {}
    }
  },
  write(value) {
    try {
      localStorage.setItem(key, JSON.stringify(value))
    } catch {
      // Nothing is kept then.
    }
  },
})
