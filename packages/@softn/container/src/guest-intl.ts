/**
 * The app's side of app-intl.ts: `Intl`, `toLocaleString()` and its kin, `localeCompare()`.
 *
 * The engine keeps what is American English, which it writes itself without leaving the app:
 * the locale asked for, or with none asked the person's own. Anything else is asked of the browser
 * the app runs in. What is the same in both is written by the engine too: a plain number in
 * another English-speaking country that groups by thousands, and two plain Latin words sorted
 * for a language that sorts those as English does (a list of ten thousand names is compared
 * a hundred thousand times). Compiled only for an app that names one of these.
 */
export const INTL_SOURCE = String.raw`
(function () {
  var g = globalThis;
  var Intl_ = g.Intl;
  var bridge = typeof host !== 'undefined' ? host : null;
  if (!Intl_ || !bridge || typeof bridge.callSync !== 'function') return;
  var mine = g.navigator && g.navigator.language ? String(g.navigator.language) : 'en-US';
  // English as the engine writes it; a number without a currency or a unit is written alike in the others.
  var AMERICAN = /^en(?:-US)?$/i, SAME_NUMBERS = /^en-(?:US|AU|GB|NZ|CA|IE)$/i;
  var SAME_LATIN = /^(?:en|de|fr|it|nl|pt|es|sv|fi|id|ms|ca|ru|uk|bg|ja|ko|zh|pl|ro)(?:-[A-Z]{2})?$/i;
  var PLAIN_TEXT = /^[\x20-\x7e]*$/;

  function define(target, name, value) {
    try { Object.defineProperty(value, 'name', { value: name, configurable: true }); } catch (e) {}
    Object.defineProperty(target, name, { value: value, writable: true, enumerable: false, configurable: true });
  }
  // The locales asked for, as text: one, a list, Intl.Locale objects. With none, null.
  function wanted(locales) {
    if (locales === undefined) return null;
    if (locales === null) throw new TypeError('Cannot convert undefined or null to object');
    if (typeof locales === 'string') return locales;
    if (typeof locales !== 'object') return [];
    if (typeof Intl_.Locale === 'function' && locales instanceof Intl_.Locale) return String(locales);
    var list = [];
    for (var i = 0; i < (locales.length >>> 0); i++) {
      if (!(i in locales)) continue;
      if (typeof locales[i] !== 'string' && (typeof locales[i] !== 'object' || locales[i] === null)) throw new TypeError('Incorrect locale information provided');
      list.push(String(locales[i]));
    }
    return list.length === 1 ? list[0] : list;
  }
  var OPTIONS = ('localeMatcher style currency currencyDisplay currencySign unit unitDisplay notation compactDisplay useGrouping signDisplay numberingSystem ' +
    'minimumIntegerDigits minimumFractionDigits maximumFractionDigits minimumSignificantDigits maximumSignificantDigits roundingPriority roundingIncrement roundingMode trailingZeroDisplay ' +
    'calendar timeZone hour12 hourCycle formatMatcher weekday era year month day dayPeriod hour minute second fractionalSecondDigits timeZoneName dateStyle timeStyle ' +
    'type numeric usage sensitivity ignorePunctuation caseFirst collation fallback languageDisplay granularity').split(' ');
  // The options given, each read once, as text and numbers: what else one may be, the browser would make text of.
  function chosen(options) {
    if (options === undefined) return null;
    if (options === null) throw new TypeError('Cannot convert undefined or null to object');
    var all = {}, any = false;
    for (var i = 0; i < OPTIONS.length; i++) {
      var value = options[OPTIONS[i]];
      if (value === undefined) continue;
      any = true;
      all[OPTIONS[i]] = typeof value === 'boolean' || (typeof value === 'number' && isFinite(value)) ? value : String(value);
    }
    return any ? all : null;
  }
  function ask(what, locales, options, method, args) {
    // (Told by name: the thread that answers may have been told another language than the page was.)
    if (locales === null) locales = mine;
    var said = JSON.parse(bridge.callSync('session', 'intl', JSON.stringify([what, locales, options, method, args])));
    if (said.e) throw new (typeof g[said.e[0]] === 'function' ? g[said.e[0]] : Error)(said.e[1]);
    return said.v;
  }
  // What the engine writes otherwise than a browser, in American English too, is the browser's: money
  // but for these four kinds (it writes A$5 as AUD 5), another country's digits, the names of time
  // zones (EST as GMT-5), and an hour beside a weekday alone.
  function engines(name, o) {
    if (o === undefined || o === null) return true;
    if (name === 'NumberFormat') return (o.currency === undefined || /^(?:USD|EUR|GBP|JPY)$/i.test(o.currency)) && (o.numberingSystem === undefined || o.numberingSystem === 'latn');
    if (name !== 'DateTimeFormat') return true;
    if (o.timeZoneName !== undefined || o.timeStyle === 'full' || o.timeStyle === 'long') return false;
    return o.hour === undefined || (o.month !== 'narrow' && (o.weekday === undefined || o.day !== undefined));
  }
  function american(locales) { return AMERICAN.test(locales === null ? mine : typeof locales === 'string' ? locales : ''); }
  function matches(locales, pattern) { var one = locales === null ? mine : locales; return typeof one === 'string' && pattern.test(one); }
  var BEYOND_PLAIN = /^(?:currency|unit|notation|compactDisplay|numberingSystem|signDisplay|currencyDisplay|currencySign|unitDisplay)/;
  function plainNumber(options) {
    if (!options) return true;
    if (options.style !== undefined && options.style !== 'decimal' && options.style !== 'percent') return false;
    return !Object.keys(options).some(function (name) { return BEYOND_PLAIN.test(name); });
  }

  // ---- What is written, as it is sent -----------------------------------------
  function number(value) {
    if (value !== null && typeof value === 'object') value = typeof value[Symbol.toPrimitive] === 'function' ? value[Symbol.toPrimitive]('number') : typeof value.valueOf() === 'object' ? String(value) : value.valueOf();
    if (typeof value === 'bigint') return ['b', String(value)];
    if (typeof value === 'string') return ['s', value];
    value = Number(value);
    return ['n', Object.is(value, -0) ? '-0' : String(value)];
  }
  function time(value) {
    var t = value === undefined ? Date.now() : value instanceof Date ? value.getTime() : Number(value);
    if (!(Math.abs(t) <= 8.64e15)) throw new RangeError('Invalid time value');
    return ['n', String(t)];
  }
  function words(list) {
    var all = [];
    if (list !== undefined) for (var one of list) { if (typeof one !== 'string') throw new TypeError('Iterable yielded ' + String(one) + ' which is not a string'); all.push(one); }
    return ['l', all];
  }
  var SENT = {
    NumberFormat: { format: [number], formatToParts: [number], formatRange: [number, number], formatRangeToParts: [number, number] },
    DateTimeFormat: { format: [time], formatToParts: [time], formatRange: [time, time], formatRangeToParts: [time, time] },
    PluralRules: { select: [number], selectRange: [number, number] },
    RelativeTimeFormat: { format: [number, String], formatToParts: [number, String] },
    ListFormat: { format: [words], formatToParts: [words] },
    Collator: { compare: [String, String] },
    DisplayNames: { of: [String] },
    Segmenter: { segment: [String] },
  };

  // ---- The formatters ---------------------------------------------------------
  // The person's zone is put to the browser as the engine is (guest-clock.ts): both have it.
  function fill(formatter, Class, name, locales, options) {
    var send = SENT[name];
    // What a page writes over and over (a table's cells, a clock) is asked once.
    var said = new Map();
    var known = ask(name, locales, options, 'resolvedOptions', []);
    var hide = function (key, value) { Object.defineProperty(formatter, key, { value: value, writable: true, enumerable: false, configurable: true }); };
    hide('resolvedOptions', function resolvedOptions() { return Object.assign({}, known); });
    var one = function (method) {
      return function () {
        var given = arguments;
        // A Temporal value is the engine's own, which the browser may not have.
        if (name === 'DateTimeFormat' && given[0] && typeof given[0] === 'object' && !(given[0] instanceof Date)) {
          var own = new Class('en-US', options || undefined);
          return own[method].apply(own, given);
        }
        if (method.indexOf('Range') > 0 && (given[0] === undefined || given[1] === undefined)) throw new TypeError('startRange or endRange cannot be undefined');
        var args = send[method].map(function (sent, i) { return sent(given[i]); });
        if (method !== 'format' && method !== 'compare' && method !== 'of' && method !== 'select') return ask(name, locales, options, method, args);
        var key = JSON.stringify(args);
        var answer = said.get(key);
        if (answer === undefined) {
          answer = ask(name, locales, options, method, args);
          if (said.size >= 1000) said.clear();
          if (key.length < 200) said.set(key, answer);
        }
        return answer === null ? undefined : answer;
      };
    };
    Object.keys(send).forEach(function (method) {
      if (name === 'Segmenter') return hide('segment', function segment(text) { return segments(ask(name, locales, options, 'segment', [String(text)]), String(text)); });
      hide(method, one(method));
    });
    if (name === 'Collator') {
      var browsers = formatter.compare;
      var own = !options && matches(locales, SAME_LATIN) ? new Class('en-US') : null;
      if (own) hide('compare', function (a, b) { a = String(a); b = String(b); return PLAIN_TEXT.test(a) && PLAIN_TEXT.test(b) ? own.compare(a, b) : browsers(a, b); });
    }
    return formatter;
  }
  /** A text's parts, as Intl.Segmenter gives them: gone through in order, or asked for the one at a place. */
  function segments(parts, text) {
    var part = function (i) {
      var from = parts[i][0], to = i + 1 < parts.length ? parts[i + 1][0] : text.length;
      var one = { segment: text.slice(from, to), index: from, input: text };
      if (parts[i].length > 1) one.isWordLike = parts[i][1];
      return one;
    };
    var all = {
      containing: function (at) {
        at = Math.trunc(Number(at)) || 0;
        if (at < 0 || at >= text.length) return undefined;
        var lo = 0, hi = parts.length - 1;
        while (lo < hi) { var mid = (lo + hi + 1) >> 1; if (parts[mid][0] <= at) lo = mid; else hi = mid - 1; }
        return part(lo);
      },
    };
    all[Symbol.iterator] = function () {
      var i = 0;
      var it = { next: function () { return i < parts.length ? { value: part(i++), done: false } : { value: undefined, done: true }; } };
      it[Symbol.iterator] = function () { return it; };
      return it;
    };
    return all;
  }

  Object.keys(SENT).forEach(function (name) {
    var Class = Intl_[name];
    if (typeof Class !== 'function') return;
    var CALLED = name === 'NumberFormat' || name === 'DateTimeFormat' || name === 'Collator';
    var Format = function (locales, options) {
      if (!new.target && !CALLED) throw new TypeError("Constructor Intl." + name + " requires 'new'");
      var asked = wanted(locales);
      var Made = new.target && new.target !== Format ? new.target : null;
      // The engine parts a text by its characters alone, so that is the browser's in every language.
      if (asked === null && american(asked)) locales = 'en-US';
      if (name !== 'Segmenter' && american(asked) && engines(name, options)) return Made ? Reflect.construct(Class, [locales, options], Made) : new Class(locales, options);
      if (name === 'DisplayNames' && (options === undefined || options.type === undefined)) throw new TypeError('Required option "type" must not be undefined');
      var picked = chosen(options);
      if (name === 'NumberFormat' && matches(asked, SAME_NUMBERS) && plainNumber(picked)) {
        // As the engine writes it, by the name of the place it was asked for.
        var own = Made ? Reflect.construct(Class, ['en-US', options], Made) : new Class('en-US', options);
        var told = own.resolvedOptions();
        Object.defineProperty(own, 'resolvedOptions', { value: function resolvedOptions() { return Object.assign({}, told, { locale: asked === null ? mine : asked }); }, writable: true, enumerable: false, configurable: true });
        return own;
      }
      if (ask(name, 'en', null, 'supportedLocalesOf', []) === null) return Made ? Reflect.construct(Class, [locales, options], Made) : new Class(locales, options);
      return fill(Object.create((Made || Format).prototype), Class, name, asked, picked);
    };
    Format.prototype = Class.prototype;
    try { Object.defineProperty(Class.prototype, 'constructor', { value: Format, writable: true, enumerable: false, configurable: true }); } catch (e) {}
    try { Object.defineProperty(Format, 'length', { value: name === 'DisplayNames' ? 2 : 0, configurable: true }); } catch (e) {}
    define(Format, 'supportedLocalesOf', function supportedLocalesOf(locales, options) {
      var asked = wanted(locales);
      return ask(name, asked === null ? [] : asked, chosen(options), 'supportedLocalesOf', []) || Class.supportedLocalesOf(locales, options);
    });
    define(Intl_, name, Format);
  });
  if (typeof Intl_.supportedValuesOf === 'function') define(Intl_, 'supportedValuesOf', function supportedValuesOf(key) { return ask('Intl', null, null, 'supportedValuesOf', [String(key)]); });

  // ---- What numbers, dates and texts write of themselves ----------------------
  function shown(proto, read) {
    var own = proto.toLocaleString;
    if (typeof own !== 'function') return;
    var last = null, lastBy = null;
    define(proto, 'toLocaleString', function toLocaleString(locales, options) {
      var value = read.call(this);
      var asked = wanted(locales);
      if (american(asked) && engines('NumberFormat', options)) return own.call(value, locales, options);
      var picked = chosen(options);
      if (matches(asked, SAME_NUMBERS) && plainNumber(picked)) return own.call(value, 'en-US', options);
      // The one it was last written by: a column of prices has one.
      var by = JSON.stringify([asked, picked]);
      if (by !== lastBy) { last = new Intl_.NumberFormat(asked === null ? undefined : asked, options); lastBy = by; }
      return last.format(value);
    });
  }
  shown(Number.prototype, Number.prototype.valueOf);
  if (typeof BigInt === 'function') shown(BigInt.prototype, BigInt.prototype.valueOf);
  ['toLocaleString', 'toLocaleDateString', 'toLocaleTimeString'].forEach(function (name) {
    var own = Date.prototype[name];
    if (typeof own !== 'function') return;
    define(Date.prototype, name, function (locales, options) {
      var t = Date.prototype.getTime.call(this);
      var asked = wanted(locales);
      if (t !== t || (american(asked) && engines('DateTimeFormat', options))) return own.call(this, locales, options);
      return ask('Date', asked, chosen(options), name, [t]);
    });
  });
  var ownCompare = String.prototype.localeCompare;
  var collator = null, collatorBy = null;
  define(String.prototype, 'localeCompare', function localeCompare(that, locales, options) {
    var a = String(this), b = String(that);
    var asked = wanted(locales);
    if (american(asked)) return ownCompare.call(a, b, locales, options);
    if (options === undefined && PLAIN_TEXT.test(a) && PLAIN_TEXT.test(b) && matches(asked, SAME_LATIN)) return ownCompare.call(a, b, 'en-US');
    var by = JSON.stringify([asked, chosen(options)]);
    if (by !== collatorBy) { collator = new Intl_.Collator(asked === null ? undefined : asked, options); collatorBy = by; }
    return collator.compare(a, b);
  });
  // A few languages have capitals of their own (i and I with a dot in Turkish).
  ['toLocaleUpperCase', 'toLocaleLowerCase'].forEach(function (name) {
    var own = String.prototype[name];
    define(String.prototype, name, function (locales) {
      var asked = wanted(locales);
      if (!matches(asked, /^(?:tr|az|lt|el)\b/i)) return own.call(this, locales);
      return ask('String', asked, null, name, [String(this)]);
    });
  });
})();
`;
