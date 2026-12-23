import type { Object3D } from 'three';
import type { GameNode, GameProject } from './project';

export const soundMoments = ['start', 'pickup', 'touch', 'interact'] as const;
export type SoundMoment = typeof soundMoments[number];

/** A clip of `project.sounds` that belongs to an object. */
export interface NodeSound {
  clip: string;
  on: SoundMoment;
  /** 0 to 1. */
  volume: number;
  /** Repeats from the start of the game. Only with `on: 'start'`. */
  loop?: boolean;
  /** Silent at this distance from the player. Leave it out for the same volume everywhere. */
  range?: number;
}
export interface ProjectMusic { clip: string; volume: number }

/** What a page offers to play sounds. `softn.audio` in an app has this shape. */
export interface SoundOutput {
  play(source: string, options: { volume: number; loop?: boolean }): Promise<{ handle?: string } | undefined | void>;
  stop(handle: string): unknown;
  setGain?(handle: string, volume: number): unknown;
  /** Speed and pitch, where 1 is the clip as it is. */
  setRate?(handle: string, rate: number): unknown;
  /** Hold a sound where it is, and go on from there. Without them it runs on silently in a pause. */
  pause?(handle: string): unknown;
  resume?(handle: string): unknown;
}

/** Text of all clips together. */
export const maxSoundBytes = 2 * 1024 * 1024;
export const maxSounds = 64;
/** The player runs 32 sounds at once. Leave room for the short ones. */
export const maxSoundLoops = 16;
export const validClipName = (name: unknown): name is string => typeof name === 'string' && /^[a-zA-Z][\w-]{0,63}$/.test(name);
const within = (n: unknown, min: number, max: number) => typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max;
const only = (value: object, ...fields: string[]) => Object.keys(value).every(key => fields.includes(key));

/** A clip that is missing plays nothing, as with a prefab from another project. */
export function validateSounds(project: Pick<GameProject, 'music' | 'nodes'>) {
  const { music } = project;
  if (music !== undefined && (!music || typeof music !== 'object' || !only(music, 'clip', 'volume') ||
      !validClipName(music.clip) || !within(music.volume, 0, 1))) {
    throw new Error('Check the music. Choose a clip and a volume from 0 to 1.');
  }
  let loops = 0;
  for (const { sound, name } of project.nodes) {
    if (sound === undefined) continue;
    if (!sound || typeof sound !== 'object' || !only(sound, 'clip', 'on', 'volume', 'loop', 'range') || !validClipName(sound.clip) ||
        !soundMoments.includes(sound.on) || !within(sound.volume, 0, 1) || (sound.range !== undefined && !within(sound.range, 0.5, 1000)) ||
        (sound.loop !== undefined && typeof sound.loop !== 'boolean')) {
      throw new Error('Check the sound of ' + name + '. Use a clip, a volume from 0 to 1 and a range from 0.5 to 1000.');
    }
    if (sound.loop && sound.on !== 'start') throw new Error('Only a sound that plays from the start can repeat.');
    if (sound.loop && ++loops > maxSoundLoops) throw new Error('Use up to ' + maxSoundLoops + ' repeating sounds in a scene.');
  }
}

/** One sound on its way to the host or playing there. */
class Voice {
  private handle?: string;
  private over = false;
  private held = false;
  constructor(private readonly out: SoundOutput, source: string, public gain: number, loop: boolean) {
    void out.play(source, { volume: gain, loop }).then(result => {
      this.handle = result?.handle;
      if (this.over) return this.stop();
      if (this.gain !== gain) this.set(this.gain);
      if (this.held) this.halt();
    }, () => {});
  }
  hold(held: boolean) {
    if (this.held === held) return;
    this.held = held;
    this.halt();
  }
  private halt() {
    const { out, handle, held } = this;
    if (handle === undefined) return;
    if (!out.pause || !out.resume) void out.setGain?.(handle, held ? 0 : this.gain);
    else void (held ? out.pause(handle) : out.resume(handle));
  }
  set(gain: number) {
    this.gain = gain;
    if (this.handle !== undefined) void this.out.setGain?.(this.handle, gain);
  }
  stop() {
    this.over = true;
    if (this.handle !== undefined) void this.out.stop(this.handle);
    this.handle = undefined;
  }
}

type Place = { objects: ReadonlyMap<string, Object3D>; player?: Object3D; camera: Object3D; time: number };

