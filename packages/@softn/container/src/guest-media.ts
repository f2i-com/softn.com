/**
 * `<audio>` and `<video>` as an app's script has them in a browser: play(), pause(), where it
 * is, how loud, and the events. A group of guest-web-extras.ts, compiled for an app whose
 * files name either element.
 *
 * The element itself is the page's (page-media.ts). What the script reads is the last the page
 * said of it, with the time counted on from there; what the script sets counts from that
 * moment, and what the page says of before it does not put it back.
 */
export const MEDIA_SOURCE = String.raw`
(function () {
  var g = globalThis;
  var x = g.__softnExtra;
  var push = g.__softnPushExtraOp;
  if (!g.document || typeof push !== 'function') return;
  var TAGS = 'audio video';
  var states = new WeakMap();
  var byId = new Map();
  var asked = Object.create(null);
  /** What plays goes on, as in a browser, whether the app keeps it or not. */
  var playing = new Set();
  var forgotten = typeof g.FinalizationRegistry === 'function' ? new g.FinalizationRegistry(function (id) { byId.delete(id); push(['media', id, 'gone']); }) : null;
  var weak = typeof g.WeakRef === 'function' ? function (one) { return new g.WeakRef(one); } : function (one) { return { deref: function () { return one; } }; };

  var of = function (el) {
    var s = states.get(el);
    if (s) return s;
    states.set(el, (s = { paused: true, ended: false, seeking: false, time: 0, at: 0, moves: false, duration: NaN, ready: 0, volume: 1, muted: el.hasAttribute('muted'), rate: 1, width: 0, height: 0, error: null, from: '', sent: 0, here: null }));
    byId.set(el.__softnNode, weak(el));
    if (forgotten) forgotten.register(el, el.__softnNode);
    return s;
  };
  /** An element on no page is told of when something is asked of it, with what it is then. */
  var here = function (el) {
    var s = of(el), attrs = {};
    if (el.isConnected) { s.here = null; return s; }
    [].forEach.call(el.attributes, function (a) { attrs[a.name] = a.value; });
    var source = !attrs.src && el.querySelector('source[src]');
    if (source) attrs.src = source.getAttribute('src');
    var now = JSON.stringify(attrs);
    if (s.here !== now) push(['e', el.__softnNode, el.localName, attrs]);
    s.here = now;
    return s;
  };
  g.__softnMediaHere = here;
  // One on no page loads what it is given at once, and says when it can play. The page is told with the turn, of what it is by then.
  var given = null;
  var gave = function (el) {
    if (el.isConnected) return;
    if (!given) {
      given = new Set();
      Promise.resolve().then(function () { var all = given; given = null; all.forEach(function (one) { if (!one.isConnected) here(one); }); });
    }
    given.add(el);
  };
  // On the document's prototype, where customElements has its own: on the document itself it would hide that.
  var plainCreate = g.document.createElement;
  Object.getPrototypeOf(g.document).createElement = function () {
    var el = plainCreate.apply(this, arguments);
    var name = el && el.localName;
    if (name !== 'audio' && name !== 'video') return el;
    ['setAttribute', 'appendChild'].forEach(function (what) {
      var plain = el[what];
      Object.defineProperty(el, what, { configurable: true, writable: true, value: function (first) {
        var out = plain.apply(this, arguments);
        if (what === 'setAttribute' ? String(first).toLowerCase() === 'src' : first && first.localName === 'source') gave(this);
        return out;
      } });
    });
    for (var at = el, src; at && !src; at = Object.getPrototypeOf(at)) src = Object.getOwnPropertyDescriptor(at, 'src');
    if (src && src.set) Object.defineProperty(el, 'src', { configurable: true, get: src.get, set: function (value) { src.set.call(this, value); gave(this); } });
    return el;
  };
  var send = function (el, what, value) {
    var s = here(el);
    push(['media', el.__softnNode, what, ++s.sent, value === undefined ? null : value]);
    return s;
  };
  var bounded = function (value, least, most, what) {
    var n = Number(value);
    if (!isFinite(n)) throw new TypeError("Failed to set the '" + what + "' property on 'HTMLMediaElement': The provided double value is non-finite.");
    if (n < least || n > most) throw x.failure("Failed to set the '" + what + "' property on 'HTMLMediaElement': The value provided (" + n + ') is outside the range [' + least + ', ' + most + '].', what === 'playbackRate' ? 'NotSupportedError' : 'IndexSizeError');
    return n;
  };
  var time = function (el) {
    var s = of(el), t = s.time + (s.moves && !s.paused ? ((g.performance.now() - s.at) / 1000) * s.rate : 0);
    return s.duration >= 0 ? Math.min(s.duration, t) : t;
  };

  x.method(TAGS, 'play', function play() {
    var s = of(this), el = this;
    s.paused = false;
    s.ended = false;
    playing.add(el);
    s = send(el, 'play');
    return new Promise(function (resolve, reject) { asked[el.__softnNode + ':' + s.sent] = { resolve: resolve, reject: reject }; });
  });
  x.method(TAGS, 'pause', function pause() {
    var s = of(this);
    if (s.paused) return;
    s.time = time(this);
    s.paused = true;
    s.moves = false;
    playing.delete(this);
    send(this, 'pause');
  });
  x.method(TAGS, 'load', function load() {
    var s = of(this);
    playing.delete(this);
    s.time = 0; s.paused = true; s.moves = false; s.ended = false; s.duration = NaN; s.ready = 0; s.error = null;
    send(this, 'load');
  });
  x.method(TAGS, 'canPlayType', function canPlayType(type) {
    var kind = String(type).toLowerCase(), known = /^(?:audio\/(?:mpeg|mp3|wav|wave|x-wav|ogg|webm|mp4|aac|x-m4a|flac)|video\/(?:mp4|webm|ogg)|application\/ogg)\b/.test(kind);
    return !known ? '' : /codecs|audio\/(?:mpeg|mp3)/.test(kind) ? 'probably' : 'maybe';
  });

  x.give(TAGS, 'currentTime', function () { return time(this); }, function (value) {
    var s = of(this), t = Math.max(0, bounded(value, -1e9, 1e9, 'currentTime'));
    s.time = t; s.at = g.performance.now(); s.ended = false;
    send(this, 'time', t);
  });
  x.give(TAGS, 'volume', function () { return of(this).volume; }, function (value) { send(this, 'volume', (of(this).volume = bounded(value, 0, 1, 'volume'))); });
  x.give(TAGS, 'muted', function () { return of(this).muted; }, function (value) { send(this, 'muted', (of(this).muted = !!value)); });
  x.give(TAGS, 'playbackRate', function () { return of(this).rate; }, function (value) {
    var s = of(this), rate = bounded(value, 0, 16, 'playbackRate');
    s.time = time(this); s.at = g.performance.now(); s.rate = rate;
    send(this, 'rate', rate);
  });
  [['paused', 'paused'], ['ended', 'ended'], ['seeking', 'seeking'], ['duration', 'duration'], ['readyState', 'ready'], ['error', 'error'], ['currentSrc', 'from']].forEach(function (one) {
    x.give(TAGS, one[0], function () { return of(this)[one[1]]; });
  });
  x.give('video', 'videoWidth', function () { return of(this).width; });
  x.give('video', 'videoHeight', function () { return of(this).height; });
  x.give(TAGS, 'networkState', function () { return of(this).ready > 0 ? 1 : this.getAttribute('src') || this.querySelector('source') ? 2 : 0; });
  ['loop', 'autoplay', 'controls'].forEach(function (name) {
    x.give(TAGS, name, function () { return this.hasAttribute(name); }, function (value) {
      if (value) this.setAttribute(name, ''); else this.removeAttribute(name);
      if (!this.isConnected && of(this).here !== null) here(this);
    });
  });
  x.give(TAGS, 'defaultMuted', function () { return this.hasAttribute('muted'); }, function (value) { if (value) this.setAttribute('muted', ''); else this.removeAttribute('muted'); });
  x.give(TAGS, 'preload', function () { return this.getAttribute('preload') || 'metadata'; }, function (value) { this.setAttribute('preload', value); });
  var ranges = function (from, to) {
    return { length: to > 0 ? 1 : 0, start: function (at) { return edge(at, from); }, end: function (at) { return edge(at, to); } };
    function edge(at, value) { if (at !== 0 || !(to > 0)) throw x.failure('The index provided (' + at + ') is greater than or equal to the maximum bound.', 'IndexSizeError'); return value; }
  };
  x.give(TAGS, 'seekable', function () { return ranges(0, of(this).duration); });
  x.give(TAGS, 'buffered', function () { return ranges(0, of(this).ready > 2 ? of(this).duration : 0); });
  x.give(TAGS, 'played', function () { return ranges(0, time(this)); });

  var KINDS = ['play', 'playing', 'pause', 'ended', 'timeupdate', 'loadstart', 'loadedmetadata', 'loadeddata', 'canplay', 'canplaythrough', 'durationchange', 'volumechange', 'ratechange', 'seeking', 'seeked', 'waiting', 'stalled', 'emptied'];
  KINDS.forEach(function (type) {
    var own = new WeakMap();
    var before = Object.getOwnPropertyDescriptor(g.HTMLElement.prototype, 'on' + type);
    // Where the document has the like of it already, that is as good.
    if (before) return;
    x.give(TAGS, 'on' + type, function () { return own.get(this) || null; }, function (fn) {
      var first = !own.has(this);
      own.set(this, typeof fn === 'function' ? fn : null);
      if (first) this.addEventListener(type, function (event) { var now = own.get(this); if (now) return now.call(this, event); });
    });
  });

  var plain = g.__softnDocEvent;
  g.__softnDocEvent = function (id, kind, props, path, told) {
    if (kind !== 'softn:media') return plain(id, kind, props, path, told);
    var ref = byId.get(props.id);
    var el = (ref && ref.deref()) || [].find.call(g.document.querySelectorAll('audio, video'), function (one) { return one.__softnNode === props.id; });
    if (!el) return 0;
    var s = of(el), now = props.state;
    if (now && now.seen === s.sent) {
      s.paused = now.paused; s.ended = now.ended; s.time = now.time; s.at = g.performance.now(); s.moves = now.moves;
      s.volume = now.volume; s.muted = now.muted; s.rate = now.rate; s.seeking = now.seeking;
    }
    if (now) {
      s.duration = now.duration === null ? (now.endless ? Infinity : NaN) : now.duration;
      s.ready = now.ready; s.width = now.width; s.height = now.height;
      s.error = now.error ? { code: now.error, message: 'The sound or video could not be played.' } : null;
      s.from = now.ready > 0 ? String(el.src || s.from || '') : '';
    }
    if (props.play) {
      var ask = asked[props.id + ':' + props.play];
      delete asked[props.id + ':' + props.play];
      if (s.paused || props.no) playing.delete(el);
      if (ask && props.no) { if (props.no !== 'AbortError' || s.sent === props.play) s.paused = true; ask.reject(x.failure(props.why, props.no)); }
      else if (ask) ask.resolve();
      return 0;
    }
    if (s.paused || s.ended || s.error) playing.delete(el); else playing.add(el);
    var event = new g.Event(props.type);
    event.isTrusted = true;
    el.dispatchEvent(event);
    return 0;
  };
  /** new Audio() as such an element, for an app that asks more of one than softn.audio does for it (PLAYER_SOURCE). */
  g.__softnAudioElement = function Audio(src) {
    var el = g.document.createElement('audio');
    el.setAttribute('preload', 'auto');
    if (src !== undefined) el.setAttribute('src', String(src));
    return el;
  };
  Object.defineProperty(g.__softnAudioElement, Symbol.hasInstance, { value: function (el) { return !!el && el.localName === 'audio'; } });

  // From now on the page says what becomes of the app's elements.
  push(['media', 0, 'watch', 0, null]);
})();
`;

/** For an app that asks of `new Audio()` what only an element tells: what it can play, how long that is, when it is there. */
export const PLAYER_SOURCE = `if (globalThis.__softnAudioElement) { globalThis.Audio = globalThis.__softnAudioElement; if (globalThis.window) globalThis.window.Audio = globalThis.Audio; }`;
