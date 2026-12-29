/**
 * Guest Web API Extensions & Hosted Vendor Shims injected inside the ZIPP Sandbox.
 *
 * Extends `shellPrelude` with:
 * - Full `HTMLCanvasElement.prototype.getContext('2d')` (`CanvasRenderingContext2D`) command recorder
 * - Virtual-origin `fetch()` (`https://app.softn.local/...` + binary `arrayBuffer()`/`blob()`)
 * - Standard `setTimeout` / `setInterval` / `performance.now()` Worker timer bridge
 * - Built-in hosted `/runtime/vendor/` libraries (`three` Split-Realm proxy, `marked`, `htm`, `preact`)
 *    and `softn:*` capability modules (`softn:db`, `softn:net`, `softn:storage`)
 */

export const GUEST_EXTENSIONS_SOURCE = String.raw`
(function () {
  var g = globalThis;
  var doc = g.document;

  // ---------------------------------------------------------------------------
  // 1. Timers & performance.now()
  // ---------------------------------------------------------------------------
  var __startEpoch = Date.now();
  if (typeof g.performance === 'undefined' || !g.performance) {
    g.performance = {
      timeOrigin: __startEpoch,
      now: function () { return Date.now() - __startEpoch; },
    };
  }
  var __timers = Object.create(null);
  var __nextTimerId = 1;
  function __reportAsyncError(phase, err) {
    if (typeof g.__softnReportError === 'function') {
      g.__softnReportError(phase, err, 0);
    } else {
      console.error('[SoftN] ' + phase + ' error:', err && err.stack ? err.stack : err && err.message ? err.message : String(err));
    }
  }
  function __invokeTracked(phase, fn, thisArg, args) {
    try {
      var res = args ? fn.apply(thisArg, args) : fn.call(thisArg);
      if (res && typeof res.then === 'function') {
        res.then(undefined, function (err) { __reportAsyncError('unhandledrejection', err); });
      }
    } catch (err) {
      __reportAsyncError(phase, err);
    }
  }

  g.setTimeout = function (fn, ms) {
    var id = __nextTimerId++;
    var args = Array.prototype.slice.call(arguments, 2);
    var delay = Math.max(0, Number(ms) || 0);
    __timers[id] = { fn: fn, args: args, repeat: false, delay: delay };
    host.call('timer.set', [String(id), String(delay), '0'], function () {
      var entry = __timers[id];
      if (!entry) return;
      delete __timers[id];
      if (typeof entry.fn === 'function') __invokeTracked('timer', entry.fn, g, entry.args);
    });
    return id;
  };
  g.clearTimeout = function (id) {
    var n = Number(id);
    if (__timers[n]) {
      delete __timers[n];
      host.call('timer.clear', [String(n)]);
    }
  };
  g.setInterval = function (fn, ms) {
    var id = __nextTimerId++;
    var args = Array.prototype.slice.call(arguments, 2);
    var delay = Math.max(4, Number(ms) || 4);
    function arm() {
      if (!__timers[id]) return;
      host.call('timer.set', [String(id), String(delay), '1'], function () {
        var entry = __timers[id];
        if (!entry) return;
        try {
          if (typeof entry.fn === 'function') __invokeTracked('timer', entry.fn, g, entry.args);
        } finally {
          if (__timers[id]) arm();
        }
      });
    }
    __timers[id] = { fn: fn, args: args, repeat: true, delay: delay };
    arm();
    return id;
  };
  g.clearInterval = g.clearTimeout;
  if (g.window) {
    g.window.setTimeout = g.setTimeout;
    g.window.clearTimeout = g.clearTimeout;
    g.window.setInterval = g.setInterval;
    g.window.clearInterval = g.clearInterval;
    g.window.performance = g.performance;
  }

  // Hook requestAnimationFrame so Worker knows when to schedule the next frame
  var __rafCbs = Object.create(null);
  var __rafSeq = 1;
  var __wantsRaf = false;
  g.requestAnimationFrame = function (cb) {
    if (typeof cb !== 'function') throw new TypeError('requestAnimationFrame requires a callback');
    var id = __rafSeq++;
    __rafCbs[id] = cb;
    __wantsRaf = true;
    return id;
  };
  g.cancelAnimationFrame = function (id) {
    delete __rafCbs[Number(id)];
  };
  if (g.window) {
    g.window.requestAnimationFrame = g.requestAnimationFrame;
    g.window.cancelAnimationFrame = g.cancelAnimationFrame;
  }
  g.__softnRunRaf = function (ts) {
    __wantsRaf = false;
    var batch = __rafCbs;
    __rafCbs = Object.create(null);
    var ids = Object.keys(batch);
    for (var i = 0; i < ids.length; i++) {
      __invokeTracked('raf', batch[ids[i]], g, [ts]);
    }
  };
  g.__softnWantsRaf = function () {
    return __wantsRaf || Object.keys(__rafCbs).length > 0;
  };

  // ---------------------------------------------------------------------------
  // 2. HTMLCanvasElement & CanvasRenderingContext2D Command Buffer
  // ---------------------------------------------------------------------------
  var __extraOps = [];
  // The context drawn on last: the only one whose commands are not among the turn's ops yet.
  // What is drawn goes to the page (and to the Worker's copies) in the order it was drawn,
  // across canvases. Each canvas's drawing went at the end of the turn, one canvas after
  // another: a canvas drawn into another was sent after it, and the other was drawn with
  // what the first had before.
  var __drawing = null;
  function flushDrawing() {
    var ctx = __drawing;
    __drawing = null;
    if (!ctx) return;
    var cid = ctx.canvas && ctx.canvas.__softnNode;
    if (cid && ctx._cmds.length > 0) __extraOps.push(['k2d', cid, ctx.canvas.width, ctx.canvas.height, ctx._cmds.splice(0, ctx._cmds.length)]);
    else ctx._cmds.length = 0;
  }
  // A canvas the app can no longer reach: the page's canvas for it and the Worker's copy are
  // let go of too. Told at the end of the turn, after whatever was drawn with it. (A canvas
  // made for a moment, as a thumbnail is made, was kept on the page for good.)
  var __goneCanvases = [];
  var __canvasGone = typeof g.FinalizationRegistry === 'function' ? new g.FinalizationRegistry(function (id) { __goneCanvases.push(id); }) : null;
  // Said once each: what a canvas read back at once could not have.
  var warnedOnce = {};
  function warnOnce(key, text) {
    if (warnedOnce[key]) return;
    warnedOnce[key] = true;
    g.console.warn('[SoftN] ' + text);
  }

  function GuestImageData(dataOrW, wOrH, maybeH) {
    if (typeof dataOrW === 'number') {
      this.width = dataOrW | 0;
      this.height = wOrH | 0;
      this.data = new Uint8ClampedArray(this.width * this.height * 4);
    } else {
      this.data = dataOrW;
      this.width = wOrH | 0;
      this.height = (maybeH !== undefined ? maybeH : (dataOrW.length / 4 / this.width)) | 0;
    }
    this.colorSpace = 'srgb';
  }
  g.ImageData = GuestImageData;

  // The engine's own base64 where it has it, taken before the app's code can change it.
  var to64 = Uint8Array.prototype.toBase64;
  var from64 = Uint8Array.fromBase64;
  function bytesToB64(u8) {
    if (to64) return to64.call(u8);
    var s = '';
    for (var i = 0; i < u8.length; i += 4096) {
      s += String.fromCharCode.apply(null, u8.subarray(i, i + 4096));
    }
    return g.btoa(s);
  }

  function Canvas2DContext(canvas) {
    this.canvas = canvas;
    this._cmds = [];
    resetState(this);
  }
  // A context's state as it is new, and again when its canvas's size is set.
  function resetState(ctx) {
    var self = ctx;
    self._fillStyle = '#000000';
    self._strokeStyle = '#000000';
    self._lineWidth = 1;
    self._lineCap = 'butt';
    self._lineJoin = 'miter';
    self._globalAlpha = 1;
    self._globalCompositeOperation = 'source-over';
    self._font = '10px sans-serif';
    self._textAlign = 'start';
    self._textBaseline = 'alphabetic';
    self._shadowColor = 'rgba(0, 0, 0, 0)';
    self._shadowBlur = 0;
    self._shadowOffsetX = 0;
    self._shadowOffsetY = 0;
    self._miterLimit = 10;
    self._lineDashOffset = 0;
    self._direction = 'inherit';
    self._letterSpacing = '0px';
    self._wordSpacing = '0px';
    self._fontKerning = 'auto';
    self._fontStretch = 'normal';
    self._fontVariantCaps = 'normal';
    self._textRendering = 'auto';
    self._imageSmoothingEnabled = true;
    self._imageSmoothingQuality = 'low';
    self._filter = 'none';
    self._lineDash = [];
    // What save() kept, for restore() to put back (setting the canvas's size empties it too).
    // A new list each time: guest-canvas-paths.ts knows by it that what it kept is of before.
    self._saved = [];
    // What its text measures as, by text: found again when a property a text is measured by changes.
    self._widths = null;
  }

  // A command was given to ctx: what the context drawn on before it was given goes first.
  function markCanvasDirty(ctx) {
    if (__drawing !== ctx) {
      flushDrawing();
      __drawing = ctx;
    }
  }
  // The app set a canvas's size: what it holds is cleared, in its place among what was drawn,
  // and even to the size it had (the way older code clears one, which the page did not do).
  function resetCanvas(canvas) {
    var ctx = canvas.__ctx2d;
    if (__drawing === ctx) {
      // Drawn and then cleared: as well not drawn.
      ctx._cmds.length = 0;
      __drawing = null;
    } else {
      flushDrawing();
    }
    resetState(ctx);
    if (canvas.__softnNode) __extraOps.push(['k2dreset', canvas.__softnNode, canvas.width, canvas.height]);
  }
  // Asked of a canvas of the Worker's own, which has the fonts and the geometry: how wide a
  // text is, whether a point is in a path, how a colour is written. Null where it has none.
  function askWorker(what, about, more) {
    if (typeof host === 'undefined' || typeof host.callSync !== 'function') return null;
    try { return host.callSync('session', '2d', what, about, more); } catch (e) { return null; }
  }
  g.__softnAsk2d = askWorker;

  // Each of the context's drawing properties the page draws with (host-policy.ts): those after
  // the shadows were set on the object here and never reached the page, so a pixel-art game's
  // imageSmoothingEnabled = false was drawn smoothed, and a dashed line's offset never moved.
  var STATE_PROPS = [
    'fillStyle', 'strokeStyle', 'lineWidth', 'lineCap', 'lineJoin',
    'globalAlpha', 'globalCompositeOperation', 'font', 'textAlign',
    'textBaseline', 'shadowColor', 'shadowBlur', 'shadowOffsetX', 'shadowOffsetY',
    'miterLimit', 'lineDashOffset', 'direction', 'letterSpacing', 'wordSpacing', 'fontKerning',
    'fontStretch', 'fontVariantCaps', 'textRendering', 'imageSmoothingEnabled', 'imageSmoothingQuality', 'filter',
  ];
  // What a property was before its first change since the last save(), for restore() to put
  // back. (Every property was copied at each save() and put back at each restore(): a game
  // that saves and restores for each of its sprites spent half its frame on that.)
  function keepForRestore(ctx, priv) {
    var saved = ctx._saved;
    var top = saved.length - 1;
    if (top < 0) return;
    var kept = saved[top] || (saved[top] = {});
    if (!(priv in kept)) kept[priv] = ctx[priv];
  }
  // A colour or a font as a browser writes it back: 'red' is read as '#ff0000', by which code
  // makes any colour into numbers. Asked when it is read, and as it was given where nobody knows.
  var writtenAs = Object.create(null);
  var writtenCount = 0;
  function written(prop, v) {
    var key = (prop === 'font' ? 'f' : 'c') + v;
    var said = writtenAs[key];
    if (said === undefined) {
      if (++writtenCount > 2000) { writtenAs = Object.create(null); writtenCount = 1; }
      said = writtenAs[key] = askWorker('say', prop, v) || v;
    }
    return said;
  }
  // What a text is measured by.
  var MEASURED = ['font', 'textAlign', 'textBaseline', 'direction', 'letterSpacing', 'wordSpacing', 'fontKerning', 'fontStretch', 'fontVariantCaps', 'textRendering'];
  // What a number may be. Another is not taken: the property stays as it was, as in a browser.
  var TAKES = {
    globalAlpha: function (v) { return v >= 0 && v <= 1; },
    lineWidth: function (v) { return v > 0; },
    miterLimit: function (v) { return v > 0; },
    shadowBlur: function (v) { return v >= 0; },
  };
  STATE_PROPS.forEach(function (prop) {
    var priv = '_' + prop;
    var takes = TAKES[prop];
    var isMeasured = MEASURED.indexOf(prop) >= 0;
    var isWritten = prop === 'fillStyle' || prop === 'strokeStyle' || prop === 'shadowColor' || prop === 'font';
    Object.defineProperty(Canvas2DContext.prototype, prop, {
      enumerable: true,
      get: function () { var v = this[priv]; return isWritten && typeof v === 'string' ? written(prop, v) : v; },
      set: function (v) {
        if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
          if (takes) { v = Number(v); if (v - v !== 0 || !takes(v)) return; }
          if (this[priv] !== v) { keepForRestore(this, priv); this[priv] = v; if (isMeasured) this._widths = null; }
          this._cmds.push(['prop', prop, v]);
          markCanvasDirty(this);
        } else if ((prop === 'fillStyle' || prop === 'strokeStyle') && v && v.__grad) {
          keepForRestore(this, priv);
          this[priv] = v;
          v._on = this;
          this._cmds.push(['grad', prop, v.__grad, v._args, v._stops.slice()]);
          markCanvasDirty(this);
        }
      },
    });
  });
  // A gradient or a pattern changed while a context draws with it: the page is given it again.
  g.__softnPaintChanged = function (paint) {
    var ctx = paint._on;
    if (ctx && ctx._fillStyle === paint) ctx.fillStyle = paint;
    if (ctx && ctx._strokeStyle === paint) ctx.strokeStyle = paint;
  };

  // The calls, and how many numbers each is given at least.
  var CALLS = {
    clearRect: 4, fillRect: 4, strokeRect: 4, beginPath: 0, closePath: 0,
    moveTo: 2, lineTo: 2, arc: 5, arcTo: 5, ellipse: 7, rect: 4, roundRect: 4,
    quadraticCurveTo: 4, bezierCurveTo: 6, fill: 0, stroke: 0, clip: 0,
    scale: 2, rotate: 1, translate: 2, transform: 6,
    setTransform: 6, resetTransform: 0, setLineDash: 0,
  };
  Object.keys(CALLS).forEach(function (method) {
    var numbers = CALLS[method];
    Canvas2DContext.prototype[method] = function () {
      var entry = [method];
      for (var i = 0; i < arguments.length; i++) {
        var v = arguments[i];
        // Not a number, or one without an end: the call does nothing, as in a browser. It
        // reached the page as 0, and a gap in a chart was a line to the edge of it.
        if (i < numbers && v - v !== 0) return;
        entry.push(v);
      }
      this._cmds.push(entry);
      markCanvasDirty(this);
    };
  });
  // Given one matrix, or none.
  var setSix = Canvas2DContext.prototype.setTransform;
  Canvas2DContext.prototype.setTransform = function (a, b, c, d, e, f) {
    if (arguments.length > 1) return setSix.call(this, a, b, c, d, e, f);
    var m = a || {};
    var of = function (v, plain) { return v === undefined ? plain : v; };
    return setSix.call(this, of(m.a, 1), of(m.b, 0), of(m.c, 0), of(m.d, 1), of(m.e, 0), of(m.f, 0));
  };
  ['fillText', 'strokeText'].forEach(function (method) {
    Canvas2DContext.prototype[method] = function (text, x, y, widest) {
      if (x - x !== 0 || y - y !== 0) return;
      this._cmds.push(widest === undefined ? [method, String(text), x, y] : [method, String(text), x, y, widest]);
      markCanvasDirty(this);
    };
  });
  // As new again, what was drawn on it too.
  Canvas2DContext.prototype.reset = function () { resetCanvas(this.canvas); };
  // By the name code gives it methods of its own by: CanvasRenderingContext2D.prototype.roundRect = ...
  Object.defineProperty(Canvas2DContext, 'name', { value: 'CanvasRenderingContext2D' });
  Object.defineProperty(Canvas2DContext.prototype, Symbol.toStringTag, { value: 'CanvasRenderingContext2D', configurable: true });
  if (typeof g.CanvasRenderingContext2D === 'undefined') g.CanvasRenderingContext2D = Canvas2DContext;

  // What the context's properties are read back as after restore(), as in a browser: the
  // drawing on the page was restored, and what the script read (its font, for measureText)
  // was what it had set last, inside the save() it had left.
  var plainSetLineDash = Canvas2DContext.prototype.setLineDash;
  Canvas2DContext.prototype.save = function () {
    this._saved.push(null);
    this._cmds.push(['save']);
    markCanvasDirty(this);
  };
  Canvas2DContext.prototype.restore = function () {
    var kept = this._saved.pop();
    if (kept) { for (var priv in kept) this[priv] = kept[priv]; this._widths = null; }
    this._cmds.push(['restore']);
    markCanvasDirty(this);
  };
  // As a browser takes a dash: finite numbers, none below zero (else the call changes nothing), twice over when odd.
  Canvas2DContext.prototype.setLineDash = function (segments) {
    var list = [];
    var given = segments && typeof segments.length === 'number' ? segments : [];
    for (var i = 0; i < given.length; i++) {
      var n = Number(given[i]);
      if (!isFinite(n) || n < 0) return;
      list.push(n);
    }
    keepForRestore(this, '_lineDash');
    this._lineDash = list.length % 2 ? list.concat(list) : list;
    return plainSetLineDash.apply(this, arguments);
  };
  Canvas2DContext.prototype.getLineDash = function () { return this._lineDash.slice(); };
  // What a text was measured as: the same labels are measured each time a chart is drawn.
  var METRICS = ['width', 'actualBoundingBoxLeft', 'actualBoundingBoxRight', 'fontBoundingBoxAscent', 'fontBoundingBoxDescent', 'actualBoundingBoxAscent', 'actualBoundingBoxDescent', 'emHeightAscent', 'emHeightDescent', 'hangingBaseline', 'alphabeticBaseline', 'ideographicBaseline'];
  var measured = Object.create(null);
  var measuredCount = 0;
  Canvas2DContext.prototype.measureText = function (text) {
    var s = String(text);
    var widths = this._widths;
    if (!widths) {
      var how = [];
      for (var i = 0; i < MEASURED.length; i++) how.push(this['_' + MEASURED[i]]);
      how = JSON.stringify([MEASURED, how]);
      widths = this._widths = measured[how] || (measured[how] = { how: how, said: Object.create(null) });
    }
    if (widths.said[s]) return widths.said[s];
    var said = askWorker('measure', widths.how, s);
    if (said) {
      var metrics = {};
      for (var k = 0; k < METRICS.length; k++) if (said[k] !== null) metrics[METRICS[k]] = said[k];
      // Not kept while a font of the app's is still being read there.
      if (said.length <= METRICS.length) {
        if (++measuredCount > 5000) { measured = Object.create(null); widths.said = Object.create(null); measuredCount = 1; }
        widths.said[s] = Object.freeze(metrics);
      }
      return metrics;
    }
    var sizeMatch = /(\d+(?:\.\d+)?)px/.exec(this._font);
    var px = sizeMatch ? parseFloat(sizeMatch[1]) : 12;
    var w = s.length * px * 0.56;
    return {
      width: w,
      actualBoundingBoxAscent: px * 0.8,
      actualBoundingBoxDescent: px * 0.2,
      fontBoundingBoxAscent: px * 0.85,
      fontBoundingBoxDescent: px * 0.25,
    };
  };
  Canvas2DContext.prototype.createImageData = function (w, h) {
    return w && typeof w === 'object' ? new GuestImageData(w.width, w.height) : new GuestImageData(Math.abs(w), Math.abs(h));
  };
  Canvas2DContext.prototype.putImageData = function (imgData, dx, dy, dirtyX, dirtyY, dirtyWidth, dirtyHeight) {
    if (!imgData || !imgData.data) return;
    var data = imgData.data;
    var width = imgData.width;
    var height = imgData.height;
    var x = dx || 0;
    var y = dy || 0;
    if (arguments.length >= 7) {
      // Only the dirty rectangle, held to the image as a browser holds it, and put where it is in
      // the image: the whole image was written, over what the rest of the canvas had.
      var rx = dirtyX | 0, ry = dirtyY | 0, rw = dirtyWidth | 0, rh = dirtyHeight | 0;
      if (rw < 0) { rx += rw; rw = -rw; }
      if (rh < 0) { ry += rh; rh = -rh; }
      if (rx < 0) { rw += rx; rx = 0; }
      if (ry < 0) { rh += ry; ry = 0; }
      if (rx + rw > width) rw = width - rx;
      if (ry + rh > height) rh = height - ry;
      if (rw <= 0 || rh <= 0) return;
      var part = new Uint8ClampedArray(rw * rh * 4);
      for (var row = 0; row < rh; row++) {
        var from = ((ry + row) * width + rx) * 4;
        part.set(data.subarray(from, from + rw * 4), row * rw * 4);
      }
      data = part;
      width = rw;
      height = rh;
      x = (x | 0) + rx;
      y = (y | 0) + ry;
    }
    var b64 = bytesToB64(new Uint8Array(data.buffer, data.byteOffset, data.byteLength));
    this._cmds.push(['putImageData', b64, width, height, x, y]);
    markCanvasDirty(this);
  };
  function addStop(off, col) {
    this._stops.push([Number(off) || 0, String(col)]);
    if (this._on) g.__softnPaintChanged(this);
  }
  Canvas2DContext.prototype.createLinearGradient = function (x0, y0, x1, y1) {
    var stops = [];
    return {
      __grad: 'linear',
      _args: [Number(x0) || 0, Number(y0) || 0, Number(x1) || 0, Number(y1) || 0],
      _stops: stops,
      addColorStop: addStop
    };
  };
  Canvas2DContext.prototype.createRadialGradient = function (x0, y0, r0, x1, y1, r1) {
    var stops = [];
    return {
      __grad: 'radial',
      _args: [Number(x0) || 0, Number(y0) || 0, Number(r0) || 0, Number(x1) || 0, Number(y1) || 0, Number(r1) || 0],
      _stops: stops,
      addColorStop: addStop
    };
  };
  // A canvas read back at once (toDataURL, getImageData). The canvas the app draws on is on
  // the page, a thread away, and answers nothing at once. For an app whose own code names
  // one of the two, the Worker keeps a canvas of its own beside each of the app's and draws
  // on it what the app draws; the app's script reads its picture back from that one.
  // What each image was last told to the Worker as, by its name there: kept with the image,
  // and gone with it (by name alone, it grew for as long as the app made images).
  var mirrored = typeof g.WeakMap === 'function' ? new g.WeakMap() : null;
  function mirrorPicture(ref, img, early) {
    if (g.__softnCanvasMirror !== true || typeof host === 'undefined' || typeof host.callSync !== 'function') return;
    var src = img && typeof img.getAttribute === 'function' ? img.getAttribute('src') : null;
    if (!src) return;
    var told = mirrored && img && typeof img === 'object' ? mirrored.get(img) : null;
    if (told && told[ref] === src) return;
    if (mirrored && img && typeof img === 'object') {
      if (!told) { told = {}; mirrored.set(img, told); }
      told[ref] = src;
    }
    var cors = typeof img.getAttribute === 'function' && img.getAttribute('crossorigin') !== null;
    try { host.callSync('canvas.image', ref, String(src), g.location ? g.location.pathname : '/index.html', early ? 'early' : '', cors ? 'cors' : ''); } catch (e) {}
  }
  // A picture is decoded for the Worker's copies as soon as its address is set, not when it
  // is first drawn: drawn in its own load handler, it was not decoded yet, and that drawing
  // never reached the copy. (The Worker also holds the load back until it has decoded it.)
  g.__softnMirrorPicture = function (img) {
    var ref = pictureRef(img);
    if (ref) mirrorPicture(ref, img, true);
  };
  if (g.__softnCanvasMirror === true && doc && typeof doc.querySelectorAll === 'function') {
    var writtenImages = doc.querySelectorAll('img');
    for (var wi = 0; wi < writtenImages.length; wi++) g.__softnMirrorPicture(writtenImages[wi]);
  }
  // Said once: a canvas is not read back here, and why.
  var readBackRefused = false;
  function cannotReadBack() {
    if (readBackRefused) return;
    readBackRefused = true;
    var why = typeof g.__softnCanvasMirror === 'string' ? g.__softnCanvasMirror : 'there is no canvas to read it from';
    g.console.warn('[SoftN] A canvas cannot be read back at once here (' + why + "): toDataURL() answers 'data:,' and getImageData() a transparent picture. canvas.toBlob() asks the page for its picture, and works.");
  }
  // What a read-back answer says it lacks, or why it was not given.
  var LACKING = {
    missing: "A picture drawn into a canvas had not reached the Worker's copy of it when the canvas was read back (one still loading, or a video's frame): what is read back lacks it.",
    partial: "The Worker let go of its copy of a canvas the app had not drawn on lately, to keep within what it holds for copies: what was drawn on it before then is not in what is read back.",
  };
  var REFUSED = {
    size: "A canvas larger than the Worker keeps a copy of was read back: toDataURL() answers 'data:,' and getImageData() a transparent picture. canvas.toBlob() asks the page for its picture, and works.",
    large: "A canvas was read back as more than reaches the app in one answer: toDataURL() answers 'data:,' and getImageData() a transparent picture. Read it in parts, or use canvas.toBlob(), which asks the page.",
    error: 'A canvas could not be read back: it answers as one with nothing drawn.',
  };
  // Everything drawn this turn that the Worker's copies do not have yet goes to them now, on
  // every canvas and in the order it was drawn, and is marked as theirs once they have it.
  function readBack(canvas, kind, extra) {
    if (g.__softnCanvasMirror !== true) { cannotReadBack(); return null; }
    if (!canvas || !canvas.__softnNode || typeof host === 'undefined' || typeof host.callSync !== 'function') return null;
    flushDrawing();
    var sent = [];
    var batches = [];
    for (var i = 0; i < __extraOps.length; i++) {
      var op = __extraOps[i];
      if (op[0] === 'k2d' && op[5] !== 'mirrored') { sent.push(op); batches.push([op[1], op[2], op[3], op[4]]); }
      else if (op[0] === 'k2dreset' && op[4] !== 'mirrored') { sent.push(op); batches.push([op[1], op[2], op[3], null]); }
    }
    var answer;
    try {
      answer = host.callSync.apply(host, [kind, String(canvas.__softnNode), String(canvas.width), String(canvas.height), JSON.stringify(batches)].concat(extra || []));
    } catch (e) {
      // Not taken (more drawing than one call carries): the copies have it at the end of the turn instead.
      warnOnce('carry', 'A canvas was read back after more drawing than reaches the Worker at once (a large putImageData): the answer is from before it, and the canvas is read whole again in the next turn.');
      return null;
    }
    for (var k = 0; k < sent.length; k++) sent[k][sent[k][0] === 'k2d' ? 5 : 4] = 'mirrored';
    if (answer && answer.lacking && LACKING[answer.lacking]) warnOnce('lacking:' + answer.lacking, LACKING[answer.lacking]);
    if (answer && answer.refused && REFUSED[answer.refused]) warnOnce('refused:' + answer.refused, REFUSED[answer.refused]);
    return answer;
  }
  // More of a canvas being read: nothing has been drawn since the call before.
  function readMore(canvas, extra) {
    try {
      return host.callSync.apply(host, ['canvas.pixels', String(canvas.__softnNode), String(canvas.width), String(canvas.height), '[]'].concat(extra));
    } catch (e) {
      return null;
    }
  }
  function notReadable() {
    var message = 'The canvas has a picture from another site drawn into it, and is not read back.';
    var error = typeof g.DOMException === 'function' ? new g.DOMException(message, 'SecurityError') : new Error(message);
    if (error.name !== 'SecurityError') { try { error.name = 'SecurityError'; } catch (e) {} }
    return error;
  }
  // The pixels come as base64, which the engine reads by itself.
  // Read in bands of as many rows as one answer carries; at most this many pixels in all.
  var PIXELS_AN_ANSWER = 900000;
  var MAX_READ_PIXELS = 8388608;
  Canvas2DContext.prototype.getImageData = function (x, y, w, h) {
    var left = Math.floor(Number(x) || 0);
    var top = Math.floor(Number(y) || 0);
    // A negative width or height reads the rectangle on the other side of x or y, as a browser reads it.
    var sw = Math.floor(Number(w) || 0);
    var sh = Math.floor(Number(h) || 0);
    if (sw < 0) left += sw;
    if (sh < 0) top += sh;
    var width = Math.max(1, Math.abs(sw));
    var height = Math.max(1, Math.abs(sh));
    if (width * height > MAX_READ_PIXELS) {
      warnOnce('read-size', 'getImageData() of more than ' + MAX_READ_PIXELS + ' pixels at once is not read back here: it answers a transparent picture. Read it in parts.');
      return new GuestImageData(width, height);
    }
    var rows = Math.max(1, Math.floor(PIXELS_AN_ANSWER / width));
    var data = null;
    for (var at = 0; at < height; at += rows) {
      var band = Math.min(rows, height - at);
      var where = [String(left), String(top + at), String(width), String(band)];
      var answer = at === 0 ? readBack(this.canvas, 'canvas.pixels', where) : readMore(this.canvas, where);
      if (answer && answer.tainted) throw notReadable();
      // No canvas to read from, or one past what is read: the size asked for, with nothing in it.
      if (!answer || !answer.pixels) return new GuestImageData(width, height);
      if (!data) data = new Uint8ClampedArray(width * height * 4);
      data.set(b64ToBytes(answer.pixels), at * width * 4);
    }
    return new GuestImageData(data, width, height);
  };
  // The name the page draws a picture by: an image on no page by its address, which is how
  // the page loaded it (apart, by that address); an image on the page, and any canvas, by
  // its node. An image on no page was named by a node the page was never told of, and a
  // game's sprites made with new Image() drew nothing.
  // One asked for with CORS (crossOrigin) is another picture than the same address without:
  // the page loads it apart, and a canvas it is drawn into can be read back.
  function pictureRef(img) {
    if (!img) return null;
    var src = typeof img.getAttribute === 'function' ? img.getAttribute('src') : null;
    var tag = img.tagName ? String(img.tagName).toUpperCase() : '';
    if (tag === 'IMG' && src && !img.isConnected) return img.getAttribute('crossorigin') !== null ? 'cors:' + src : src;
    if (img.__softnNode) return 'node:' + img.__softnNode;
    return src || null;
  }
  Canvas2DContext.prototype.drawImage = function (img) {
    var ref = pictureRef(img);
    if (!ref) return;
    // A video's frame is drawn on the page and not in the Worker's copy: said so there, once.
    if (img && img.tagName && String(img.tagName).toUpperCase() === 'VIDEO' && g.__softnCanvasMirror === true && mirrored && !mirrored.has(img)) {
      mirrored.set(img, {});
      try { host.callSync('canvas.image', ref, '', '/', 'none'); } catch (e) {}
    }
    mirrorPicture(ref, img);
    var args = ['drawImage', ref];
    for (var i = 1; i < arguments.length; i++) {
      var n = Number(arguments[i]);
      if (n - n !== 0) return;
      args.push(n);
    }
    this._cmds.push(args);
    markCanvasDirty(this);
  };

  // Expose Canvas2D hooks so the on-demand WebGL guest module (guest-webgl.ts) can attach when loaded.
  g.__softnMirrorPictureRef = mirrorPicture;
  g.__softnPictureRef = pictureRef;
  g.__softnBytesTo64 = bytesToB64;
  g.__softnClearCanvas2DDrawing = function (ctx) { if (__drawing === ctx) __drawing = null; };
  g.__softnRegisterCanvasGone = function (el, id) { if (__canvasGone && id) __canvasGone.register(el, id); };

  // A canvas's size as it is written: the digits it starts with, as a browser reads width="800px".
  function sizeWritten(canvas, name, plain) {
    var digits = /^\s*\+?(\d+)/.exec(canvas.getAttribute(name) || '');
    return digits ? Number(digits[1]) : plain;
  }
  // Writing the attribute is setting the size: it clears the canvas, whoever writes it (React does).
  function watchSize(canvas) {
    ['setAttribute', 'removeAttribute', 'toggleAttribute'].forEach(function (method) {
      var plain = canvas[method];
      Object.defineProperty(canvas, method, { configurable: true, writable: true, value: function (name) {
        var out = plain.apply(this, arguments);
        if (/^(?:width|height)$/i.test(name)) resetCanvas(this);
        return out;
      } });
    });
  }
  if (g.HTMLElement) {
    var origMake = doc && doc.createElement ? doc.createElement.bind(doc) : null;
    Object.defineProperty(g.HTMLElement.prototype, 'width', {
      configurable: true,
      get: function () {
        if (this.tagName === 'CANVAS') return sizeWritten(this, 'width', 300);
        return this.offsetWidth || 0;
      },
      set: function (v) {
        if (this.tagName === 'CANVAS') {
          var n = Number(v);
          var clean = Number.isFinite(n) && n >= 0 ? Math.floor(n) : 300;
          this.setAttribute('width', String(clean));
          if (this.__ctxGl) this.__ctxGl._resize(this.width, this.height);
        }
      },
    });
    Object.defineProperty(g.HTMLElement.prototype, 'height', {
      configurable: true,
      get: function () {
        if (this.tagName === 'CANVAS') return sizeWritten(this, 'height', 150);
        return this.offsetHeight || 0;
      },
      set: function (v) {
        if (this.tagName === 'CANVAS') {
          var n = Number(v);
          var clean = Number.isFinite(n) && n >= 0 ? Math.floor(n) : 150;
          this.setAttribute('height', String(clean));
          if (this.__ctxGl) this.__ctxGl._resize(this.width, this.height);
        }
      },
    });
    // Ensure canvas (and any direct canvas wrapper div such as R3F's events.connected container)
    // always reports a positive CSS box size even before the first asynchronous host box measurement
    // arrives (prevents divide-by-zero NaN in OrbitControls on the first drag pixel).
    if (g.Element && g.Element.prototype) {
      ['clientWidth', 'clientHeight', 'offsetWidth', 'offsetHeight'].forEach(function (dimProp) {
        var desc = Object.getOwnPropertyDescriptor(g.Element.prototype, dimProp);
        var origGet = desc && desc.get;
        if (typeof origGet !== 'function') return;
        var isWidth = dimProp === 'clientWidth' || dimProp === 'offsetWidth';
        Object.defineProperty(g.HTMLElement.prototype, dimProp, {
          configurable: true,
          get: function () {
            var v = origGet.call(this);
            if (v > 0) return v;
            if (this.tagName === 'CANVAS') {
              var cssVal = this.style ? parseFloat(isWidth ? this.style.width : this.style.height) : NaN;
              if (cssVal > 0 && isFinite(cssVal)) return Math.round(cssVal);
              return isWidth ? (this.width || 300) : (this.height || 150);
            }
            if (!this.style || this.style.display !== 'none') {
              var c1 = this.firstElementChild;
              if (c1) {
                if (c1.tagName === 'CANVAS') return c1[dimProp];
                var c2 = c1.firstElementChild;
                if (c2 && c2.tagName === 'CANVAS') return c2[dimProp];
              }
            }
            return v;
          },
        });
      });
    }
    g.HTMLElement.prototype.getContext = function (type, attrs) {
      if (this.tagName !== 'CANVAS') return null;
      if (type === '2d') {
        if (this.__ctxGl) return null;
        if (!this.__ctx2d) {
          this.__ctx2d = new Canvas2DContext(this);
          watchSize(this);
          if (__canvasGone && this.__softnNode) __canvasGone.register(this, this.__softnNode);
        }
        return this.__ctx2d;
      }
      if (type === 'webgl2' || type === 'webgl' || type === 'experimental-webgl') {
        if (this.__ctx2d) return null;
        // A canvas keeps the first successful context type. 'experimental-webgl' aliases WebGL 1.
        if (this.__ctxGl) return this.__ctxGl._isWebGL2 === (type === 'webgl2') ? this.__ctxGl : null;
        return typeof g.__softnCreateWebGLContext === 'function' ? g.__softnCreateWebGLContext(this, type, attrs) : null;
      }
      return null;
    };
    g.HTMLElement.prototype.toDataURL = function () {
      // A PNG, whatever kind was asked for: the kind a browser answers with when it has not the one named.
      if (this.tagName !== 'CANVAS') return 'data:,';
      var answer = readBack(this, 'canvas.dataurl', []);
      if (answer && answer.tainted) throw notReadable();
      return answer && typeof answer.url === 'string' && answer.url.indexOf('data:image/png;base64,') === 0 ? answer.url : 'data:,';
    };
    void origMake;
  }

  // Wrap '__softnDocTake' so Canvas2D and Split-Realm Three.js ops ride in the exact same turn flush!
  var origDocTake = g.__softnDocTake;
  // Hydrate and persist guest sessionStorage across reloads via IndexedDB session store.
  if (g.sessionStorage) {
    var ssInit = g.__softnInitSessionStorage;
    if (!ssInit && typeof host !== 'undefined' && typeof host.callSync === 'function') {
      try { ssInit = host.callSync('session', 'init'); } catch (_) { ssInit = null; }
    }
    if (ssInit && typeof ssInit === 'object') {
      var ssInitKeys = Object.keys(ssInit);
      for (var ski = 0; ski < ssInitKeys.length; ski++) {
        try { g.sessionStorage.setItem(ssInitKeys[ski], String(ssInit[ssInitKeys[ski]])); } catch (_) {}
      }
      try { delete g.__softnInitSessionStorage; } catch (_) { g.__softnInitSessionStorage = undefined; }
    }
    var origSsSet = g.sessionStorage.setItem;
    var origSsRemove = g.sessionStorage.removeItem;
    var origSsClear = g.sessionStorage.clear;
    if (typeof origSsSet === 'function') {
      g.sessionStorage.setItem = function (k, v) {
        var sk = String(k), sv = String(v);
        if (typeof host !== 'undefined' && typeof host.callSync === 'function') {
          var accepted = host.callSync('session', 'ss', 'set', sk, sv);
          if (accepted === false) {
            var qErr = new Error('QuotaExceededError: sessionStorage quota exceeded');
            qErr.name = 'QuotaExceededError';
            throw qErr;
          }
        }
        origSsSet.call(this, sk, sv);
      };
    }
    if (typeof origSsRemove === 'function') {
      g.sessionStorage.removeItem = function (k) {
        var sk = String(k);
        origSsRemove.call(this, sk);
        if (typeof host !== 'undefined' && typeof host.callSync === 'function') {
          try { host.callSync('session', 'ss', 'remove', sk, ''); } catch (_) {}
        }
      };
    }
    if (typeof origSsClear === 'function') {
      g.sessionStorage.clear = function () {
        origSsClear.call(this);
        if (typeof host !== 'undefined' && typeof host.callSync === 'function') {
          try { host.callSync('session', 'ss', 'clear', '', ''); } catch (_) {}
        }
      };
    }
  }
  var __lastRoutePath = g.location ? (g.location.pathname || '/') + (g.location.search || '') + (g.location.hash || '') : '';
  function syncRouteIfChanged() {
    if (!g.location || typeof host === 'undefined' || typeof host.callSync !== 'function') return;
    var cur = (g.location.pathname || '/') + (g.location.search || '') + (g.location.hash || '');
    if (cur && cur !== __lastRoutePath) {
      __lastRoutePath = cur;
      try { host.callSync('session', 'route', cur); } catch (_) {}
    }
  }
  g.__softnPushExtraOp = function (op) { __extraOps.push(op); };
  g.__softnDocTake = function (failed) {
    flushDrawing();
    if (typeof g.__softnFlushWebGL === 'function') g.__softnFlushWebGL();
    syncRouteIfChanged();
    while (__goneCanvases.length) {
      var goneId = __goneCanvases.shift();
      __extraOps.push(['k2dgone', goneId]);
      if (typeof g.__softnDisposeWebGLCanvas === 'function') g.__softnDisposeWebGLCanvas(goneId);
    }
    var domOps = origDocTake ? origDocTake(failed) : null;
    if (__extraOps.length === 0) return domOps;
    var extra = __extraOps.splice(0, __extraOps.length);
    return domOps ? domOps.concat(extra) : extra;
  };

  // ---------------------------------------------------------------------------
  // 3. Virtual-Origin 'fetch()' & Binary 'Response' ('arrayBuffer()', 'blob()')
  // ---------------------------------------------------------------------------
  // Bytes from base64. Made here a byte at a time, which is this engine's slowest work: a few
  // megabytes took more than a turn has and stopped the app. More than a little is made by
  // the Worker, which answers with numbers this engine reads at once, in pieces the bridge
  // carries (4 million characters from here, 16 MB of JSON back).
  var DECODED_BY_WORKER = 65536;
  var DECODE_PIECE = 3000000;
  function b64ToBytesHere(b64) {
    // What it will not read, atob says no to in a browser's words.
    if (from64) { try { return from64.call(Uint8Array, b64); } catch (e) {} }
    var bin = g.atob(b64);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function b64ToBytes(b64) {
    // The engine's own decoder passes over spaces itself. Taking them out first was most of the time a big file took to read.
    if (from64) { try { return from64.call(Uint8Array, String(b64)); } catch (e) {} }
    var text = String(b64).replace(/[\s]+/g, '');
    if (from64 || text.length < DECODED_BY_WORKER || typeof host === 'undefined' || typeof host.callSync !== 'function') return b64ToBytesHere(text);
    var pad = text.charAt(text.length - 1) === '=' ? (text.charAt(text.length - 2) === '=' ? 2 : 1) : 0;
    var out = new Uint8Array(Math.floor(text.length / 4) * 3 - pad);
    var at = 0;
    for (var from = 0; from < text.length; from += DECODE_PIECE) {
      var numbers = null;
      try { numbers = host.callSync('bytes.decode', text.slice(from, from + DECODE_PIECE)); } catch (e) { numbers = null; }
      if (!numbers || typeof numbers.length !== 'number') return b64ToBytesHere(text);
      out.set(numbers, at);
      at += numbers.length;
    }
    return at === out.length ? out : out.subarray(0, at);
  }
  g.__softnBytesFrom64 = b64ToBytes;

  // Where an answer came from, as a browser says it: the whole address, without its #part.
  function wholeAddress(url) {
    try { return new g.URL(url, g.location ? g.location.href : undefined).href.split('#')[0]; } catch (e) { return String(url); }
  }
  // A response the container made for a request: its body as the Worker handed it over.
  function responseOf(payload, url) {
    var response = Object.create(ContainerResponse.prototype);
    response.ok = !!payload.ok;
    response.status = Number(payload.status) || 200;
    response.statusText = payload.statusText || (response.ok ? 'OK' : 'Error');
    response.url = url ? wholeAddress(url) : '';
    response.type = /^https?:/.test(response.url) && !(g.location && response.url.indexOf(g.location.origin + '/') === 0) ? 'cors' : 'basic';
    response.redirected = false;
    response.headers = new g.Headers(payload.headers || {});
    response.bodyUsed = false;
    Object.defineProperty(response, '_payload', { value: payload, enumerable: false });
    return response;
  }
  g.__softnResponse = responseOf;
  // new Response(body, init), as the app's own code makes one (a stand-in for fetch, a blob or
  // a stream read whole): the body as it was given, and the status and headers of init. It was
  // read as one the Worker had handed over: its text was '', its status 200 whatever it was
  // given, its headers none, and new Response(null) threw.
  function ContainerResponse(body, init) {
    if (!(this instanceof ContainerResponse)) throw new TypeError("Failed to construct 'Response': Please use the 'new' operator, this DOM object constructor cannot be called as a function.");
    var options = init === undefined || init === null ? {} : init;
    if (typeof options !== 'object' && typeof options !== 'function') throw new TypeError("Failed to construct 'Response': The provided value is not of type 'ResponseInit'.");
    var status = options.status === undefined ? 200 : Number(options.status);
    if (!(status >= 200 && status <= 599) || Math.floor(status) !== status) throw new RangeError("Failed to construct 'Response': The status provided (" + options.status + ') is outside the range [200, 599].');
    var headers = new g.Headers(options.headers || {});
    // Kept as the web keeps it when the response is made: words, a copy of bytes, a blob, or a stream read when it is asked for.
    var kept;
    var type = null;
    if (body === undefined || body === null) kept = { body: '' };
    else if (typeof body === 'string') { kept = { body: body }; type = 'text/plain;charset=UTF-8'; }
    else if (body instanceof ArrayBuffer) kept = { bytes: new Uint8Array(body.slice(0)) };
    else if (body.buffer instanceof ArrayBuffer && typeof body.byteLength === 'number') kept = { bytes: new Uint8Array(body.buffer.slice(body.byteOffset || 0, (body.byteOffset || 0) + body.byteLength)) };
    else if (typeof g.URLSearchParams === 'function' && body instanceof g.URLSearchParams) { kept = { body: body.toString() }; type = 'application/x-www-form-urlencoded;charset=UTF-8'; }
    else if (typeof g.FormData === 'function' && body instanceof g.FormData && typeof g.__softnFormBlob === 'function') { var form = g.__softnFormBlob(body); kept = { blob: form.blob }; type = form.type; }
    else if (typeof body.arrayBuffer === 'function' && typeof body.size === 'number') { kept = { blob: body }; type = body.type ? String(body.type) : null; }
    else if (typeof body.getReader === 'function') kept = { stream: body };
    else { kept = { body: String(body) }; type = 'text/plain;charset=UTF-8'; }
    if (type && !headers.has('content-type')) headers.set('content-type', type);
    this.ok = status >= 200 && status < 300;
    this.status = status;
    this.statusText = options.statusText === undefined ? '' : String(options.statusText);
    this.url = '';
    this.type = 'default';
    this.redirected = false;
    this.headers = headers;
    this.bodyUsed = false;
    Object.defineProperty(this, '_payload', { value: kept, enumerable: false });
  }
  ContainerResponse.json = function (data, init) {
    var text = JSON.stringify(data);
    if (text === undefined) throw new TypeError("Failed to execute 'json' on 'Response': The data is not JSON serializable");
    var options = init || {};
    var headers = new g.Headers(options.headers || {});
    if (!headers.has('content-type')) headers.set('content-type', 'application/json');
    return new ContainerResponse(text, { status: options.status, statusText: options.statusText, headers: headers });
  };
  // The bytes of a body given as bytes, a blob or a stream: read once, and shared by its clones.
  function givenBytes(kept) {
    if (kept.bytes) return Promise.resolve(kept.bytes);
    if (!kept.read) {
      kept.read = kept.blob
        ? kept.blob.arrayBuffer().then(function (buffer) { return new Uint8Array(buffer); })
        : readWhole(kept.stream);
    }
    return kept.read;
  }
  function readWhole(stream) {
    var reader = stream.getReader();
    var parts = [];
    var size = 0;
    var step = function () {
      return reader.read().then(function (got) {
        if (got.done) {
          var out = new Uint8Array(size);
          for (var i = 0, at = 0; i < parts.length; at += parts[i].length, i++) out.set(parts[i], at);
          return out;
        }
        var chunk = got.value;
        if (!chunk || !(chunk.buffer instanceof ArrayBuffer) || typeof chunk.byteLength !== 'number') throw new TypeError('Failed to read the body of the response: a part of its stream is not bytes (a Uint8Array).');
        parts.push(new Uint8Array(chunk.buffer, chunk.byteOffset || 0, chunk.byteLength).slice());
        size += chunk.byteLength;
        return step();
      });
    };
    return step();
  }
  function isGiven(kept) { return !!(kept.bytes || kept.blob || kept.stream); }
  ContainerResponse.prototype.text = function () {
    this.bodyUsed = true;
    if (typeof this._payload.body === 'string') return Promise.resolve(this._payload.body);
    if (typeof this._payload.base64 === 'string') {
      return Promise.resolve(new g.TextDecoder().decode(b64ToBytes(this._payload.base64)));
    }
    if (isGiven(this._payload)) return givenBytes(this._payload).then(function (u8) { return new g.TextDecoder().decode(u8); });
    return Promise.resolve('');
  };
  ContainerResponse.prototype.json = function () {
    return this.text().then(function (t) { return JSON.parse(t); });
  };
  ContainerResponse.prototype.bytes = function () {
    this.bodyUsed = true;
    if (typeof this._payload.base64 === 'string') return Promise.resolve(b64ToBytes(this._payload.base64));
    // A copy each time: what the app does with one is not the body of the response or its clones.
    if (isGiven(this._payload)) return givenBytes(this._payload).then(function (u8) { return u8.slice(); });
    return Promise.resolve(new g.TextEncoder().encode(this._payload.body || ''));
  };
  ContainerResponse.prototype.arrayBuffer = function () {
    return this.bytes().then(function (u8) { return u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength); });
  };
  ContainerResponse.prototype.blob = function () {
    var ct = this.headers.get('content-type') || 'application/octet-stream';
    return this.bytes().then(function (u8) {
      return { size: u8.byteLength, type: ct, arrayBuffer: function () { return Promise.resolve(u8.buffer); }, text: function () { return Promise.resolve(new g.TextDecoder().decode(u8)); } };
    });
  };
  ContainerResponse.prototype.clone = function () {
    var copy = responseOf(this._payload, this.url);
    copy.ok = this.ok;
    copy.status = this.status;
    copy.statusText = this.statusText;
    copy.type = this.type;
    copy.headers = new g.Headers(this.headers);
    return copy;
  };

  g.Response = ContainerResponse;
  g.fetch = function (input, init) {
    return new Promise(function (resolve, reject) {
      var rawUrl = typeof input === 'string' ? input : input && input.url ? String(input.url) : String(input);
      var method = init && init.method ? String(init.method).toUpperCase() : 'GET';
      var origin = g.location && g.location.origin ? g.location.origin : 'https://app.softn.local';
      var isLocalVfs =
        (method === 'GET' || method === 'HEAD') &&
        (rawUrl.indexOf(origin + '/') === 0 || !/^[a-zA-Z][a-zA-Z0-9+.-]*:|^\/\//.test(rawUrl));

      if (isLocalVfs) {
        try {
          var vfsReply = host.callSync('vfs.fetch', rawUrl, g.location ? g.location.pathname : '/index.html');
          if (!vfsReply || !vfsReply.backend) {
            // What a file is, without what it holds.
            if (method === 'HEAD' && vfsReply) { vfsReply.body = ''; delete vfsReply.base64; }
            resolve(responseOf(vfsReply, rawUrl));
            return;
          }
        } catch (err) {
          reject(new TypeError(err && err.message ? err.message : 'VFS fetch failed'));
          return;
        }
      }

      var reqOpts = { method: method, headers: {}, body: undefined };
      if (init && init.headers) {
        var h = init.headers instanceof g.Headers ? init.headers : new g.Headers(init.headers);
        h.forEach(function (v, k) { reqOpts.headers[k] = v; });
      }
      if (init && init.body !== undefined && init.body !== null) {
        // FormData, URLSearchParams, a blob, bytes: each as the web sends it (guest-web-apis.ts).
        if (typeof g.__softnEncodeBody === 'function') {
          var sent = g.__softnEncodeBody(init.body, reqOpts.headers);
          if (sent.bodyParts !== undefined) reqOpts.bodyParts = sent.bodyParts;
          else if (sent.bodyBase64 !== undefined) reqOpts.bodyBase64 = sent.bodyBase64;
          else reqOpts.body = sent.body;
        } else {
          reqOpts.body = typeof init.body === 'string' ? init.body : JSON.stringify(init.body);
        }
      }

      host.call('net.fetch', [rawUrl, JSON.stringify(reqOpts)], function (reply) {
        if (!reply || reply.error) {
          reject(new TypeError(reply && reply.error ? String(reply.error) : 'Network fetch denied or failed'));
        } else {
          resolve(responseOf(reply, rawUrl));
        }
      });
    });
  };
  if (g.window) {
    g.window.fetch = g.fetch;
    g.window.Response = g.Response;
  }

  // ---------------------------------------------------------------------------
  // 4. Built-in 'softn:*' Capability Bridges (vendor shims load on demand)
  // ---------------------------------------------------------------------------
  var listeners = new Map();
  g.db.subscribe = function (name, listener) {
    if (typeof name !== 'string' || !name || typeof listener !== 'function') {
      throw new TypeError('db.subscribe requires a collection name and listener');
    }
    var group = listeners.get(name);
    if (!group) {
      group = new Set();
      listeners.set(name, group);
      host.callSync('xdb.watch', name, '1');
    }
    var handler = function () { __softnShell.callApp('db.subscribe listener', listener); };
    group.add(handler);
    return function () {
      if (group.delete(handler) && group.size === 0) {
        listeners.delete(name);
        host.callSync('xdb.watch', name, '0');
      }
    };
  };
  g.__softnDbChanged = function (names) {
    names.forEach(function (name) {
      var group = listeners.get(name);
      if (group) Array.from(group).forEach(function (listener) {
        try { if (group.has(listener)) listener(); }
        catch (error) { console.error(error && error.message ? error.message : String(error)); }
      });
    });
  };

  var backend = {
    call: function (action, input, callback) {
      var promise = new Promise(function (resolve) {
        host.call('backend.call', [String(action), JSON.stringify(input === undefined ? {} : input)], resolve);
      });
      return typeof callback === 'function' ? promise.then(function (reply) { callback(reply); return reply; }) : promise;
    }
  };
  var __audioOp = function (op, payload, callback) {
    var promise = new Promise(function (resolve) {
      host.call('audio.op', [String(op), JSON.stringify(payload === undefined ? {} : payload)], resolve);
    });
    if (typeof callback === 'function') {
      return promise.then(function (reply) {
        try { callback(reply); } catch (_) {}
        if (typeof g.__softnAfterWindowEvent === 'function') g.__softnAfterWindowEvent('audio');
        return reply;
      });
    }
    return promise;
  };
  var audio = {
    play: function (src, optsOrCb, maybeCb) {
      var opts = (optsOrCb && typeof optsOrCb === 'object') ? optsOrCb : {};
      var cb = typeof optsOrCb === 'function' ? optsOrCb : maybeCb;
      return __audioOp('play', { src: src, options: opts }, cb);
    },
    stop: function (handle, cb) {
      if (handle && typeof handle.then === 'function') {
        return handle.then(function (res) {
          var h = res && typeof res.handle === 'string' ? res.handle : undefined;
          return h ? __audioOp('stop', { handle: h }, cb) : { stopped: false };
        });
      }
      if (typeof handle === 'function') {
        return __audioOp('stopAll', {}, handle);
      }
      return __audioOp('stop', handle ? { handle: String(handle) } : {}, cb);
    },
    pause: function (handle, cb) {
      return __audioOp('pause', { handle: String(handle || '') }, cb);
    },
    resume: function (handle, cb) {
      return __audioOp('resume', { handle: String(handle || '') }, cb);
    },
    stopAll: function (cb) {
      return __audioOp('stopAll', {}, cb);
    },
    setVolume: function (volume, cb) {
      return __audioOp('setVolume', { volume: volume }, cb);
    },
    setGain: function (handle, volume, cb) {
      return __audioOp('setGain', { handle: String(handle || ''), volume: volume }, cb);
    },
    setRate: function (handle, rate, cb) {
      return __audioOp('setRate', { handle: String(handle || ''), rate: rate }, cb);
    },
    whenEnded: function (handle, cb) {
      if (handle && typeof handle.then === 'function') {
        return handle.then(function (res) {
          var h = res && typeof res.handle === 'string' ? res.handle : '';
          return __audioOp('whenEnded', { handle: h }, cb);
        });
      }
      return __audioOp('whenEnded', { handle: String(handle || '') }, cb);
    }
  };
  g.__softnAudioStreamOpen = function (streamId, options) {
    return new Promise(function (resolve) {
      host.call('audio.stream.open', [String(streamId), JSON.stringify(options || {})], resolve);
    });
  };
  g.__softnAudioStreamCmd = function (streamId, cmd, payload) {
    var body = typeof payload === 'string' ? payload : JSON.stringify(payload === undefined ? {} : payload);
    host.call('audio.stream.cmd', [String(streamId), String(cmd), body], function () {});
  };
  if (typeof g.Audio !== 'function') {
    var GuestAudio = function (src) {
      this.src = src != null ? String(src) : '';
      this.volume = 1;
      this.loop = false;
      this.muted = false;
      this.playbackRate = 1;
      this.currentTime = 0;
      this.paused = true;
      this.ended = false;
      this.preload = 'auto';
      this._handle = null;
      this._playGen = 0;
      this._listeners = Object.create(null);
    };
    GuestAudio.prototype.addEventListener = function (type, fn, opts) {
      if (typeof fn !== 'function') return;
      var k = String(type || '');
      if (!this._listeners[k]) this._listeners[k] = [];
      this._listeners[k].push({ fn: fn, once: !!(opts && (opts === true ? false : opts.once)) });
    };
    GuestAudio.prototype.removeEventListener = function (type, fn) {
      var arr = this._listeners[String(type || '')];
      if (!arr) return;
      for (var i = arr.length - 1; i >= 0; i--) {
        if (arr[i].fn === fn) arr.splice(i, 1);
      }
    };
    GuestAudio.prototype._emit = function (type, detail) {
      var arr = this._listeners[type];
      var ev = Object.assign({ type: type, target: this, currentTarget: this }, detail || {});
      var prop = this['on' + type];
      if (typeof prop === 'function') __softnShell.callApp('on' + type + ' handler', prop, this, ev);
      if (!arr || !arr.length) return;
      var copy = arr.slice();
      for (var i = 0; i < copy.length; i++) {
        if (copy[i].once) this.removeEventListener(type, copy[i].fn);
        __softnShell.callApp(type + ' listener', copy[i].fn, this, ev);
      }
    };
    GuestAudio.prototype.load = function () {};
    GuestAudio.prototype.pause = function () {
      this._playGen++;
      this.paused = true;
      if (this._handle) {
        var h = this._handle;
        this._handle = null;
        audio.stop(h);
      }
    };
    GuestAudio.prototype.play = function () {
      var self = this;
      if (!self.src) return Promise.resolve();
      if (self._handle) { audio.stop(self._handle); self._handle = null; }
      var gen = ++self._playGen;
      self.paused = false;
      self.ended = false;
      var vol = self.muted ? 0 : self.volume;
      return audio.play(self.src, { volume: vol, loop: !!self.loop, rate: self.playbackRate, into: self._into }).then(function (res) {
        if (self._playGen !== gen) {
          if (res && res.handle) audio.stop(res.handle);
          return { played: false, reason: 'superseded' };
        }
        if (res && res.handle) {
          self._handle = res.handle;
          if (res.played) self._emit('play');
          audio.whenEnded(res.handle).then(function (out) {
            if (self._handle === res.handle) self._handle = null;
            if (self._playGen !== gen) return;
            self.paused = true;
            if (out && out.status === 'ended') {
              self.ended = true;
              self._emit('ended');
            } else if (out && out.status === 'error') {
              self._emit('error', { message: out.reason || 'Audio playback error' });
            }
          });
        } else {
          self.paused = true;
        }
        return res;
      });
    };
    g.Audio = GuestAudio;
    if (g.window) g.window.Audio = GuestAudio;
  }
  // WebAssembly modules the app ships, each in a worker of its own (wasm-apps.ts). Every answer is
  // a promise of what a classic app's callback is given: { handle, exports, … }, { value } or { error }.
  // Every failure is an answer, { error }: what cannot be sent too (make gives what is sent).
  var wasmOp = function (op, make, callback) {
    var promise = new Promise(function (resolve) {
      try {
        var args = make();
        var length = args.reduce(function (n, arg) { return n + arg.length; }, 0);
        if (length > 4000000) throw new Error('A script gives a module at most 3 MB at once: put what is larger among the files of the app and give it as { bundle: "its path" }');
        host.call('wasm.op', [op].concat(args), resolve);
      } catch (error) {
        resolve({ error: error && error.message ? error.message : String(error) });
      }
    });
    if (typeof callback !== 'function') return promise;
    return promise.then(function (reply) {
      try { callback(reply); } catch (error) { console.error(error && error.message ? error.message : String(error)); }
      return reply;
    });
  };
  // NaN and the infinities, which JSON would make null, are marked so that a float gets them; a BigInt is a 64-bit number.
  var wasmNumbers = function (list) {
    return Array.from(list, function (n) { return typeof n === 'number' && !isFinite(n) ? { nonFinite: String(n) } : typeof n === 'bigint' ? { i64: String(n) } : n; });
  };
  var wasmBytes = function (value) {
    var bytes = value instanceof ArrayBuffer ? new Uint8Array(value) : ArrayBuffer.isView(value) ? new Uint8Array(value.buffer, value.byteOffset, value.byteLength) : null;
    if (!bytes) return value;
    var parts = [];
    for (var i = 0; i < bytes.length; i += 0x8000) parts.push(String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)));
    return { base64: btoa(parts.join('')) };
  };
  var wasmOptions = function (options) {
    if (!options || typeof options !== 'object') return '{}';
    var sent = Object.assign({}, options);
    if ('stdin' in sent) sent.stdin = wasmBytes(sent.stdin);
    if (sent.files && typeof sent.files === 'object' && !Array.isArray(sent.files)) {
      sent.files = {};
      Object.keys(options.files).forEach(function (path) { sent.files[path] = wasmBytes(options.files[path]); });
    }
    return JSON.stringify(sent);
  };
  var wasmSource = function (source) {
    var given = wasmBytes(source);
    return given !== null && typeof given === 'object' ? JSON.stringify(given) : String(given);
  };
  var wasm = {
    load: function (source, options, cb) {
      if (typeof options === 'function') { cb = options; options = {}; }
      return wasmOp('load', function () { return [wasmSource(source), wasmOptions(options)]; }, cb);
    },
    call: function (handle, name, args, options, cb) {
      if (typeof args === 'function') { cb = args; args = []; options = {}; }
      if (typeof options === 'function') { cb = options; options = {}; }
      var list = args === undefined ? [] : Array.isArray(args) ? args : [args];
      return wasmOp('call', function () { return [String(handle), String(name), JSON.stringify(wasmNumbers(list.map(wasmBytes))), wasmOptions(options)]; }, cb);
    },
    run: function (source, options, cb) {
      if (typeof options === 'function') { cb = options; options = {}; }
      return wasmOp('run', function () { return [wasmSource(source), wasmOptions(options)]; }, cb);
    },
    read: function (handle, ptr, length, as, cb) {
      if (typeof as === 'function') { cb = as; as = 'bytes'; }
      return wasmOp('read', function () { return [String(handle), String(ptr), String(length), as == null ? 'bytes' : String(as)]; }, cb);
    },
    write: function (handle, ptr, data, cb) {
      return wasmOp('write', function () {
        var sent = data === undefined ? '' : wasmBytes(data);
        if (sent && typeof sent === 'object' && !Array.isArray(sent)) {
          var marked = {};
          Object.keys(sent).forEach(function (key) { marked[key] = Array.isArray(sent[key]) || ArrayBuffer.isView(sent[key]) ? wasmNumbers(sent[key]) : sent[key]; });
          sent = marked;
        }
        return [String(handle), String(ptr), JSON.stringify(sent)];
      }, cb);
    },
    release: function (handle, cb) { return wasmOp('release', function () { return [String(handle)]; }, cb); },
    releaseAll: function (cb) { return wasmOp('releaseAll', function () { return []; }, cb); }
  };
  g.playSoundFromAsset = function (src, opts) { return audio.play(src, opts || {}); };
  g.softn = g.softn || {};
  g.softn.backend = backend;
  g.softn.audio = audio;
  g.softn.wasm = wasm;
  if (g.window) {
    g.window.softn = g.softn;
    g.window.playSoundFromAsset = g.playSoundFromAsset;
  }

  if (typeof __softnModules !== 'undefined') {
    // 'softn:db' — Synchronous Worker-local XDB backed by host persistence
    __softnModules.define('softn:db', async function (__exports) {
      __exports.db = g.db;
      __exports.subscribe = g.db.subscribe;
      __exports.default = g.db;
    });

    __softnModules.define('softn:backend', async function (__exports) {
      __exports.backend = backend;
      __exports.default = backend;
    });

    __softnModules.define('softn:audio', async function (__exports) {
      __exports.audio = audio;
      __exports.play = audio.play;
      __exports.stop = audio.stop;
      __exports.pause = audio.pause;
      __exports.resume = audio.resume;
      __exports.stopAll = audio.stopAll;
      __exports.setVolume = audio.setVolume;
      __exports.setGain = audio.setGain;
      __exports.setRate = audio.setRate;
      __exports.whenEnded = audio.whenEnded;
      __exports.default = audio;
    });

    __softnModules.define('softn:wasm', async function (__exports) {
      Object.keys(wasm).forEach(function (name) { __exports[name] = wasm[name]; });
      __exports.wasm = wasm;
      __exports.default = wasm;
    });

    __softnModules.define('softn:api', async function (__exports) {
      var api = {
        fetch: async function (path, init) {
          if (typeof path !== 'string' || !/^\/api\//.test(path)) throw new TypeError('Expected an app route under /api/.');
          var opts = init || {};
          var options = { method: String(opts.method || 'GET').toUpperCase() };
          if (opts.headers) {
            options.headers = {};
            new g.Headers(opts.headers).forEach(function (v, k) { options.headers[k] = v; });
          }
          if (opts.body !== undefined) {
            if (typeof g.FormData === 'function' && opts.body instanceof g.FormData) {
              // Convert FormData entries into a plain object (with base64 file payloads) rather
              // than letting JSON.stringify serialize FormData to an empty object.
              var formObj = Object.create(null);
              var entries = [];
              opts.body.forEach(function (val, key) { entries.push([key, val]); });
              for (var ei = 0; ei < entries.length; ei++) {
                var ek = entries[ei][0];
                var ev = entries[ei][1];
                if (ev && typeof ev.arrayBuffer === 'function') {
                  var buf = new Uint8Array(await ev.arrayBuffer());
                  formObj[ek] = { name: ev.name || 'file', type: ev.type || 'application/octet-stream', size: buf.byteLength, base64: bytesToB64(buf) };
                } else {
                  formObj[ek] = ev;
                }
              }
              options.body = formObj;
            } else if (typeof g.Blob === 'function' && opts.body instanceof g.Blob) {
              var blobBuf = new Uint8Array(await opts.body.arrayBuffer());
              options.body = { name: opts.body.name || 'blob', type: opts.body.type || 'application/octet-stream', size: blobBuf.byteLength, base64: bytesToB64(blobBuf) };
            } else if (typeof g.URLSearchParams === 'function' && opts.body instanceof g.URLSearchParams) {
              options.body = opts.body.toString();
            } else {
              var contentType = options.headers && options.headers['content-type'];
              options.body = typeof opts.body === 'string' && contentType && /\bjson\b/i.test(contentType)
                ? JSON.parse(opts.body) : opts.body;
            }
          }
          var reply = await backend.call('nativeRequest', { url: path, options: options });
          if (!reply || reply.error || !reply.result) throw new TypeError(reply && reply.error || 'Backend request failed.');
          var result = reply.result;
          return responseOf({
            ok: result.status >= 200 && result.status < 300,
            status: result.status,
            headers: result.headers || { 'content-type': 'application/json' },
            body: JSON.stringify(result.body)
          }, path);
        }
      };
      __exports.api = api;
      __exports.fetch = api.fetch;
      __exports.default = api;
    });

    // 'softn:storage' — App-scoped localStorage
    __softnModules.define('softn:storage', async function (__exports) {
      __exports.storage = g.localStorage;
      __exports.default = g.localStorage;
    });

    // 'softn:net' — Capability-gated fetch
    __softnModules.define('softn:net', async function (__exports) {
      __exports.fetch = g.fetch;
      __exports.default = { fetch: g.fetch };
    });

    // 'softn:sqlite' — Sandboxed XDB SQLite 3 database capability (async host RPC)
    __softnModules.define('softn:sqlite', async function (__exports) {
      function toHexBytes(input) {
        var u8 = input instanceof Uint8Array
          ? input
          : (input instanceof ArrayBuffer
            ? new Uint8Array(input)
            : (ArrayBuffer.isView(input)
              ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
              : null));
        if (!u8) throw new TypeError('Expected Uint8Array or ArrayBuffer for SQLite blob');
        var out = '';
        for (var i = 0; i < u8.length; i++) {
          var h = u8[i].toString(16);
          out += h.length === 1 ? '0' + h : h;
        }
        return out;
      }
      function sqlInt(value) {
        return { type: 'integer', value: typeof value === 'bigint' ? value.toString() : String(value) };
      }
      function sqlDecimal(value) {
        return { type: 'decimal', value: String(value) };
      }
      function sqlBlob(input) {
        if (typeof input === 'string') {
          return { type: 'blob', hex: input.replace(/^0x/i, '').toLowerCase() };
        }
        return { type: 'blob', hex: toHexBytes(input) };
      }
      function serializeParams(params) {
        if (params === undefined) return '';
        return JSON.stringify(params, function (_key, val) {
          if (typeof val === 'bigint') {
            return { type: 'integer', value: val.toString() };
          }
          if (val instanceof Uint8Array || val instanceof ArrayBuffer || ArrayBuffer.isView(val)) {
            return { type: 'blob', hex: toHexBytes(val) };
          }
          return val;
        });
      }
      function sqlRpc(op, args) {
        return new Promise(function (resolve, reject) {
          host.call('sqlite.op', [op, JSON.stringify(args || [])], function (reply) {
            if (!reply || reply.error) {
              reject(new Error(reply && reply.error ? String(reply.error) : 'SQLite operation failed'));
            } else {
              resolve(reply.result);
            }
          });
        });
      }
      function resolveExecOpts(defaultMode, opts) {
        var o = opts && typeof opts === 'object' ? opts : {};
        var mode = o.valueMode;
        if (!mode) {
          if (o.lossless === true) mode = 'lossless';
          else if (o.lossless === false) mode = 'legacy';
          else mode = defaultMode;
        }
        var out = { valueMode: mode };
        if (o.unsignedOverflow) out.unsignedOverflow = o.unsignedOverflow;
        return out;
      }
      function wrapDbHandle(opened, defaultValueMode) {
        if (opened && opened.error) throw new Error(opened.error);
        var id = opened.id;
        var mode = defaultValueMode || 'legacy';
        var handle = {
          id: id,
          readOnly: Boolean(opened.readOnly),
          temporary: Boolean(opened.temporary),
          workspaceId: opened.workspaceId || null,
          schemaVersion: typeof opened.schemaVersion === 'number' ? opened.schemaVersion : 0,
          query: function (sql, params, opts) {
            return sqlRpc('query', [id, String(sql), serializeParams(params), resolveExecOpts(mode, opts)]).then(function (res) {
              if (res && res.error) throw new Error(res.error);
              var cols = (res && res.columns) || [];
              var rawRows = (res && res.rows) || [];
              var rows = rawRows.map(function (arr) {
                var obj = {};
                for (var i = 0; i < cols.length; i++) obj[cols[i]] = arr[i];
                return obj;
              });
              return { columns: cols, rows: rows, rawRows: rawRows };
            });
          },
          execute: function (sql, params, opts) {
            return sqlRpc('execute', [id, String(sql), serializeParams(params), resolveExecOpts(mode, opts)]).then(function (res) {
              if (res && res.error) throw new Error(res.error);
              return res;
            });
          },
          all: function (sql, params, opts) {
            return this.query(sql, params, opts).then(function (res) { return res.rows; });
          },
          first: function (sql, params, opts) {
            return this.query(sql, params, opts).then(function (res) { return res.rows.length > 0 ? res.rows[0] : null; });
          },
          get: function (sql, params, opts) {
            return this.first(sql, params, opts);
          },
          run: function (sql, params, opts) {
            return this.execute(sql, params, opts);
          },
          transaction: async function (fn) {
            if (typeof fn !== 'function') throw new TypeError('db.transaction expects a function');
            await handle.execute('BEGIN');
            try {
              var out = await fn(handle);
              await handle.execute('COMMIT');
              return out;
            } catch (err) {
              await handle.execute('ROLLBACK').catch(function () {});
              throw err;
            }
          },
          getSchema: function () {
            return sqlRpc('get_schema', [id]);
          },
          integrityCheck: function (opts) {
            return sqlRpc('integrity_check', [id, opts || {}]);
          },
          clone: function (opts) {
            return sqlRpc('clone', [id, opts || {}]).then(function (cloned) {
              return wrapDbHandle(cloned, 'lossless');
            });
          },
          exportBytes: async function (opts) {
            var res = await sqlRpc('export_bytes', [id, opts || {}]);
            if (res && res.readToken) {
              return g.__softnReadStagedBytes(res.readToken, res.byteLength);
            }
            if (res && typeof res.base64 === 'string') {
              return typeof g.__softnBytesFrom64 === 'function' ? g.__softnBytesFrom64(res.base64) : new Uint8Array(0);
            }
            throw new Error('Failed to export SQLite database bytes');
          },
          exportSnapshot: async function (opts) {
            var res = await sqlRpc('export_snapshot', [id, opts || {}]);
            var bytes = res && res.readToken
              ? await g.__softnReadStagedBytes(res.readToken, res.byteLength)
              : new Uint8Array(0);
            return {
              bytes: bytes,
              byteLength: res.byteLength,
              checksum: res.checksum,
              revision: res.revision,
              schemaVersion: res.schemaVersion,
              consistency: res.consistency,
              pageSize: res.pageSize,
              pageCount: res.pageCount,
            };
          },
          flush: function () {
            return sqlRpc('flush', [id]);
          },
          getPersistenceStatus: function () {
            return sqlRpc('persistence_status', [id]);
          },
          getMigrationStatus: function () {
            return sqlRpc('migration_status', [id]);
          },
          seedJson: function (seed) {
            var payload = typeof seed === 'string' ? seed : JSON.stringify(seed);
            return sqlRpc('seed_json', [id, payload]).then(function (res) {
              if (res && res.error) throw new Error(res.error);
              return res;
            });
          },
          dispose: function () {
            return sqlRpc('dispose', [id]);
          },
          close: function () {
            return sqlRpc('close', [id]);
          },
        };
        return handle;
      }
      function open(name, opts) {
        var o = opts && typeof opts === 'object' ? opts : {};
        var mode = o.valueMode || (o.lossless === true ? 'lossless' : 'legacy');
        return sqlRpc('open', [name || 'app.db', o]).then(function (opened) {
          return wrapDbHandle(opened, mode);
        });
      }
      function create(opts) {
        var o = opts && typeof opts === 'object' ? opts : { temporary: true };
        var mode = o.valueMode || (o.lossless === false ? 'legacy' : 'lossless');
        return sqlRpc('create', [o]).then(function (opened) {
          return wrapDbHandle(opened, mode);
        });
      }
      async function importBytes(bytes, opts) {
        var o = opts && typeof opts === 'object' ? opts : {};
        var mode = o.valueMode || (o.lossless === false ? 'legacy' : 'lossless');
        var stageToken = await g.__softnStageBytes(bytes);
        var opened = await sqlRpc('import_bytes', [{ stageToken: stageToken }, o]);
        return wrapDbHandle(opened, mode);
      }
      async function createWorkspace(budget) {
        var ws = await sqlRpc('workspace_create', [budget || {}]);
        var wsId = ws.id;
        var disposed = false;
        return {
          id: wsId,
          limits: ws.limits,
          create: async function (opts) {
            if (disposed) throw new Error('Workspace has been disposed');
            var o = opts && typeof opts === 'object' ? opts : {};
            var mode = o.valueMode || (o.lossless === false ? 'legacy' : 'lossless');
            var opened = await sqlRpc('workspace_create_db', [wsId, o]);
            return wrapDbHandle(opened, mode);
          },
          import: async function (bytes, opts) {
            if (disposed) throw new Error('Workspace has been disposed');
            var o = opts && typeof opts === 'object' ? opts : {};
            var mode = o.valueMode || (o.lossless === false ? 'legacy' : 'lossless');
            var stageToken = await g.__softnStageBytes(bytes);
            var opened = await sqlRpc('workspace_import_bytes', [wsId, { stageToken: stageToken }, o]);
            return wrapDbHandle(opened, mode);
          },
          importBytes: function (bytes, opts) {
            return this.import(bytes, opts);
          },
          cancel: function () {
            return sqlRpc('workspace_cancel', [wsId]);
          },
          dispose: async function () {
            if (disposed) return { disposed: true, closedHandles: 0 };
            disposed = true;
            return sqlRpc('workspace_dispose', [wsId]);
          },
        };
      }
      var sqlite = {
        open: open,
        create: create,
        importBytes: importBytes,
        createWorkspace: createWorkspace,
        sqlInt: sqlInt,
        sqlDecimal: sqlDecimal,
        sqlBlob: sqlBlob,
      };
      g.softn = g.softn || {};
      g.softn.sqlite = sqlite;
      __exports.sqlite = sqlite;
      __exports.open = open;
      __exports.create = create;
      __exports.importBytes = importBytes;
      __exports.createWorkspace = createWorkspace;
      __exports.sqlInt = sqlInt;
      __exports.sqlDecimal = sqlDecimal;
      __exports.sqlBlob = sqlBlob;
      __exports.default = sqlite;
    });

    // Cross-platform Device & Hardware Bridges ('softn:device', 'softn:camera',
    // 'softn:bluetooth', 'softn:location', 'softn:haptics', 'softn:notifications')
    function deviceRpc(namespace, method, params) {
      return new Promise(function (resolve, reject) {
        host.call('device.call', [String(namespace), String(method), JSON.stringify(params || {})], function (reply) {
          if (!reply || reply.error) {
            reject(new Error(reply && reply.error ? String(reply.error) : (namespace + '.' + method + ' failed')));
          } else {
            resolve(reply.result);
          }
        });
      });
    }

    var softnDevice = {
      getInfo: function () { return deviceRpc('device', 'getInfo', {}); },
      share: function (opts) { return deviceRpc('device', 'share', opts || {}); },
      clipboardWrite: function (text) { return deviceRpc('device', 'clipboardWrite', { text: String(text == null ? '' : text) }); },
    };
    var softnCamera = {
      isAvailable: function () { return deviceRpc('camera', 'isAvailable', {}); },
      takePhoto: function (opts) { return deviceRpc('camera', 'takePhoto', opts || {}); },
    };
    var softnBluetooth = {
      isAvailable: function () { return deviceRpc('bluetooth', 'isAvailable', {}); },
      scan: function (opts) { return deviceRpc('bluetooth', 'scan', opts || {}); },
      connect: function (deviceId) { return deviceRpc('bluetooth', 'connect', { deviceId: String(deviceId || '') }); },
      disconnect: function (deviceId) { return deviceRpc('bluetooth', 'disconnect', { deviceId: String(deviceId || '') }); },
      read: function (deviceId, serviceUuid, characteristicUuid) {
        return deviceRpc('bluetooth', 'read', {
          deviceId: String(deviceId || ''),
          serviceUuid: String(serviceUuid || ''),
          characteristicUuid: String(characteristicUuid || ''),
        });
      },
      write: function (deviceId, serviceUuid, characteristicUuid, base64, withoutResponse) {
        return deviceRpc('bluetooth', 'write', {
          deviceId: String(deviceId || ''),
          serviceUuid: String(serviceUuid || ''),
          characteristicUuid: String(characteristicUuid || ''),
          base64: String(base64 || ''),
          withoutResponse: Boolean(withoutResponse),
        });
      },
    };
    var softnLocation = {
      isAvailable: function () { return deviceRpc('location', 'isAvailable', {}); },
      getCurrentPosition: function (opts) { return deviceRpc('location', 'getCurrentPosition', opts || {}); },
    };
    var softnHaptics = {
      isAvailable: function () { return deviceRpc('haptics', 'isAvailable', {}); },
      impact: function (style) { return deviceRpc('haptics', 'impact', { style: style || 'medium' }); },
      vibrate: function (durationMs) { return deviceRpc('haptics', 'vibrate', { durationMs: Number(durationMs) || 40 }); },
    };
    var softnNotifications = {
      isAvailable: function () { return deviceRpc('notifications', 'isAvailable', {}); },
      notify: function (opts) {
        var payload = typeof opts === 'string' ? { title: opts } : (opts || {});
        return deviceRpc('notifications', 'notify', payload);
      },
    };

    g.softn.device = softnDevice;
    g.softn.camera = softnCamera;
    g.softn.bluetooth = softnBluetooth;
    g.softn.location = softnLocation;
    g.softn.haptics = softnHaptics;
    g.softn.notifications = softnNotifications;

    __softnModules.define('softn:device', async function (__exports) {
      __exports.device = softnDevice;
      __exports.getInfo = softnDevice.getInfo;
      __exports.share = softnDevice.share;
      __exports.clipboardWrite = softnDevice.clipboardWrite;
      __exports.default = softnDevice;
    });
    __softnModules.define('softn:camera', async function (__exports) {
      __exports.camera = softnCamera;
      __exports.isAvailable = softnCamera.isAvailable;
      __exports.takePhoto = softnCamera.takePhoto;
      __exports.default = softnCamera;
    });
    __softnModules.define('softn:bluetooth', async function (__exports) {
      __exports.bluetooth = softnBluetooth;
      __exports.ble = softnBluetooth;
      __exports.isAvailable = softnBluetooth.isAvailable;
      __exports.scan = softnBluetooth.scan;
      __exports.connect = softnBluetooth.connect;
      __exports.disconnect = softnBluetooth.disconnect;
      __exports.read = softnBluetooth.read;
      __exports.write = softnBluetooth.write;
      __exports.default = softnBluetooth;
    });
    __softnModules.define('softn:location', async function (__exports) {
      __exports.location = softnLocation;
      __exports.isAvailable = softnLocation.isAvailable;
      __exports.getCurrentPosition = softnLocation.getCurrentPosition;
      __exports.default = softnLocation;
    });
    __softnModules.define('softn:haptics', async function (__exports) {
      __exports.haptics = softnHaptics;
      __exports.isAvailable = softnHaptics.isAvailable;
      __exports.impact = softnHaptics.impact;
      __exports.vibrate = softnHaptics.vibrate;
      __exports.default = softnHaptics;
    });
    __softnModules.define('softn:notifications', async function (__exports) {
      __exports.notifications = softnNotifications;
      __exports.isAvailable = softnNotifications.isAvailable;
      __exports.notify = softnNotifications.notify;
      __exports.default = softnNotifications;
    });

    // Hosted React 18 vendor shim loads on demand via guest-react-vendor.ts when an app uses JSX or imports react.
  }
})();
`;