/** Plays the project's music and its objects' sounds. It only listens to the
 * simulation, so a game without an output runs exactly the same. */
export class GameSounds {
  private music?: Voice;
  private loops: { node: GameNode; voice: Voice }[] = [];
  private readonly nodes: GameNode[];
  private readonly touching = new Set<string>();
  private readonly played = new Map<string, number>();
  private heard = 0;
  private held = false;

  constructor(private readonly project: GameProject, private readonly out: SoundOutput, private readonly physical: (node: GameNode) => boolean) {
    this.nodes = project.nodes.filter(node => node.sound);
  }

  /** What repeats stands still in a pause of the page. A short sound rings out. */
  hold(held: boolean) {
    this.held = held;
    for (const { voice } of this.loops) voice.hold(held);
    this.music?.hold(held);
  }
  private repeat(source: string, gain: number) {
    const voice = new Voice(this.out, source, gain, true);
    if (this.held) voice.hold(true);
    return voice;
  }

  private source(clip: string) {
    const { sounds } = this.project;
    return sounds && Object.prototype.hasOwnProperty.call(sounds, clip) ? sounds[clip] : undefined;
  }

  once(clip: string, volume: number) {
    const source = this.source(clip);
    if (source && volume > 0) new Voice(this.out, source, volume, false);
  }

  /** Full beside the object, then falling with the square to nothing at the range. */
  private gain(node: GameNode, world: Place) {
    const { volume, range } = node.sound!;
    const object = world.objects.get(node.id);
    if (range === undefined || !object) return volume;
    const away = (world.player ?? world.camera).position.distanceTo(object.position);
    return volume * Math.max(0, 1 - away / range) ** 2;
  }

  /** A start or a restart. The music goes on through a restart. */
  start(world: Place) {
    this.silence();
    const { music } = this.project;
    const source = music && this.source(music.clip);
    if (source && !this.music) this.music = this.repeat(source, music.volume);
    for (const node of this.nodes) {
      const { on, loop, clip } = node.sound!;
      if (on !== 'start') continue;
      const audible = world.objects.get(node.id)?.visible ? this.gain(node, world) : 0;
      const file = this.source(clip);
      if (loop && file) this.loops.push({ node, voice: this.repeat(file, audible) });
      else if (!loop) this.once(clip, audible);
    }
  }

  play(node: GameNode, on: SoundMoment, world: Place) {
    if (node.sound?.on !== on) return;
    // A body that rolls or bounces makes many contacts in a moment.
    if (world.time - (this.played.get(node.id) ?? -1) < 0.15) return;
    this.played.set(node.id, world.time);
    this.once(node.sound.clip, this.gain(node, world));
  }

  /** The solver found two bodies that met. */
  contact(a: string | null, b: string | null, player: string | undefined, world: Place) {
    if (!player || (a !== player && b !== player)) return;
    const other = a === player ? b : a;
    const node = this.nodes.find(n => n.id === other);
    if (node) this.play(node, 'touch', world);
  }

  update(world: Place) {
    const { player } = world;
    if (player) for (const node of this.nodes) {
      if (node.sound!.on !== 'touch' || this.physical(node)) continue;
      // No body to meet. Use the circle that a solid without physics has.
      const object = world.objects.get(node.id);
      const near = !!object?.visible && Math.abs(player.position.y - object.position.y) < 1.3 + object.scale.y &&
        Math.hypot(player.position.x - object.position.x, player.position.z - object.position.z) <
        0.4 + 0.4 * Math.max(object.scale.x, object.scale.z);
      if (!near) this.touching.delete(node.id);
      else if (!this.touching.has(node.id)) {
        this.touching.add(node.id);
        this.play(node, 'touch', world);
      }
    }
    // Each change is a message to the page. Ten a second sounds smooth.
    if (!this.loops.length || world.time - this.heard < 0.1) return;
    this.heard = world.time;
    for (const { node, voice } of this.loops) {
      const gain = world.objects.get(node.id)?.visible ? this.gain(node, world) : 0;
      if (Math.abs(gain - voice.gain) > 0.02 || (gain === 0) !== (voice.gain === 0)) voice.set(gain);
    }
  }

  private silence() {
    for (const { voice } of this.loops) voice.stop();
    this.loops = [];
    this.touching.clear();
    this.played.clear();
    this.heard = 0;
  }

  dispose() {
    this.silence();
    this.music?.stop();
    this.music = undefined;
  }
}
