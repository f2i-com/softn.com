/**
 * Sanitize an SVG `fill` or `stroke` paint value so untrusted app props
 * (e.g. `<Icon color="url(https://evil.example/track#x)">` or chart series
 * colors) can never trigger zero-interaction network egress via CSS/SVG
 * paint-server `url(...)` references or CSS escape smuggling.
 */

/** The functions a colour is made with: those that give one, and those that give a part of one. None loads anything. */
const COLOR_FUNCTIONS = new Set(
  'rgb rgba hsl hsla hwb lab lch oklab oklch color color-mix light-dark var calc min max clamp'.split(' ')
);
/** All a colour is written with: no quote, escape, `:`, `;`, `@` or brace. */
const COLOR_TEXT_RE = /^[\w#.,%\s/+*()-]+$/;
/** A function with none in it. (`$`, which is not in a colour's text, stands for one already read.) */
const INNERMOST_FUNCTION_RE = /([\w-]+)\(([\w#.,%\s/+*$-]*)\)/g;
const ONE_COLOR_RE = /^(?:#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})|[a-z]{3,24}|\$)$/i;

/**
 * Whether `text` is one colour, colours made of others among them
 * (`hsl(var(--primary))`, `color-mix(in srgb, var(--accent) 60%, white)`).
 * It is read from the inside out: each function that is one of the above is
 * put down as read, and one that is not stays, with its brackets, and is
 * refused with all that is around it.
 */
function isColor(text: string): boolean {
  if (!COLOR_TEXT_RE.test(text)) return false;
  let rest = text;
  for (;;) {
    const read = rest.replace(INNERMOST_FUNCTION_RE, (written: string, name: string) =>
      COLOR_FUNCTIONS.has(name.toLowerCase()) ? '$' : written
    );
    if (read === rest) return ONE_COLOR_RE.test(read);
    rest = read;
  }
}

export function safeSvgPaint(value: unknown, fallback = 'currentColor'): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 160) return fallback;
  // Reject any CSS escape, comment, URL/image function, or attribute-breaking token up front.
  if (/[\\;{}<>]|\/\*|(?:url|image-set|src|expression)\s*\(/i.test(trimmed)) return fallback;
  return isColor(trimmed) ? trimmed : fallback;
}
