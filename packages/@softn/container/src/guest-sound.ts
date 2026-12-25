/**
 * Web Audio (`AudioContext` and what belongs to it) as an app's script finds it in a browser: a
 * group of guest-web-extras.ts, compiled for an app whose files name it.
 *
 * The app's script runs in a Worker, where a browser has no Web Audio, and the page's thread is
 * not the app's to use. So each context, node and parameter here is a stand-in: what is asked
 * of it is checked as a browser checks it, sent to the page with the turn, and done there to
 * the real one (sound-graph.ts). Three things are answered here and not there, because a
 * script reads them at once:
 *
 *   - `currentTime`. The page says what its clock reads and this side counts on from it, a
 *     little ahead (LEAD): a sound asked for "now" reaches the page before that moment, so its
 *     attack is heard whole and on time, not cut by however long the way took.
 *   - The value of a parameter, worked out from what was scheduled. As in a browser, what is
 *     taken back does not change the value there is now, which a script reads to go on from.
 *   - The samples of a buffer. The app's own lie here and go to the page as they are used;
 *     those of a sound file or a rendering stay in the Worker outside this engine, and only
 *     for an app that names what reads them.
 *
 * Not here, as nothing of the app's runs on the page: AudioWorklet (`audioWorklet` is not
 * there, which libraries take as "use a ScriptProcessor"), and what records.
 */
import { MAX_SOUND_CONTEXTS, MAX_SOUND_SAMPLES, SOUND_LISTENER, SOUND_NODES, SOUND_RATE, SOUND_RATES } from './sound-nodes';

/** For an app that reads samples of a sound file or a rendering: they are kept for it. */
export const SAMPLES_SOURCE = `globalThis.__softnSamples = true;`;

