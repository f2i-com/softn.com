/**
 * Dates, numbers, lists and sorting written as a language and a country write them, for an app.
 *
 * The engine an app runs on knows English as the United States write it, and answered in it
 * whatever it was asked for: a page for Australia showed 1 February 2027 as 2/1/2027. The browser
 * the engine runs in knows them all. An app's `Intl` (guest-intl.ts) asks here for what is not
 * American English, and is answered with what the browser itself writes.
 *
 * What is asked is text: which formatter, for which locales, with which options, and what to
 * write. The answer is text too, `{ v }` or `{ e: [name, message] }` for what the browser refused.
 */

const CLASSES = ['NumberFormat', 'DateTimeFormat', 'PluralRules', 'RelativeTimeFormat', 'ListFormat', 'Collator', 'DisplayNames', 'Segmenter'] as const;
type ClassName = (typeof CLASSES)[number];
/** What each can be asked, by name; `format` and the rest of a class it has not are refused. */
const METHODS: Record<ClassName, readonly string[]> = {
  NumberFormat: ['format', 'formatToParts', 'formatRange', 'formatRangeToParts'],
  DateTimeFormat: ['format', 'formatToParts', 'formatRange', 'formatRangeToParts'],
  PluralRules: ['select', 'selectRange'],
  RelativeTimeFormat: ['format', 'formatToParts'],
  ListFormat: ['format', 'formatToParts'],
  Collator: ['compare'],
  DisplayNames: ['of'],
  Segmenter: ['segment'],
};
const DATE_METHODS = ['toLocaleString', 'toLocaleDateString', 'toLocaleTimeString'] as const;
const CASE_METHODS = ['toLocaleUpperCase', 'toLocaleLowerCase'] as const;
/** The formatters kept made: making one costs far more than what it writes. */
const MAX_MADE = 64;
/** Longer than any options are; what is longer is made each time and not kept. */
const MAX_KEY_CHARS = 2000;

type Formatter = Record<string, (...args: unknown[]) => unknown>;
type Constructor = { new (locales?: unknown, options?: unknown): Formatter; supportedLocalesOf?: (locales: unknown, options?: unknown) => string[] };

/** A number, a bigint, a number written as text (which keeps every digit), a time or a list of words, as it was sent. */
function valueOf(sent: unknown): unknown {
  if (!Array.isArray(sent)) return sent;
  const [kind, text] = sent as [string, string];
  return kind === 'l' ? (sent[1] as string[]) : kind === 'n' ? Number(text) : kind === 'b' ? BigInt(text) : kind === 'u' ? undefined : String(text);
}

export class AppIntl {
  private readonly made = new Map<string, Formatter>();

  /** What the browser answers to one question of the app's, as text. */
  answer(text: string): string {
    try {
      const [what, locales, options, method, args] = JSON.parse(text) as [string, string | string[] | null, Record<string, unknown> | null, string, unknown[]];
      return JSON.stringify({ v: this.ask(what, locales ?? undefined, options ?? undefined, method, args ?? []) });
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      return JSON.stringify({ e: [error.name, error.message] });
    }
  }

  private ask(what: string, locales: string | string[] | undefined, options: Record<string, unknown> | undefined, method: string, args: unknown[]): unknown {
    if (what === 'Date') {
      if (!(DATE_METHODS as readonly string[]).includes(method)) throw new TypeError(`There is no ${method} here`);
      return new Date(Number(args[0]))[method as (typeof DATE_METHODS)[number]](locales, options as Intl.DateTimeFormatOptions);
    }
    if (what === 'String') {
      if (!(CASE_METHODS as readonly string[]).includes(method)) throw new TypeError(`There is no ${method} here`);
      return String(args[0])[method as (typeof CASE_METHODS)[number]](locales);
    }
    if (what === 'Intl') {
      if (method !== 'supportedValuesOf') throw new TypeError(`There is no ${method} here`);
      return Intl.supportedValuesOf(String(args[0]) as 'currency');
    }
    if (!(CLASSES as readonly string[]).includes(what)) throw new TypeError(`There is no Intl.${what} here`);
    const name = what as ClassName;
    const Class = (Intl as unknown as Record<string, Constructor | undefined>)[name];
    // A browser without it: the app's side keeps the engine's.
    if (!Class) return null;
    if (method === 'supportedLocalesOf') return Class.supportedLocalesOf?.(locales ?? [], options) ?? [];
    const formatter = this.formatter(name, Class, locales, options);
    if (method === 'resolvedOptions') return formatter.resolvedOptions();
    if (!METHODS[name].includes(method) || typeof formatter[method] !== 'function') throw new TypeError(`Intl.${name} has no ${method} in this browser`);
    if (name === 'Segmenter') {
      // [where it begins, whether it is a word] of each part: the app's side has the text.
      const parts: Array<[number] | [number, boolean]> = [];
      for (const part of formatter.segment(String(args[0])) as Iterable<{ index: number; isWordLike?: boolean }>) parts.push(part.isWordLike === undefined ? [part.index] : [part.index, part.isWordLike]);
      return parts;
    }
    const answer = formatter[method](...args.map(valueOf));
    return answer === undefined ? null : answer;
  }

  private formatter(name: ClassName, Class: Constructor, locales: string | string[] | undefined, options: Record<string, unknown> | undefined): Formatter {
    const key = `${name} ${JSON.stringify(locales ?? null)} ${JSON.stringify(options ?? null)}`;
    const kept = this.made.get(key);
    if (kept) return kept;
    const formatter = new Class(locales, options);
    if (key.length > MAX_KEY_CHARS) return formatter;
    // The one made longest ago goes.
    if (this.made.size >= MAX_MADE) this.made.delete(this.made.keys().next().value as string);
    this.made.set(key, formatter);
    return formatter;
  }
}

/** The languages the person reads, as their browser tells every page: those told, or this page's own. */
export function personsLanguages(told: readonly string[] | undefined = typeof navigator !== 'undefined' ? navigator.languages : undefined): string[] {
  const list = told && told.length > 0 ? told : typeof navigator !== 'undefined' && navigator.language ? [navigator.language] : [];
  const languages = [...list].filter((one) => typeof one === 'string' && /^[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*$/.test(one)).slice(0, 20);
  return languages.length > 0 ? languages : ['en-US', 'en'];
}
