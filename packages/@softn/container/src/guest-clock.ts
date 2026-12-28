/**
 * The person's clock, for an app.
 *
 * The engine knows one time, UTC: `getHours()` was the hour in Greenwich, and "today" was
 * yesterday for a person in Sydney until eleven in the morning. The Worker the engine runs in
 * is the browser's, and does know: it writes down when its clock was or will be put forward or
 * back (`zoneOf`), and GUEST_CLOCK_SOURCE reads `Date`'s local half and what is shown without
 * a `timeZone` from that. What is UTC in a browser is so here (`toISOString`, `getUTC…`, a
 * date written `2026-12-29`), and for a person whose clock is UTC nothing is changed.
 *
 * A clock's difference from UTC is kept in whole minutes: before 1935 a few places were some
 * seconds off that, and are so here.
 */

/** The person's clock: its name, and pairs of a minute since 1970 and how many minutes ahead of UTC the clock is from then on. */
export interface Zone {
  name: string;
  from: number[];
}

const MINUTE = 60_000;
const FIRST = Date.UTC(1900, 0, 1) / MINUTE;
const LAST = Date.UTC(2100, 0, 1) / MINUTE;
/** Closer together than any two changes of a clock (Morocco's for Ramadan are a month apart). */
const STEP = 14 * 24 * 60;

/** The clock a page has, or null where it is always UTC. */
export function zoneOf(aheadAt: (minute: number) => number, name: string): Zone | null {
  let ahead = aheadAt(FIRST);
  const from = [FIRST, ahead];
  for (let at = FIRST; at < LAST; at += STEP) {
    const then = aheadAt(at + STEP);
    if (then === ahead) continue;
    let before = at;
    let after = at + STEP;
    while (after - before > 1) {
      const middle = Math.floor((before + after) / 2);
      if (aheadAt(middle) === ahead) before = middle;
      else after = middle;
    }
    ahead = aheadAt(after);
    from.push(after, ahead);
    // Another change in the same fortnight is found from here.
    at = after - STEP;
  }
  return from.length === 2 && ahead === 0 ? null : { name, from };
}

let known: { zone: Zone | null } | null = null;
/** The clock of the browser this runs in. */
export function browserZone(): Zone | null {
  if (!known) {
    let name = '';
    try {
      name = new Intl.DateTimeFormat().resolvedOptions().timeZone;
    } catch {
      // A browser that has no name for it
    }
    known = { zone: zoneOf((minute) => Math.round(-new Date(minute * MINUTE).getTimezoneOffset()), name) };
  }
  return known.zone;
}

/** What a program begins with to have the person's clock: nothing where that is UTC. */
export function clockSource(zone: Zone | null = browserZone()): string {
  return zone ? `globalThis.__softnZone = ${JSON.stringify(zone)};\n${GUEST_CLOCK_SOURCE}` : '';
}

