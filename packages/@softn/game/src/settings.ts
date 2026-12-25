/** A value the author of a game sets in the editor. Its scripts read it as `game.settings.id`. */
export interface GameSetting {
  /** The name scripts use. */
  id: string;
  /** What the editor calls it. Omit to show the ID. */
  name?: string;
  value: number | boolean | string;
  /** Settings with the same group stand together. */
  group?: string;
  /** A sentence about what it changes. */
  help?: string;
  min?: number;
  max?: number;
  step?: number;
  /** The texts to choose from. */
  options?: string[];
  /** A text that is a colour, as #rrggbb. */
  color?: boolean;
}

export const maxSettings = 400;
const hex = /^#[\da-f]{6}$/i;
const words = (value: unknown, length: number) => value === undefined || typeof value === 'string' && value.length > 0 && value.length <= length;
const number = (value: unknown) => value === undefined || typeof value === 'number' && Number.isFinite(value);

export const settingIdProblem = (id: unknown) => typeof id !== 'string' || !/^[a-zA-Z_$][\w$]{0,63}$/.test(id) || id === '__proto__' ?
  'Use a name a script can write, like walkSpeed.' : undefined;

/** Does a setting take this value? The value says what kind of setting it is. */
export function settingTakes({ value, min = -Infinity, max = Infinity, options, color }: GameSetting, next: unknown) {
  if (typeof next !== typeof value) return false;
  if (typeof next === 'number') return Number.isFinite(next) && next >= min && next <= max;
  if (typeof next !== 'string') return typeof next === 'boolean';
  return color ? hex.test(next) : options ? options.includes(next) : next.length <= 4000;
}

export function validateSettings(settings: GameSetting[]) {
  if (!Array.isArray(settings) || settings.length > maxSettings) throw new Error('Use up to ' + maxSettings + ' game settings.');
  const ids = new Set<string>();
  for (const setting of settings) {
    const problem = settingIdProblem(setting?.id);
    if (problem) throw new Error('Check the game setting ' + String(setting?.id) + '. ' + problem);
    const { id, name, value, group, help, min, max, step, options, color } = setting;
    if (ids.has(id)) throw new Error('Two game settings are named ' + id + '.');
    ids.add(id);
    if (!['number', 'boolean', 'string'].includes(typeof value) || !words(name, 80) || !words(group, 80) || !words(help, 400) ||
        ![min, max, step].every(number) || step !== undefined && step <= 0 || min !== undefined && max !== undefined && min >= max ||
        color !== undefined && typeof color !== 'boolean' ||
        options !== undefined && (!Array.isArray(options) || !options.length || options.length > 100 || !options.every(option => typeof option === 'string' && option.length <= 200)) ||
        !settingTakes(setting, value)) {
      throw new Error('Check the game setting ' + (name ?? id) + '. Its value must fit its range or choices.');
    }
  }
}

/** The values by ID, as scripts read them. */
export const settingValues = (settings: GameSetting[] = []): Readonly<Record<string, number | boolean | string>> =>
  Object.freeze(Object.assign(Object.create(null), Object.fromEntries(settings.map(({ id, value }) => [id, value]))));