const SOURCE = String.raw`
(function () {
  var g = globalThis;
  var x = g.__softnExtra;
  var push = g.__softnPushExtraOp;
  if (typeof g.EventTarget !== 'function' || typeof push !== 'function' || typeof host === 'undefined' || typeof host.callSync !== 'function') return;
  var toWorker = function () { return host.callSync.apply(host, ['session', 'sound'].concat([].slice.call(arguments))); };
  /** An event of the page's for this alone, kept from the app's script. */
  var hears = function (type, fn) {
    var plain = g.__softnDocEvent;
    g.__softnDocEvent = function (id, kind, props, path, told) {
      if (kind !== type) return plain(id, kind, props, path, told);
      fn(props);
      return 0;
    };
  };
  var NODES = __SOUND_NODES__;
  var LISTENER = __SOUND_LISTENER__;
  var LEAST_RATE = __SOUND_LEAST_RATE__, MOST_RATE = __SOUND_MOST_RATE__, RATE = __SOUND_RATE__;
  var MOST_SAMPLES = __SOUND_SAMPLES__, MOST_CONTEXTS = __SOUND_CONTEXTS__;
  /** How far ahead of the page's clock an app's is, in seconds. */
  var LEAD = 0.02;
  /** How long its clock runs on without a word from the page, which comes every second. */
  var UNTOLD = 3;
  /** Samples sent in one piece. */
  var PIECE = 375000;
  var FAR = 3.4028234663852886e38;

  /** What each object here knows, out of the app's way. */
  var S = Symbol('sound');
  var count = 0;
  var asked = Object.create(null);
  /** Nodes and contexts by number. The page is told of one the app has forgotten. */
  var things = new Map();
  /** What is heard, or fills a block: kept until it ends, whether the app keeps it or not. */
  var playing = new Map();
  var open = 0;
  var weak = typeof g.WeakRef === 'function' ? function (one) { return new g.WeakRef(one); } : function (one) { return { deref: function () { return one; } }; };
  var send = function () {
    var op = ['sound'];
    for (var i = 0; i < arguments.length && arguments[i] !== undefined; i++) op.push(arguments[i]);
    push(op);
  };
  /** What is told here must not lead to what it is told of, or that is never forgotten. */
  var forgotten = typeof g.FinalizationRegistry === 'function' ? new g.FinalizationRegistry(function (what) {
    things.delete(what.id);
    if (what.open && what.open.counted) { what.open.counted = false; open--; }
    if (what.samples) toWorker('drop', what.id);
    send('gone', what.id);
  }) : null;
  var enter = function (one, id, open) {
    things.set(id, weak(one));
    if (forgotten) forgotten.register(one, { id: id, open: open });
  };
  var known = function (id) { var ref = things.get(id); return ref ? ref.deref() : undefined; };
  var ask = function (id, make) {
    return new Promise(function (resolve, reject) {
      asked[id] = { resolve: resolve, reject: reject };
      make();
    });
  };
  var fail = function (name, message) { return x.failure(message, name); };
  var real = function (value, what) {
    var n = Number(value);
    if (!isFinite(n)) throw new TypeError(what + ' is not a finite number.');
    return n;
  };
  var moment = function (value, what) {
    var n = real(value, what || 'The time');
    if (n < 0) throw new RangeError((what || 'The time') + ' (' + n + ') cannot be negative.');
    return n;
  };
  var needs = function (given, many, what) {
    if (given.length < many) throw new TypeError(what + ': ' + many + ' argument' + (many > 1 ? 's' : '') + ' required, but only ' + given.length + ' present.');
  };
  var named = function (name, Class) {
    Object.defineProperty(Class, 'name', { value: name, configurable: true });
    Object.defineProperty(Class.prototype, Symbol.toStringTag, { value: name, configurable: true });
    x.define(name, Class);
    return Class;
  };
  /** onended and its like: called in the place of the listener it was first set as. */
  var handler = function (Class, type) {
    Object.defineProperty(Class.prototype, 'on' + type, {
      configurable: true, enumerable: true,
      get: function () { var s = this[S]; return (s && s.on && s.on[type]) || null; },
      set: function (fn) {
        var s = this[S], on = s.on || (s.on = Object.create(null)), first = !(type in on);
        on[type] = typeof fn === 'function' ? fn : null;
        if (first) this.addEventListener(type, function (event) { if (on[type]) return on[type].call(this, event); });
      },
    });
  };
  var tell = function (target, event) { event.isTrusted = true; target.dispatchEvent(event); };

  // ---- Time ----
  var now = function (c) {
    if (c.offline) return c.done ? c.length / c.rate : 0;
    if (c.state !== 'running') return c.last;
    var t = c.base + Math.min(UNTOLD, (g.performance.now() - c.at) / 1000);
    if (t > c.last) c.last = t;
    return c.last;
  };
  /** The page's clock, and when it read that. */
  var set = function (c, time, date) {
    var t = time + LEAD + Math.max(0, Math.min(1, (Date.now() - date) / 1000));
    // Ahead by a little, this clock waits; by much (the app was off the screen), it is put right.
    if (c.last - t > 0.25) c.last = t;
    c.base = t;
    c.at = g.performance.now();
  };

  // ---- Parameters ----
  var ramp = function (e, from, t) {
    var part = (t - from.t) / (e.t - from.t);
    if (!(part > 0)) return from.v;
    if (part >= 1) return e.v;
    if (e.k === 'line') return from.v + (e.v - from.v) * part;
    return from.v !== 0 && from.v > 0 === e.v > 0 ? from.v * Math.pow(e.v / from.v, part) : from.v;
  };
  var curveAt = function (e, t) {
    var place = Math.max(0, Math.min(1, (t - e.t) / e.d)) * (e.curve.length - 1), at = Math.min(e.curve.length - 2, Math.floor(place));
    return e.curve[at] + (e.curve[at + 1] - e.curve[at]) * (place - at);
  };
  /** The place in a list in order of time where what is later than t begins, or what is not before it. A tune may be scheduled ahead: no call walks through all of it. */
  var placeOf = function (list, t, orAt) {
    var least = 0, most = list.length;
    while (least < most) {
      var middle = (least + most) >> 1;
      if (list[middle].t > t || (orAt && list[middle].t === t)) most = middle; else least = middle + 1;
    }
    return least;
  };
  /** What was scheduled, worked out for one moment. */
  var valueAt = function (s, t) {
    var from = s.from, drawn = null, begin = Math.max(0, placeOf(s.events, t) - 1);
    // Only one that is drawn toward a value goes on from what was before it.
    while (begin > 0 && s.events[begin].k === 'toward') begin--;
    for (var i = begin; i < s.events.length; i++) {
      var e = s.events[i];
      if (e.t > t) {
        if ((e.k === 'line' || e.k === 'power') && !drawn) return ramp(e, from, t);
        break;
      }
      var v = e.k === 'toward' ? (drawn ? drawn.v + (drawn.from - drawn.v) * Math.exp(-(e.t - drawn.t) / drawn.c) : from.v) : e.v;
      drawn = null;
      if (e.k === 'curve') {
        if (t < e.t + e.d) return curveAt(e, t);
        from = { t: e.t + e.d, v: e.curve[e.curve.length - 1] };
      } else {
        from = { t: e.t, v: v };
        if (e.k === 'toward') drawn = e.c > 0 ? { v: e.v, from: v, t: e.t, c: e.c } : null;
        if (e.k === 'toward' && !drawn) from.v = e.v;
      }
    }
    return drawn ? drawn.v + (drawn.from - drawn.v) * Math.exp(-(t - drawn.t) / drawn.c) : from.v;
  };
  var schedule = function (s, e, t) {
    var before = s.curves[placeOf(s.curves, e.t) - 1], next = e.k === 'curve' && s.events[placeOf(s.events, e.t)];
    if (before && e.t >= before.t + before.d) before = null;
    if (before || (next && next.t < e.t + e.d)) throw fail('NotSupportedError', 'What is scheduled overlaps a curve of values from ' + (before || e).t + ' on.');
    // What is over is one value from then on: a parameter moved in every frame keeps a short list.
    if (e.k === 'set' && e.t <= t) s.still = undefined;
    // A ramp with nothing before it goes from what there is when it is asked for.
    if (s.events.length === 0 && s.from.first && (e.k === 'line' || e.k === 'power')) s.from = { t: t, v: s.from.v };
    if (s.events.length > 32) {
      var last = -1;
      while (last + 1 < s.events.length && s.events[last + 1].t <= t) last++;
      if (last > 0) {
        s.from = { t: s.events[last].t, v: valueAt(s, s.events[last].t - 1e-9) };
        s.events.splice(0, last).forEach(function (one) { if (one.k === 'curve') s.curves.shift(); });
      }
    }
    s.events.splice(placeOf(s.events, e.t), 0, e);
    if (e.k === 'curve') s.curves.splice(placeOf(s.curves, e.t), 0, e);
  };
  /** Takes away what is scheduled from a place on, and a curve that lasts till then. */
  var cut = function (s, at, lasts) {
    var kept = s.curves.length;
    while (kept > 0 && lasts(s.curves[kept - 1])) kept--;
    s.curves.splice(kept).forEach(function (one) { var i = s.events.lastIndexOf(one); if (i < at) at = i; });
    return s.events.splice(at);
  };
  class AudioParam {
    constructor(key, owner, name, bounds) {
      if (key !== S) throw new TypeError('Illegal constructor');
      this[S] = { still: undefined, owner: owner, id: owner[S].id, c: owner[S].c, name: name, first: Math.fround(bounds[0]), least: bounds.length > 1 ? bounds[1] : -FAR, most: bounds.length > 2 ? bounds[2] : FAR, from: { t: 0, v: Math.fround(bounds[0]), first: true }, events: [], curves: [], rate: 'a-rate' };
    }
    get defaultValue() { return this[S].first; }
    get minValue() { return this[S].least; }
    get maxValue() { return this[S].most; }
    get automationRate() { return this[S].rate; }
    set automationRate(rate) { if (rate === 'a-rate' || rate === 'k-rate') { this[S].rate = rate; send('rate', this[S].id, this[S].name, rate); } }
    get value() { var s = this[S]; return Math.fround(Math.max(s.least, Math.min(s.most, s.still === undefined ? valueAt(s, now(s.c)) : s.still))); }
    set value(value) {
      var s = this[S], v = Math.fround(real(value, 'The value')), t = now(s.c);
      s.still = undefined;
      if (s.events.length === 0) { s.from = { t: t, v: v }; send('param', s.id, s.name, 'value', v); return; }
      // After what was scheduled for "now", which is a little ahead of the page's: set there at once, it would be before that.
      schedule(s, { k: 'set', t: t, v: v }, t);
      send('param', s.id, s.name, 'setValueAtTime', v, t);
    }
    setValueAtTime(value, time) {
      needs(arguments, 2, 'setValueAtTime');
      return put(this, 'set', 'setValueAtTime', value, time);
    }
    linearRampToValueAtTime(value, time) {
      needs(arguments, 2, 'linearRampToValueAtTime');
      return put(this, 'line', 'linearRampToValueAtTime', value, time);
    }
    exponentialRampToValueAtTime(value, time) {
      needs(arguments, 2, 'exponentialRampToValueAtTime');
      if (Math.fround(real(value, 'The value')) === 0) throw new RangeError('The float target value provided (' + value + ') should not be in the range (-1.40130e-45, 1.40130e-45).');
      return put(this, 'power', 'exponentialRampToValueAtTime', value, time);
    }
    setTargetAtTime(value, time, constant) {
      needs(arguments, 3, 'setTargetAtTime');
      return put(this, 'toward', 'setTargetAtTime', value, time, moment(constant, 'The time constant'));
    }
    setValueCurveAtTime(values, time, duration) {
      needs(arguments, 3, 'setValueCurveAtTime');
      var s = this[S], t = Math.max(moment(time), now(s.c)), d = real(duration, 'The duration');
      var curve = Array.prototype.map.call(values, function (one) { return Math.fround(real(one, 'A value of the curve')); });
      if (curve.length < 2) throw fail('InvalidStateError', 'A curve needs at least two values.');
      if (!(d > 0)) throw new RangeError('The duration (' + d + ') has to be more than none.');
      schedule(s, { k: 'curve', t: t, d: d, curve: curve }, now(s.c));
      send('curve', s.id, s.name, curve, t, d);
      return this;
    }
    cancelScheduledValues(time) {
      needs(arguments, 1, 'cancelScheduledValues');
      var s = this[S], t = moment(time), v = this.value;
      cut(s, placeOf(s.events, t, true), function (e) { return e.t + e.d >= t; });
      // With nothing left of what was scheduled, it stays at what it has come to.
      if (s.from.t >= t) s.from = { t: now(s.c), v: v };
      s.still = v;
      Promise.resolve().then(function () { s.still = undefined; });
      send('param', s.id, s.name, 'cancelScheduledValues', t);
      return this;
    }
    cancelAndHoldAtTime(time) {
      needs(arguments, 1, 'cancelAndHoldAtTime');
      var s = this[S], t = Math.max(moment(time), now(s.c)), v = Math.fround(valueAt(s, t));
      var at = placeOf(s.events, t), later = s.events[at];
      cut(s, at, function (e) { return e.t + e.d > t; });
      s.events.push({ k: later && (later.k === 'line' || later.k === 'power') ? later.k : 'set', t: t, v: v });
      send('param', s.id, s.name, 'cancelAndHoldAtTime', t, v);
      return this;
    }
  }
  named('AudioParam', AudioParam);
  var put = function (param, k, call, value, time, constant) {
    var s = param[S], v = Math.fround(real(value, 'The value')), t = Math.max(moment(time), now(s.c));
    schedule(s, { k: k, t: t, v: v, c: constant }, now(s.c));
    send('param', s.id, s.name, call, v, t, constant);
    return param;
  };
  /** A node's parameters, each made when it is first asked for. */
  var giveParams = function (proto, params) {
    Object.keys(params || {}).forEach(function (name) {
      Object.defineProperty(proto, name, {
        configurable: true, enumerable: true,
        get: function () {
          var s = this[S], bounds = params[name];
          if (name === 'delayTime') bounds = [0, 0, s.most];
          return s.params[name] || (s.params[name] = new AudioParam(S, this, name, bounds));
        },
      });
    });
  };

  // ---- Buffers ----
  var held = function (channels, length, rate, id, onPage) {
    return { id: id || ++count, n: channels, length: length, rate: rate, data: [], shown: [], sent: [], given: !!onPage, onPage: !!onPage };
  };
  class AudioBuffer {
    constructor(options, inner) {
      if (inner && inner[0] === S) { this[S] = inner[1]; return; }
      needs(arguments, 1, "Failed to construct 'AudioBuffer'");
      var n = options.numberOfChannels === undefined ? 1 : Math.floor(Number(options.numberOfChannels)), length = Math.floor(Number(options.length)), rate = real(options.sampleRate, 'The sample rate');
      if (!(n >= 1 && n <= 32)) throw fail('NotSupportedError', 'The number of channels provided (' + n + ') is outside the range [1, 32].');
      if (!(length >= 1)) throw fail('NotSupportedError', 'The number of frames provided (' + length + ') is less than or equal to the minimum bound (0).');
      if (!(rate >= LEAST_RATE && rate <= MOST_RATE)) throw fail('NotSupportedError', 'The sample rate provided (' + rate + ') is outside the range [' + LEAST_RATE + ', ' + MOST_RATE + '].');
      if (n * length > MOST_SAMPLES) throw fail('NotSupportedError', 'A buffer holds at most ' + MOST_SAMPLES + ' samples here, all channels together.');
      this[S] = held(n, length, rate);
      if (forgotten) forgotten.register(this, { id: this[S].id, samples: true });
    }
    get sampleRate() { return this[S].rate; }
    get length() { return this[S].length; }
    get duration() { return this[S].length / this[S].rate; }
    get numberOfChannels() { return this[S].n; }
    getChannelData(channel) {
      var b = this[S];
      b.shown[channel] = true;
      return samples(b, channel);
    }
    copyFromChannel(into, channel, start) {
      var from = Math.max(0, Math.floor(Number(start) || 0)), all = samples(this[S], channel);
      into.set(all.subarray(from, Math.min(all.length, from + into.length)));
    }
    copyToChannel(from, channel, start) {
      var b = this[S], at = Math.max(0, Math.floor(Number(start) || 0)), all = samples(b, channel);
      if (at < all.length) all.set(from.subarray(0, Math.min(from.length, all.length - at)), at);
      b.sent[channel] = false;
    }
  }
  named('AudioBuffer', AudioBuffer);
  var bufferOf = function (b) {
    var buffer = new AudioBuffer(null, [S, b]);
    if (forgotten) forgotten.register(buffer, { id: b.id, samples: true });
    return buffer;
  };
  var samples = function (b, channel) {
    var at = Number(channel);
    if (!(at >= 0 && at < b.n)) throw fail('IndexSizeError', 'The channel index provided (' + channel + ') is outside the range [0, ' + (b.n - 1) + '].');
    at = Math.floor(at);
    if (b.data[at]) return b.data[at];
    var all = new Float32Array(b.length);
    for (var from = 0; b.onPage && from < b.length; from += PIECE) {
      var piece = toWorker('read', b.id, at, from, Math.min(PIECE, b.length - from));
      if (typeof piece !== 'string') throw fail('InvalidStateError', 'The samples of this buffer are not kept.');
      var bytes = g.__softnBytesFrom64(piece);
      all.set(new Float32Array(bytes.byteOffset % 4 ? bytes.slice().buffer : bytes.buffer, bytes.byteOffset % 4 ? 0 : bytes.byteOffset, bytes.byteLength >> 2), from);
    }
    // What it holds is what the page has, until the app changes it.
    if (b.onPage) b.sent[at] = true;
    return (b.data[at] = all);
  };
  var bytesOf = function (floats, from, many) { return g.__softnBytesTo64(new Uint8Array(floats.buffer, floats.byteOffset + from * 4, many * 4)); };
  /** A buffer the page hears of, and its number there. */
  var offer = function (buffer) {
    var b = buffer[S];
    if (!b.given) toWorker('buffer', b.id, b.n, b.length, b.rate);
    b.given = true;
    return b.id;
  };
  /** A buffer to be played: what the page has not of it is sent. One the app has the samples of is looked through each time, as it may have changed them. */
  var give = function (buffer) {
    var b = buffer[S];
    offer(buffer);
    for (var ch = 0; ch < b.n; ch++) {
      if (!b.data[ch] || (b.sent[ch] && !b.shown[ch])) continue;
      for (var from = 0; from < b.length; from += PIECE) toWorker('samples', b.id, ch, from, bytesOf(b.data[ch], from, Math.min(PIECE, b.length - from)));
      b.sent[ch] = true;
    }
    return b.id;
  };

  // ---- Nodes ----
  var contextOf = function (ctx, what) {
    var c = ctx && ctx[S];
    if (!c || !c.isContext) throw new TypeError("Failed to construct '" + what + "': parameter 1 is not of type 'BaseAudioContext'.");
    return c;
  };
  var place = function (value, many, what) {
    var n = value === undefined ? 0 : Math.floor(Number(value));
    if (!(n >= 0 && n < many)) throw fail('IndexSizeError', what + ' index (' + value + ') exceeds number of ' + what.toLowerCase() + 's (' + many + ').');
    return n;
  };
  class AudioNode extends g.EventTarget {
    constructor(key, ctx, kind, options, inner) {
      super();
      if (key !== S) throw new TypeError('Illegal constructor');
      var c = contextOf(ctx, kind + 'Node'), spec = NODES[kind] || { io: [1, kind === 'AudioDestination' ? 0 : 1] }, o = options || {}, mix = spec.mix || [2, 'max', 'speakers'];
      var s = this[S] = { id: (inner && inner.id) || ++count, ctx: ctx, c: c, kind: kind, spec: spec, inputs: spec.io[0], outputs: spec.io[1], params: Object.create(null), attrs: Object.create(null), mix: mix.slice(), on: null };
      var how = inner ? inner.how : howMade(kind, o, s, this);
      Object.keys(spec.attrs || {}).forEach(function (name) { s.attrs[name] = spec.attrs[name][1]; });
      if (kind !== 'AudioDestination') {
        send('node', c.id, s.id, kind, how);
        enter(this, s.id);
      }
      if (!options) return;
      var self = this;
      // In an order in which each can be set: how a sound is taken before the sound, and the end of a range that moves away first.
      if (kind === 'Convolver' && o.disableNormalization) this.normalize = false;
      if (o.maxDecibels > s.attrs.minDecibels) this.maxDecibels = o.maxDecibels;
      ['buffer', 'curve', 'channelCount', 'channelCountMode', 'channelInterpretation'].concat(Object.keys(spec.attrs || {})).forEach(function (name) {
        if (o[name] !== undefined && name in self && !(name === 'normalize' || (name === 'type' && o.periodicWave))) self[name] = o[name];
      });
      Object.keys(spec.params || {}).forEach(function (name) { if (o[name] !== undefined) self[name].value = o[name]; });
      if (o.periodicWave) this.setPeriodicWave(o.periodicWave);
    }
    get context() { return this[S].ctx; }
    get numberOfInputs() { return this[S].inputs; }
    get numberOfOutputs() { return this[S].outputs; }
    get channelCount() { return this[S].mix[0]; }
    set channelCount(value) {
      var s = this[S], n = Math.floor(Number(value));
      if (!(n >= 1 && n <= 32) || (s.mix[1] === 'clamped-max' && s.spec.mix && n > 2)) throw fail('NotSupportedError', 'The channel count provided (' + value + ') is outside the range [1, ' + (s.spec.mix ? 2 : 32) + '].');
      if ((s.kind === 'ChannelMerger' || s.kind === 'ChannelSplitter') && n !== s.mix[0]) throw fail('InvalidStateError', 'The channel count of a ' + s.kind + ' cannot be changed from ' + s.mix[0] + '.');
      s.mix[0] = n;
      send('mix', s.id, 'channelCount', n);
    }
    get channelCountMode() { return this[S].mix[1]; }
    set channelCountMode(value) {
      var s = this[S];
      if (['max', 'clamped-max', 'explicit'].indexOf(value) < 0) return;
      if (s.spec.mix && s.spec.mix[1] === 'clamped-max' && value === 'max') throw fail('NotSupportedError', "The provided value 'max' is not supported by a " + s.kind + '.');
      if ((s.kind === 'ChannelMerger' || s.kind === 'ChannelSplitter') && value !== 'explicit') throw fail('InvalidStateError', 'The channel count mode of a ' + s.kind + ' cannot be changed from explicit.');
      s.mix[1] = value;
      send('mix', s.id, 'channelCountMode', value);
    }
    get channelInterpretation() { return this[S].mix[2]; }
    set channelInterpretation(value) {
      if (value !== 'speakers' && value !== 'discrete') return;
      this[S].mix[2] = value;
      send('mix', this[S].id, 'channelInterpretation', value);
    }
    connect(to, output, input) {
      var s = this[S], t = to && to[S];
      if (!(to instanceof AudioParam) && !(to instanceof AudioNode)) throw new TypeError("Failed to execute 'connect' on 'AudioNode': parameter 1 is not of type 'AudioNode'.");
      if (t.c !== s.c) throw fail('InvalidAccessError', 'cannot connect to a' + (to instanceof AudioNode ? ' destination' : 'n AudioParam') + ' belonging to a different audio context.');
      var out = place(output, s.outputs, 'Output');
      if (s.listens && !playing.has(s.id)) { playing.set(s.id, this); send('fill', s.id); }
      if (to instanceof AudioParam) { send('feed', s.id, t.id, t.name, out); return undefined; }
      send('link', s.id, t.id, out, place(input, t.inputs, 'Input'));
      return to;
    }
    disconnect(to, output, input) {
      var s = this[S], t = to && to[S], none = -1;
      if (to === undefined) { send('cut', s.id); if (s.kind === 'ScriptProcessor') playing.delete(s.id); }
      else if (typeof to === 'number') send('cut', s.id, 0, place(to, s.outputs, 'Output'));
      else if (to instanceof AudioParam) send('unfeed', s.id, t.id, t.name, output === undefined ? none : place(output, s.outputs, 'Output'));
      else if (to instanceof AudioNode) send('cut', s.id, t.id, output === undefined ? none : place(output, s.outputs, 'Output'), input === undefined ? none : place(input, t.inputs, 'Input'));
      else throw new TypeError("Failed to execute 'disconnect' on 'AudioNode': the value provided is not of type 'AudioNode'.");
    }
  }
  named('AudioNode', AudioNode);
  /** What a node is made with that cannot be changed on it after. */
  var howMade = function (kind, o, s, node) {
    var many;
    if (kind === 'Delay') {
      s.most = o.maxDelayTime === undefined ? 1 : real(o.maxDelayTime, 'The longest delay');
      if (!(s.most > 0 && s.most < 180)) throw fail('NotSupportedError', 'The max delay time provided (' + s.most + ') is outside the range (0, 180).');
      return [s.most];
    }
    if (kind === 'ChannelSplitter' || kind === 'ChannelMerger') {
      many = o[kind === 'ChannelSplitter' ? 'numberOfOutputs' : 'numberOfInputs'];
      many = many === undefined ? 6 : Math.floor(Number(many));
      if (!(many >= 1 && many <= 32)) throw fail('IndexSizeError', 'The number of ' + (kind === 'ChannelSplitter' ? 'outputs' : 'inputs') + ' provided (' + many + ') is outside the range [1, 32].');
      if (kind === 'ChannelSplitter') { s.outputs = many; s.mix[0] = many; } else s.inputs = many;
      return [many];
    }
    if (kind === 'IIRFilter') {
      var lists = [o.feedforward, o.feedback].map(function (list) {
        var l = Array.prototype.map.call(list || [], function (one) { return real(one, 'A coefficient'); });
        if (!(l.length >= 1 && l.length <= 20)) throw fail('NotSupportedError', 'The number of coefficients provided (' + l.length + ') is outside the range [1, 20].');
        return l;
      });
      if (!lists[0].some(Boolean) || lists[1][0] === 0) throw fail('InvalidStateError', 'The first feedback coefficient cannot be zero, nor every feedforward coefficient.');
      s.lists = lists;
      return lists;
    }
    if (kind === 'ScriptProcessor') {
      s.size = o.size || 2048;
      if ([256, 512, 1024, 2048, 4096, 8192, 16384].indexOf(s.size) < 0) throw fail('IndexSizeError', 'buffer size (' + o.size + ') must be 0 or a power of two between 256 and 16384.');
      s.ins = o.inputs === undefined ? 2 : Number(o.inputs);
      s.outs = o.outputs === undefined ? 2 : Number(o.outputs);
      if (!(s.ins >= 0 && s.ins <= 32 && s.outs >= 0 && s.outs <= 32) || s.ins + s.outs === 0) throw fail('IndexSizeError', 'The number of channels provided is not one a ScriptProcessor can have.');
      return [s.size, Math.max(1, s.outs)];
    }
    if (kind === 'MediaElementAudioSource') {
      var el = o.mediaElement;
      if (!el || !(typeof el._playGen === 'number' || /^(?:audio|video)$/.test(el.localName))) throw new TypeError("Failed to construct 'MediaElementAudioSourceNode': the media element is not of type 'HTMLMediaElement'.");
      if (heard.has(el)) throw fail('InvalidStateError', 'HTMLMediaElement already connected previously to a different MediaElementSourceNode.');
      heard.set(el, node);
      s.element = el;
      if (typeof el._playGen !== 'number') { if (g.__softnMediaHere) g.__softnMediaHere(el); return [el.__softnNode]; }
      el._into = s.id;
      return [0, el._handle || ''];
    }
    return undefined;
  };
  /** The node an element plays through is there as long as the element, whether the app keeps it or not. */
  var heard = new WeakMap();

  class AudioScheduledSourceNode extends AudioNode {
    start(when) { begin(this, when); }
    stop(when) {
      var s = this[S], t = Math.max(when === undefined ? 0 : moment(when), now(s.c));
      if (!s.started) throw fail('InvalidStateError', 'cannot call stop without calling start first.');
      send('stop', s.id, t);
    }
  }
  named('AudioScheduledSourceNode', AudioScheduledSourceNode);
  handler(AudioScheduledSourceNode, 'ended');
  var begin = function (node, when, offset, duration) {
    var s = node[S], t;
    if (s.started) throw fail('InvalidStateError', 'cannot call start more than once.');
    t = Math.max(when === undefined ? 0 : moment(when), now(s.c));
    if (offset !== undefined) offset = moment(offset, 'The offset');
    if (duration !== undefined) duration = moment(duration, 'The duration');
    s.started = true;
    if (s.buffer) give(s.buffer);
    playing.set(s.id, node);
    if (duration !== undefined) send('start', s.id, t, offset || 0, duration);
    else send('start', s.id, t, offset);
  };

  var classes = Object.create(null);
  Object.keys(NODES).forEach(function (kind) {
    var spec = NODES[kind], Parent = spec.starts ? AudioScheduledSourceNode : AudioNode;
    var Class = class extends Parent { constructor(ctx, options) { super(S, ctx, kind, options); } };
    classes[kind] = named(kind + 'Node', Class);
    giveParams(Class.prototype, spec.params);
    Object.keys(spec.attrs || {}).forEach(function (name) {
      var rule = spec.attrs[name];
      Object.defineProperty(Class.prototype, name, {
        configurable: true, enumerable: true,
        get: function () { return this[S].attrs[name]; },
        set: function (value) {
          var s = this[S], next = value;
          if (rule[0] === 'w') {
            // A word it does not know is passed over, as an attribute of a browser's does.
            if (rule.indexOf(String(value), 1) < 0) {
              if (kind === 'Oscillator' && value === 'custom') throw fail('InvalidStateError', "'type' cannot be set directly to 'custom'. Use setPeriodicWave() to create a custom Oscillator type.");
              return;
            }
            next = String(value);
          } else if (rule[0] === 'b') next = !!value;
          else next = real(value, "The value of '" + name + "'");
          if (kind === 'Analyser') allowAnalyser(s, name, next);
          s.attrs[name] = next;
          send('set', s.id, name, next);
        },
      });
    });
  });
  class AudioDestinationNode extends AudioNode {
    constructor(key, ctx, id) { super(key, ctx, 'AudioDestination', null, { id: id }); }
    get maxChannelCount() { return 2; }
  }
  named('AudioDestinationNode', AudioDestinationNode);

  // A buffer to play, and one to sound like.
  [classes.AudioBufferSource, classes.Convolver].forEach(function (Class) {
    Object.defineProperty(Class.prototype, 'buffer', {
      configurable: true, enumerable: true,
      get: function () { return this[S].buffer || null; },
      set: function (buffer) {
        var s = this[S];
        if (buffer !== null && buffer !== undefined && !(buffer instanceof AudioBuffer)) throw new TypeError("Failed to set the 'buffer' property: the value is not of type 'AudioBuffer'.");
        if (buffer && s.kind === 'AudioBufferSource' && s.buffer) throw fail('InvalidStateError', 'Cannot set buffer to non-null after it has been already been set to a non-null buffer');
        if (buffer && s.kind === 'Convolver' && buffer.sampleRate !== s.c.rate) throw fail('NotSupportedError', 'The buffer sample rate of ' + buffer.sampleRate + ' does not match the context rate of ' + s.c.rate + ' Hz.');
        s.buffer = buffer || null;
        // What a source plays is what the buffer holds as it starts: an app may give it first and fill it then.
        send('buffer', s.id, !buffer ? 0 : s.kind === 'Convolver' || s.started ? give(buffer) : offer(buffer));
      },
    });
  });
  classes.AudioBufferSource.prototype.start = function start(when, offset, duration) { begin(this, when, offset, duration); };
  Object.defineProperty(classes.WaveShaper.prototype, 'curve', {
    configurable: true, enumerable: true,
    get: function () { return this[S].curve || null; },
    set: function (curve) {
      if (curve && !(curve.length >= 2)) throw fail('InvalidStateError', 'The curve length provided (' + curve.length + ') is less than the minimum bound (2).');
      this[S].curve = curve ? new Float32Array(curve) : null;
      send('shape', this[S].id, curve ? Array.prototype.map.call(this[S].curve, function (one) { return real(one, 'A value of the curve'); }) : 0);
    },
  });
  class PeriodicWave {
    constructor(ctx, options) {
      var c = contextOf(ctx, 'PeriodicWave'), o = options || {}, list = function (l) { return l ? Array.prototype.map.call(l, function (one) { return real(one, 'A coefficient'); }) : null; };
      var re = list(o.real), im = list(o.imag);
      if (re && im && re.length !== im.length) throw fail('IndexSizeError', 'The length of the real array (' + re.length + ') and the length of the imaginary array (' + im.length + ') must match.');
      var many = re ? re.length : im ? im.length : 2;
      if (many < 2) throw fail('IndexSizeError', 'A wave needs at least two coefficients.');
      re = re || new Array(many).fill(0);
      im = im || re.map(function (_, at) { return !o.real && at === 1 ? 1 : 0; });
      this[S] = { id: ++count, c: c };
      send('wave', c.id, this[S].id, re, im, o.disableNormalization ? 1 : 0);
      enter(this, this[S].id);
    }
  }
  named('PeriodicWave', PeriodicWave);
  classes.Oscillator.prototype.setPeriodicWave = function setPeriodicWave(wave) {
    if (!(wave instanceof PeriodicWave)) throw new TypeError("Failed to execute 'setPeriodicWave' on 'OscillatorNode': parameter 1 is not of type 'PeriodicWave'.");
    // Kept, so that the page keeps it too.
    this[S].wave = wave;
    this[S].attrs.type = 'custom';
    send('wear', this[S].id, wave[S].id);
  };

  // ---- What a filter does to each tone, worked out here ----
  var answers = function (top, below, rate, tones, sizes, turns) {
    for (var i = 0; i < tones.length; i++) {
      var w = (-2 * Math.PI * tones[i]) / rate, a = [0, 0, 0, 0];
      if (!(tones[i] >= 0 && tones[i] <= rate / 2)) { sizes[i] = turns[i] = NaN; continue; }
      [top, below].forEach(function (list, side) { list.forEach(function (one, at) { a[side * 2] += one * Math.cos(w * at); a[side * 2 + 1] += one * Math.sin(w * at); }); });
      var d = a[2] * a[2] + a[3] * a[3], re = (a[0] * a[2] + a[1] * a[3]) / d, im = (a[1] * a[2] - a[0] * a[3]) / d;
      sizes[i] = Math.sqrt(re * re + im * im);
      turns[i] = Math.atan2(im, re);
    }
  };
  var response = function (find) {
    return function getFrequencyResponse(tones, sizes, turns) {
      needs(arguments, 3, 'getFrequencyResponse');
      if (tones.length !== sizes.length || tones.length !== turns.length) throw fail('InvalidAccessError', 'The three arrays must be of one length.');
      var lists = find.call(this);
      answers(lists[0], lists[1], this[S].c.rate, tones, sizes, turns);
    };
  };
  classes.IIRFilter.prototype.getFrequencyResponse = response(function () { return this[S].lists; });
  classes.BiquadFilter.prototype.getFrequencyResponse = response(function () {
    var rate = this[S].c.rate, w = (2 * Math.PI * Math.max(0, Math.min(rate / 2, this.frequency.value * Math.pow(2, this.detune.value / 1200)))) / rate;
    var q = this.Q.value, A = Math.pow(10, this.gain.value / 40), cos = Math.cos(w), sin = Math.sin(w), type = this.type, a, r;
    if (type === 'lowpass' || type === 'highpass') {
      a = sin / (2 * Math.pow(10, q / 20));
      r = type === 'lowpass' ? (1 - cos) / 2 : (1 + cos) / 2;
      return [[r, type === 'lowpass' ? 2 * r : -2 * r, r], [1 + a, -2 * cos, 1 - a]];
    }
    a = sin / (2 * q);
    if (type === 'bandpass') return [[a, 0, -a], [1 + a, -2 * cos, 1 - a]];
    if (type === 'notch') return [[1, -2 * cos, 1], [1 + a, -2 * cos, 1 - a]];
    if (type === 'allpass') return [[1 - a, -2 * cos, 1 + a], [1 + a, -2 * cos, 1 - a]];
    if (type === 'peaking') return [[1 + a * A, -2 * cos, 1 - a * A], [1 + a / A, -2 * cos, 1 - a / A]];
    r = Math.sqrt(2 * A) * sin;
    var up = type === 'lowshelf' ? 1 : -1;
    return [
      [A * (A + 1 - up * (A - 1) * cos + r), 2 * A * up * (A - 1 - up * (A + 1) * cos), A * (A + 1 - up * (A - 1) * cos - r)],
      [A + 1 + up * (A - 1) * cos + r, -2 * up * (A - 1 + up * (A + 1) * cos), A + 1 + up * (A - 1) * cos - r],
    ];
  });
  Object.defineProperty(classes.DynamicsCompressor.prototype, 'reduction', { configurable: true, enumerable: true, get: function () { look(this[S], 'less'); return this[S].less || 0; } });

  // ---- What is heard at a point ----
  var allowAnalyser = function (s, name, next) {
    if (name === 'fftSize' && [32, 64, 128, 256, 512, 1024, 2048, 4096, 8192, 16384, 32768].indexOf(next) < 0) throw fail('IndexSizeError', 'The value provided (' + next + ') is not a power of two between 32 and 32768.');
    if (name === 'smoothingTimeConstant' && !(next >= 0 && next <= 1)) throw fail('IndexSizeError', 'The smoothing value provided (' + next + ') is outside the range [0, 1].');
    if ((name === 'minDecibels' && next >= s.attrs.maxDecibels) || (name === 'maxDecibels' && next <= s.attrs.minDecibels)) throw fail('IndexSizeError', 'The decibels provided (' + next + ') leave no range.');
    if (name === 'fftSize') s.got = null;
  };
  /** Asks the page what is heard now. The answer is there for the next time it is read: a frame later, in a game or a picture of the sound. */
  var look = function (s, what) {
    var wanted = s.wanted || (s.wanted = []);
    if (wanted.indexOf(what) < 0) wanted.push(what);
    if (s.looking) return;
    s.looking = true;
    send('look', s.id, wanted.slice());
    wanted.length = 0;
  };
  var Analyser = classes.Analyser.prototype;
  Object.defineProperty(Analyser, 'frequencyBinCount', { configurable: true, enumerable: true, get: function () { return this[S].attrs.fftSize / 2; } });
  [['getByteFrequencyData', 'tones', 0], ['getByteTimeDomainData', 'wave', 128], ['getFloatFrequencyData', 'tonesFine', -Infinity], ['getFloatTimeDomainData', 'waveFine', 0]].forEach(function (one) {
    Analyser[one[0]] = function (into) {
      needs(arguments, 1, one[0]);
      var s = this[S], got = s.got && s.got[one[1]];
      look(s, one[1]);
      if (!got) return void into.fill(one[2], 0, Math.min(into.length, s.attrs.fftSize / (one[1].indexOf('tones') === 0 ? 2 : 1)));
      into.set(got.length > into.length ? got.subarray(0, into.length) : got);
    };
  });

  // ---- Blocks the app's script fills ----
  class AudioProcessingEvent extends g.Event {
    constructor(type, init) {
      super(type, init);
      this.playbackTime = init.playbackTime;
      this.inputBuffer = init.inputBuffer;
      this.outputBuffer = init.outputBuffer;
    }
  }
  named('AudioProcessingEvent', AudioProcessingEvent);
  Object.defineProperty(classes.ScriptProcessor.prototype, 'bufferSize', { configurable: true, enumerable: true, get: function () { return this[S].size; } });
  classes.ScriptProcessor.prototype.addEventListener = function addEventListener(type, fn, options) {
    AudioNode.prototype.addEventListener.call(this, type, fn, options);
    var s = this[S];
    if (type !== 'audioprocess' || s.listens) return;
    s.listens = true;
    playing.set(s.id, this);
    send('fill', s.id);
  };
  handler(classes.ScriptProcessor, 'audioprocess');
  var fill = function (id, time, many) {
    var node = playing.get(id), s = node && node[S];
    for (var k = 0; s && k < many; k++) {
      var rate = s.c.rate, out = new AudioBuffer({ numberOfChannels: Math.max(1, s.outs), length: s.size, sampleRate: rate });
      s.quiet = s.quiet || new AudioBuffer({ numberOfChannels: Math.max(1, s.ins), length: s.size, sampleRate: rate });
      tell(node, new AudioProcessingEvent('audioprocess', { playbackTime: time + (k * s.size) / rate, inputBuffer: s.quiet, outputBuffer: out }));
      var parts = [];
      for (var ch = 0; ch < out.numberOfChannels; ch++) parts.push(bytesOf(samples(out[S], ch), 0, s.size));
      toWorker.apply(null, ['block', id].concat(parts));
    }
  };

  // ---- Places ----
  class AudioListener {
    constructor(key, ctx, id) {
      if (key !== S) throw new TypeError('Illegal constructor');
      this[S] = { id: id, c: ctx[S], params: Object.create(null) };
    }
    setPosition(px, py, pz) { spot(this, ['positionX', 'positionY', 'positionZ'], arguments); }
    setOrientation(fx, fy, fz, ux, uy, uz) { spot(this, ['forwardX', 'forwardY', 'forwardZ', 'upX', 'upY', 'upZ'], arguments); }
  }
  named('AudioListener', AudioListener);
  giveParams(AudioListener.prototype, LISTENER);
  var spot = function (one, names, given) {
    needs(given, names.length, 'A place');
    names.forEach(function (name, at) { one[name].value = given[at]; });
  };
  classes.Panner.prototype.setPosition = function setPosition(px, py, pz) { spot(this, ['positionX', 'positionY', 'positionZ'], arguments); };
  classes.Panner.prototype.setOrientation = function setOrientation(ox, oy, oz) { spot(this, ['orientationX', 'orientationY', 'orientationZ'], arguments); };
  Object.defineProperty(classes.MediaElementAudioSource.prototype, 'mediaElement', { configurable: true, enumerable: true, get: function () { return this[S].element; } });

  // ---- Contexts ----
  class BaseAudioContext extends g.EventTarget {
    constructor(key, c) {
      super();
      if (key !== S) throw new TypeError('Illegal constructor');
      c.isContext = true; c.id = ++count; c.last = 0; c.on = null;
      c.open = { counted: !c.offline };
      this[S] = c;
      c.end = new AudioDestinationNode(S, this, ++count);
      c.ear = new AudioListener(S, this, ++count);
      enter(this, c.id, c.open);
    }
    get destination() { return this[S].end; }
    get listener() { return this[S].ear; }
    get sampleRate() { return this[S].rate; }
    get currentTime() { return now(this[S]); }
    get state() { return this[S].state; }
    createBuffer(channels, length, rate) { needs(arguments, 3, 'createBuffer'); return new AudioBuffer({ numberOfChannels: channels, length: length, sampleRate: rate }); }
    createDelay(most) { return new classes.Delay(this, { maxDelayTime: most }); }
    createChannelSplitter(many) { return new classes.ChannelSplitter(this, { numberOfOutputs: many }); }
    createChannelMerger(many) { return new classes.ChannelMerger(this, { numberOfInputs: many }); }
    createIIRFilter(feedforward, feedback) { needs(arguments, 2, 'createIIRFilter'); return new classes.IIRFilter(this, { feedforward: feedforward, feedback: feedback }); }
    createScriptProcessor(size, inputs, outputs) { return new classes.ScriptProcessor(this, { size: size, inputs: inputs, outputs: outputs }); }
    createPeriodicWave(re, im, options) { needs(arguments, 2, 'createPeriodicWave'); return new PeriodicWave(this, { real: re, imag: im, disableNormalization: options && options.disableNormalization }); }
    decodeAudioData(data, done, failed) {
      var c = this[S], id = ++count, answer;
      if (!(data instanceof ArrayBuffer)) answer = Promise.reject(new TypeError("Failed to execute 'decodeAudioData' on 'BaseAudioContext': parameter 1 is not of type 'ArrayBuffer'."));
      else if (data.byteLength === 0) answer = Promise.reject(fail('EncodingError', 'Unable to decode audio data'));
      else answer = ask(id, function () {
        for (var from = 0; from < data.byteLength; from += PIECE * 4) toWorker('decode', id, c.rate, g.__softnSamples ? 1 : 0, data.byteLength, from, g.__softnBytesTo64(new Uint8Array(data, from, Math.min(PIECE * 4, data.byteLength - from))));
      });
      if (typeof done !== 'function' && typeof failed !== 'function') return answer;
      return answer.then(function (buffer) { if (typeof done === 'function') done(buffer); return buffer; }, function (error) { if (typeof failed !== 'function') throw error; failed(error); });
    }
  }
  named('BaseAudioContext', BaseAudioContext);
  handler(BaseAudioContext, 'statechange');
  ['Gain', 'Oscillator', 'BufferSource', 'ConstantSource', 'BiquadFilter', 'StereoPanner', 'Panner', 'DynamicsCompressor', 'WaveShaper', 'Convolver', 'Analyser'].forEach(function (name) {
    var Class = classes[name === 'BufferSource' ? 'AudioBufferSource' : name];
    BaseAudioContext.prototype['create' + name] = function () { return new Class(this); };
  });
  var state = function (ctx, what) {
    var c = ctx[S], id = ++count;
    if (c.state === 'closed') return Promise.reject(fail('InvalidStateError', 'Cannot ' + what + ' a closed AudioContext.'));
    if (what === 'close' && c.open.counted) { c.open.counted = false; open--; }
    return ask(id, function () { send('state', c.id, what, id); });
  };
  class AudioContext extends BaseAudioContext {
    constructor(options) {
      var o = options || {}, rate = o.sampleRate === undefined ? RATE : real(o.sampleRate, 'The sample rate');
      if (!(rate >= LEAST_RATE && rate <= MOST_RATE)) throw fail('NotSupportedError', 'The hardware sample rate provided (' + rate + ') is outside the range [' + LEAST_RATE + ', ' + MOST_RATE + '].');
      if (open >= MOST_CONTEXTS) throw fail('NotSupportedError', 'The number of audio contexts provided (' + open + ') is greater than or equal to the maximum bound (' + MOST_CONTEXTS + '): close one that is not used, or use one for everything.');
      super(S, { state: 'suspended', rate: rate, base: 0, at: 0 });
      open++;
      var c = this[S], hint = o.latencyHint;
      send('context', c.id, c.end[S].id, c.ear[S].id, rate, typeof hint === 'number' && isFinite(hint) ? hint : hint === 'balanced' || hint === 'playback' ? hint : 'interactive');
    }
    get baseLatency() { return this[S].baseLatency || 0; }
    get outputLatency() { return this[S].outputLatency || 0; }
    getOutputTimestamp() { var c = this[S]; return { contextTime: Math.max(0, now(c) - LEAD - this.outputLatency), performanceTime: g.performance.now() }; }
    resume() { return state(this, 'resume'); }
    suspend() { return state(this, 'suspend'); }
    close() { return state(this, 'close'); }
    createMediaElementSource(el) { return new classes.MediaElementAudioSource(this, { mediaElement: el }); }
    createMediaStreamSource() { throw fail('NotSupportedError', 'A stream cannot be played through an AudioContext in SoftN.'); }
    createMediaStreamDestination() { throw fail('NotSupportedError', 'The sound of an AudioContext cannot be recorded as a stream in SoftN. Render it with an OfflineAudioContext.'); }
  }
  named('AudioContext', AudioContext);
  x.define('webkitAudioContext', AudioContext);

  class OfflineAudioCompletionEvent extends g.Event {
    constructor(type, init) { super(type, init); this.renderedBuffer = init.renderedBuffer; }
  }
  named('OfflineAudioCompletionEvent', OfflineAudioCompletionEvent);
  class OfflineAudioContext extends BaseAudioContext {
    constructor(channels, length, rate) {
      var o = channels && typeof channels === 'object' ? channels : { numberOfChannels: channels, length: length, sampleRate: rate };
      // What it renders is a buffer: the same bounds.
      var out = new AudioBuffer(o);
      super(S, { state: 'suspended', offline: true, rate: out.sampleRate, length: out.length, channels: out.numberOfChannels });
      var c = this[S];
      send('offline', c.id, c.end[S].id, c.ear[S].id, c.channels, c.length, c.rate);
    }
    get length() { return this[S].length; }
    startRendering() {
      var self = this, c = this[S], id = ++count;
      if (c.started) return Promise.reject(fail('InvalidStateError', 'cannot call startRendering more than once'));
      c.started = true;
      changed(self, 'running');
      tell(self, new g.Event('statechange'));
      return ask(id, function () { send('render', c.id, id, g.__softnSamples ? 1 : 0); }).then(function (buffer) {
        c.done = true;
        changed(self, 'closed');
        tell(self, new g.Event('statechange'));
        tell(self, new OfflineAudioCompletionEvent('complete', { renderedBuffer: buffer }));
        return buffer;
      });
    }
    suspend() { return Promise.reject(fail('NotSupportedError', 'A rendering cannot be held in SoftN.')); }
    resume() { return Promise.reject(fail('InvalidStateError', 'cannot resume an offline context that has not started')); }
  }
  named('OfflineAudioContext', OfflineAudioContext);
  x.define('webkitOfflineAudioContext', OfflineAudioContext);
  handler(OfflineAudioContext, 'complete');
  var changed = function (ctx, to) {
    if (ctx[S].state === to) return false;
    ctx[S].state = to;
    // What played there is over, and nothing says so.
    if (to === 'closed') playing.forEach(function (node, id) { if (node[S].c === ctx[S]) playing.delete(id); });
    return true;
  };

  // ---- What the page says ----
  hears('softn:sound', function (props) {
    // What a promise waits for comes first and the event of it after, as in a browser.
    var after = [];
    (props.s || []).forEach(function (one) {
      var ctx = known(one[0]), c = ctx && ctx[S];
      if (!c || c.state === 'closed') return;
      c.baseLatency = one[4]; c.outputLatency = one[5];
      if (one[1] === 'running') set(c, one[2], one[3]);
      else now(c);
      if (changed(ctx, one[1])) after.push(ctx);
    });
    (props.d || []).forEach(function (one) {
      var mine = asked[one[0]];
      delete asked[one[0]];
      if (mine) mine.resolve(bufferOf(held(one[1], one[2], one[3], one[0], true)));
    });
    (props.r || []).forEach(function (one) {
      var mine = asked[one[0]];
      delete asked[one[0]];
      if (!mine) return;
      if (one[1]) mine.reject(fail(one[1], one[2])); else mine.resolve();
    });
    if (after.length > 0) Promise.resolve().then(function () { after.forEach(function (ctx) { tell(ctx, new g.Event('statechange')); }); });
    (props.a || []).forEach(function (one) {
      var node = known(one[0]), s = node && node[S];
      if (!s) return;
      s.looking = false;
      if (typeof one[1].less === 'number') s.less = one[1].less;
      s.got = s.got || Object.create(null);
      ['tones', 'wave', 'tonesFine', 'waveFine'].forEach(function (what) {
        if (typeof one[1][what] !== 'string') return;
        var bytes = g.__softnBytesFrom64(one[1][what]);
        s.got[what] = what.slice(-4) === 'Fine' ? new Float32Array(bytes.slice().buffer) : bytes;
      });
    });
    (props.e || []).forEach(function (id) {
      var node = playing.get(id);
      playing.delete(id);
      if (node) tell(node, new g.Event('ended'));
    });
    (props.p || []).forEach(function (one) { fill(one[0], one[1] + LEAD, one[2]); });
  });
})();
`;

/** The values both sides go by are written in here: a text with a place for them in it is made smaller by the build (tsup.config.ts). */
const VALUES: Record<string, unknown> = {
  __SOUND_NODES__: SOUND_NODES, __SOUND_LISTENER__: SOUND_LISTENER, __SOUND_LEAST_RATE__: SOUND_RATES[0], __SOUND_MOST_RATE__: SOUND_RATES[1],
  __SOUND_RATE__: SOUND_RATE, __SOUND_SAMPLES__: MAX_SOUND_SAMPLES, __SOUND_CONTEXTS__: MAX_SOUND_CONTEXTS,
};
export const SOUND_SOURCE = SOURCE.replace(/__SOUND_[A-Z_]+__/g, (name) => JSON.stringify(VALUES[name]));