export const GUEST_CLOCK_SOURCE = String.raw`
(function (g) {
  var zone = g.__softnZone;
  delete g.__softnZone;
  var Native = g.Date;
  var proto = Native.prototype;
  var MINUTE = 60000;
  // starts[i]: when the clock began to be ahead[i] of UTC. walls[i]: what the clock said then,
  // put forward or back. A time the clock skips, or shows twice, is read by the clock as it was
  // before the change, as in every browser.
  var starts = [], ahead = [], walls = [];
  for (var i = 0; i < zone.from.length; i += 2) {
    var off = zone.from[i + 1] * MINUTE;
    starts.push(i === 0 ? -Infinity : zone.from[i] * MINUTE);
    walls.push(i === 0 ? -Infinity : zone.from[i] * MINUTE + Math.max(off, ahead[ahead.length - 1]));
    ahead.push(off);
  }
  function finder(list) {
    var last = 0;
    return function (t) {
      if (t >= list[last] && (last + 1 === list.length || t < list[last + 1])) return ahead[last];
      var lo = 0, hi = list.length - 1;
      while (lo < hi) { var mid = (lo + hi + 1) >> 1; if (list[mid] <= t) lo = mid; else hi = mid - 1; }
      last = lo;
      return ahead[lo];
    };
  }
  var aheadAt = finder(starts), aheadOn = finder(walls);
  var toUtc = function (wall) { return wall === wall ? wall - aheadOn(wall) : NaN; };

  var getTime = proto.getTime, setTime = proto.setTime, nativeParse = Native.parse, UTC = Native.UTC, now = Native.now;
  // One date to read and write the wall clock by, as if it were UTC.
  var wall = new Native(0);
  var onWall = function (t) { setTime.call(wall, t + aheadAt(t)); return wall; };

  function define(target, name, value) {
    try { Object.defineProperty(value, 'name', { value: name, configurable: true }); } catch (e) {}
    Object.defineProperty(target, name, { value: value, writable: true, enumerable: false, configurable: true });
  }

  // ---- Text -------------------------------------------------------------------
  var DAY_ONLY = /^\s*[+-]?\d{4,6}(?:-\d{2}(?:-\d{2})?)?\s*$/;
  var HAS_ZONE = /:\d{2}(?:[.,]\d+)?\s*(?:[ap]\.?m\.?)?\s*(?:Z|[+-]\d{2}:?\d{2}|(?:GMT|UTC?|[ECMP][SD]T)\b.*)\s*(?:\([^)]*\))?\s*$|T\d{2}(?::?\d{2})?Z\s*$|\b(?:GMT|UTC)\b/i;
  function parse(text) {
    text = String(text);
    var t = nativeParse(text);
    return t !== t || DAY_ONLY.test(text) || HAS_ZONE.test(text) ? t : toUtc(t);
  }
  var DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var two = function (n) { return (n < 10 ? '0' : '') + n; };
  function dayText(t) {
    var d = onWall(t), y = d.getUTCFullYear();
    return DAYS[d.getUTCDay()] + ' ' + MONTHS[d.getUTCMonth()] + ' ' + two(d.getUTCDate()) + ' ' + (y < 0 ? '-' : '') + ('000' + Math.abs(y)).slice(-Math.max(4, String(Math.abs(y)).length));
  }
  function timeText(t) {
    var d = onWall(t), a = aheadAt(t) / MINUTE, m = Math.abs(a);
    return two(d.getUTCHours()) + ':' + two(d.getUTCMinutes()) + ':' + two(d.getUTCSeconds()) + ' GMT' + (a < 0 ? '-' : '+') + two(Math.floor(m / 60)) + two(m % 60) + (zone.name ? ' (' + zone.name + ')' : '');
  }
  var texts = { toString: function (t) { return dayText(t) + ' ' + timeText(t); }, toDateString: dayText, toTimeString: timeText };
  Object.keys(texts).forEach(function (name) {
    var write = texts[name];
    define(proto, name, function () { var t = getTime.call(this); return t === t ? write(t) : 'Invalid Date'; });
  });

  // ---- Date itself ------------------------------------------------------------
  function make(args) {
    if (args.length === 0) return now();
    if (args.length > 1) return toUtc(UTC.apply(null, args));
    var value = args[0];
    if (value instanceof Native) return getTime.call(value);
    if (value !== null && typeof value === 'object') value = typeof value[Symbol.toPrimitive] === 'function' ? value[Symbol.toPrimitive]('default') : typeof value.valueOf() === 'object' ? String(value) : value.valueOf();
    return typeof value === 'string' ? parse(value) : Number(value);
  }
  function LocalDate(year, month, date, hours, minutes, seconds, ms) {
    if (!new.target) return texts.toString(now());
    var t = make(arguments);
    return new.target === LocalDate ? new Native(t) : Reflect.construct(Native, [t], new.target);
  }
  LocalDate.prototype = proto;
  define(LocalDate, 'now', now);
  define(LocalDate, 'UTC', UTC);
  define(LocalDate, 'parse', function parse_(text) { return parse(text); });
  Object.defineProperty(proto, 'constructor', { value: LocalDate, writable: true, enumerable: false, configurable: true });
  define(g, 'Date', LocalDate);

  // ---- The clock's fields -----------------------------------------------------
  ['FullYear', 'Month', 'Date', 'Day', 'Hours', 'Minutes', 'Seconds', 'Milliseconds'].forEach(function (field) {
    var read = proto['getUTC' + field];
    define(proto, 'get' + field, function () { var t = getTime.call(this); return t === t ? read.call(onWall(t)) : NaN; });
    if (field === 'Day') return;
    var write = proto['setUTC' + field];
    define(proto, 'set' + field, function () {
      var t = getTime.call(this);
      if (t !== t) {
        // Only a year makes a date of one that is none.
        if (field !== 'FullYear') return NaN;
        setTime.call(wall, 0);
      } else onWall(t);
      return setTime.call(this, toUtc(write.apply(wall, arguments)));
    });
  });
  define(proto, 'getTimezoneOffset', function () { var t = getTime.call(this); return t === t ? 0 - aheadAt(t) / MINUTE : NaN; });
  define(proto, 'getYear', function () { return this.getFullYear() - 1900; });
  define(proto, 'setYear', function (year) { year = Number(year); return this.setFullYear(year >= 0 && year <= 99 ? 1900 + Math.trunc(year) : year); });

  // ---- What is shown to the person --------------------------------------------
  var Intl_ = g.Intl;
  var NativeFormat = Intl_ && Intl_.DateTimeFormat;
  // Whether the engine knows the zone by this name.
  var named = false;
  if (zone.name && typeof NativeFormat === 'function') { try { new NativeFormat('en-US', { timeZone: zone.name }); named = true; } catch (e) {} }
  var zoned = function (options) { return options && options.timeZone !== undefined ? options : Object.assign({}, options, { timeZone: zone.name }); };
  ['toLocaleString', 'toLocaleDateString', 'toLocaleTimeString'].forEach(function (name) {
    var show = proto[name];
    if (typeof show !== 'function') return;
    define(proto, name, function (locales, options) {
      var t = getTime.call(this);
      if (t !== t || (options && options.timeZone !== undefined)) return show.call(this, locales, options);
      // With the zone's name in it, by the engine's own table; else what the person's clock says.
      if (named && options && (options.timeZoneName !== undefined || /^(?:full|long)$/.test(options.timeStyle))) return show.call(this, locales, zoned(options));
      return show.call(new Native(t + aheadAt(t)), locales, options);
    });
  });
  if (named) {
    var LocalFormat = function (locales, options) {
      return new.target && new.target !== LocalFormat ? Reflect.construct(NativeFormat, [locales, zoned(options)], new.target) : new NativeFormat(locales, zoned(options));
    };
    LocalFormat.prototype = NativeFormat.prototype;
    if (NativeFormat.supportedLocalesOf) define(LocalFormat, 'supportedLocalesOf', NativeFormat.supportedLocalesOf);
    try { Object.defineProperty(NativeFormat.prototype, 'constructor', { value: LocalFormat, writable: true, enumerable: false, configurable: true }); } catch (e) {}
    define(Intl_, 'DateTimeFormat', LocalFormat);
  }
})(globalThis);
`;
