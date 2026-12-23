// What a game does before it is seen, and while its title screen is up.
import type { FrameTiming, GameHooks, SoundOutput } from '@softn/game';

/**
 * Short sounds asked for behind the title screen wait for Play, each clip once. Music and
 * repeating sounds go straight on: the page itself starts those at the first touch.
 */
export function holdSounds(out: SoundOutput, waiting: () => boolean) {
  const held = new Map<string, () => void>();
  const output: SoundOutput = {
    play: (source, options) => options.loop || !waiting() ? out.play(source, options) :
      new Promise(resolve => { held.set(source, () => resolve(out.play(source, options))); }),
    stop: handle => out.stop(handle),
    setGain: (handle, volume) => out.setGain?.(handle, volume),
    setRate: (handle, rate) => out.setRate?.(handle, rate),
    pause: out.pause && (handle => out.pause!(handle)),
    resume: out.resume && (handle => out.resume!(handle)),
  };
  return { output, release() {
    const sounds = [...held.values()];
    held.clear();
    for (const play of sounds) play();
  } };
}

/** The page shows the game's name until there is a picture, which is when the second frame begins. */
export function untilDrawn(hooks: GameHooks, drawn: () => void) {
  const cover = document.getElementById('loading');
  /** Set who hears of frame times without losing sight of the first picture. */
  function time(timing?: (frame: FrameTiming) => void) {
    hooks.frameTiming = cover?.isConnected ? frame => {
      cover.remove();
      hooks.frameTiming = timing;
      drawn();
      timing?.(frame);
    } : timing;
  }
  time(hooks.frameTiming);
  // A game that stops in its first frame would seem to load for ever.
  if (cover) window.addEventListener('error', event => {
    if (cover.isConnected) document.getElementById('loading-text')!.textContent = String(event.error ?? event.message);
  });
  return { covered: () => !!cover?.isConnected, time };
}
