import { maxNumber, validNumberName } from './graph';
import type { GameProject } from './project';

export const hudKinds = ['text', 'score', 'timer', 'bar', 'button'] as const;
export type HudKind = typeof hudKinds[number];
/** Items at one place stack downwards. */
export const hudPlaces = ['top-left', 'top', 'top-right', 'left', 'center', 'right', 'bottom-left', 'bottom', 'bottom-right'] as const;
export type HudPlace = typeof hudPlaces[number];
export const maxHudItems = 24;

export interface HudItem {
  id: string;
  kind: HudKind;
  at: HudPlace;
  /** A label. `{lives}` shows the number called lives. */
  text?: string;
  /** Text height in CSS pixels, 10 to 96. */
  size?: number;
  /** #rrggbb. A bar is filled with it. */
  color?: string;
  /** Without the dark panel behind it. */
  plain?: boolean;
  /** Score: show this number instead of the pickups. Bar: the number that fills it. */
  number?: string;
  /** Score: the total to show. Bar: the value of a full bar. */
  max?: number;
  /** Timer: count down from this many seconds. */
  from?: number;
}
export interface HudScreen { title: string; text?: string; button?: string }
export const hudScreens = ['title', 'win', 'lose'] as const;
export type HudScreenName = typeof hudScreens[number];
export interface GameHud {
  items: HudItem[];
  /** Shown before the game starts, which waits for its button. */
  title?: HudScreen;
  win?: HudScreen;
  lose?: HudScreen;
  /** Set to false to leave out the Restart button. */
  restart?: boolean;
}

const only = (value: object, ...fields: string[]) => Object.keys(value).every(key => fields.includes(key));
const line = (value: unknown, max = 200) => typeof value === 'string' && value.length <= max &&
  // eslint-disable-next-line no-control-regex
  !/[\u0000-\u001f\u007f]/.test(value);
const range = (n: unknown, min: number, max: number) => typeof n === 'number' && Number.isFinite(n) && n >= min && n <= max;

export function validateHud(value: unknown): asserts value is GameHud {
  const hud = value as GameHud;
  if (!hud || typeof hud !== 'object' || !only(hud, 'items', 'restart', ...hudScreens) || !Array.isArray(hud.items) ||
      hud.items.length > maxHudItems || (hud.restart !== undefined && typeof hud.restart !== 'boolean')) {
    throw new Error('Use a display with up to ' + maxHudItems + ' items.');
  }
  const ids = new Set<string>();
  for (const item of hud.items) {
    if (!item || typeof item !== 'object' || !only(item, 'id', 'kind', 'at', 'text', 'size', 'color', 'plain', 'number', 'max', 'from') ||
        typeof item.id !== 'string' || !/^[\w-]{1,40}$/.test(item.id) || ids.has(item.id) || !hudKinds.includes(item.kind) || !hudPlaces.includes(item.at) ||
        (item.text === undefined ? item.kind === 'text' || item.kind === 'button' : !line(item.text)) ||
        (item.size !== undefined && !range(item.size, 10, 96)) || (item.color !== undefined && !/^#[\da-f]{6}$/i.test(item.color)) ||
        (item.plain !== undefined && typeof item.plain !== 'boolean') ||
        (item.number === undefined ? item.kind === 'bar' : !['score', 'bar'].includes(item.kind) || !validNumberName(item.number)) ||
        (item.max === undefined ? item.kind === 'bar' : !['score', 'bar'].includes(item.kind) || !range(item.max, 0.001, maxNumber)) ||
        (item.from !== undefined && (item.kind !== 'timer' || !range(item.from, 1, 36000)))) {
      throw new Error('Check display item ' + (ids.size + 1) + '.');
    }
    ids.add(item.id);
  }
  for (const name of hudScreens) {
    const screen = hud[name];
    if (screen !== undefined && (!screen || typeof screen !== 'object' || !only(screen, 'title', 'text', 'button') || !line(screen.title, 80) ||
        !screen.title.trim() || (screen.text !== undefined && !line(screen.text, 300)) || (screen.button !== undefined && !line(screen.button, 40)))) {
      throw new Error('Check the ' + name + ' screen. It needs a title of up to 80 characters.');
    }
  }
}

/** What the display reads from a game. */
export interface HudValues {
  time: number;
  score: number;
  pickups: { length: number };
  numbers: ReadonlyMap<string, number>;
}
const shown = (n: number) => String(Math.round(n * 100) / 100);
const fill = (text: string, { numbers }: HudValues) =>
  text.replace(/\{([\w-]{1,24})\}/g, (all, name: string) => validNumberName(name) ? shown(numbers.get(name) ?? 0) : all);
function clock(seconds: number) {
  const s = Math.max(0, seconds), pad = (n: number) => String(n).padStart(2, '0');
  const hours = Math.floor(s / 3600), minutes = Math.floor(s / 60) % 60;
  return (hours ? hours + ':' + pad(minutes) : minutes) + ':' + pad(Math.floor(s) % 60);
}

/** The words of an item now. A page writes them as plain text. */
export function hudText(item: HudItem, values: HudValues): string {
  const label = fill(item.text ?? '', values);
  const after = (value: string) => label ? label + ' ' + value : value;
  if (item.kind === 'score') {
    const total = item.max ?? (item.number ? undefined : values.pickups.length);
    const value = item.number ? values.numbers.get(item.number) ?? 0 : values.score;
    return (item.text === undefined ? '◆ ' : '') + after(shown(value) + (total ? ' / ' + shown(total) : ''));
  }
  // A second counts as gone when it is over, also for a clock that runs backwards.
  if (item.kind === 'timer') return after(clock(item.from === undefined ? values.time + 1e-6 : Math.ceil(item.from - values.time - 1e-6)));
  return label;
}

/** How full a bar is, from 0 to 1. */
export const hudLevel = (item: HudItem, { numbers }: HudValues) =>
  Math.min(1, Math.max(0, (numbers.get(item.number ?? '') ?? 0) / (item.max ?? 1)));

/** Names used by the display and by Logic, for a list of suggestions. */
export function numberNames({ graph, hud }: Pick<GameProject, 'graph' | 'hud'>) {
  return [...new Set([...(graph?.nodes ?? []).flatMap(n => 'name' in n ? [n.name] : []),
    ...(hud?.items ?? []).flatMap(item => item.number ? [item.number] : [])])];
}
