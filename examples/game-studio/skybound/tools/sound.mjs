import { readFileSync, readdirSync } from 'node:fs'

/** Source MP3s are regenerated only by tools/compose.mjs. No codec dependency on export. */
export function soundBank() {
  const dir = new URL('../assets/music/', import.meta.url)
  const bank = {}
  for (const file of readdirSync(dir).sort()) {
    if (!file.endsWith('.mp3')) continue
    bank[file.slice(0, -4)] = 'data:audio/mpeg;base64,' + readFileSync(new URL(file, dir)).toString('base64')
  }
  return bank
}
