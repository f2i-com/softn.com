/**
 * What a canvas has besides its drawing: Path2D, whether a point is in a path, patterns, and
 * the matrices these are moved by. A group of guest-web-extras.ts, for an app that names one.
 *
 * The questions (`isPointInPath`, `isPointInStroke`) are put to a canvas of the Worker's own
 * (canvas-ask.ts), whose geometry is the browser's. Where it has none (a session with no page,
 * an old browser) the lines here answer: right for a filled path, near for a stroke's ends,
 * corners and dashes.
 */
const MATRIX = String.raw`
(function () {
  var g = globalThis;
  var x = g.__softnExtra;
  // Sixteen numbers, a column after a column, as they are in the names m11, m12 …
  var PLACES = { a: 0, b: 1, c: 4, d: 5, e: 12, f: 13 };
  for (var i = 0; i < 16; i++) PLACES['m' + ((i >> 2) + 1) + ((i & 3) + 1)] = i;
  var SIX = [0, 1, 4, 5, 12, 13];
  var plain = function () { return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; };
  var times = function (a, b) {
    var out = [];
    for (var c = 0; c < 16; c += 4) for (var r = 0; r < 4; r++) out.push(a[r] * b[c] + a[4 + r] * b[c + 1] + a[8 + r] * b[c + 2] + a[12 + r] * b[c + 3]);
    return out;
  };
  // An angle in degrees: a quarter turn is one, not nearly one.
  var turn = function (degrees) {
    var quarter = degrees / 90;
    if (quarter % 1 === 0) return [[0, 1], [1, 0], [0, -1], [-1, 0]][((quarter % 4) + 4) % 4];
    return [Math.sin(degrees * Math.PI / 180), Math.cos(degrees * Math.PI / 180)];
  };
  var inverse = function (m) {
    var out = [], det = 0;
    var minor = function (row, column) {
      var v = [];
      for (var at = 0; at < 16; at++) if ((at & 3) !== row && at >> 2 !== column) v.push(m[at]);
      return v[0] * (v[4] * v[8] - v[5] * v[7]) - v[3] * (v[1] * v[8] - v[2] * v[7]) + v[6] * (v[1] * v[5] - v[2] * v[4]);
    };
    for (var c = 0; c < 4; c++) det += m[c * 4] * minor(0, c) * (c % 2 ? -1 : 1);
    if (!det || det - det !== 0) return null;
    for (var i = 0; i < 16; i++) out.push(minor(i >> 2, i & 3) * (((i >> 2) + i) % 2 ? -1 : 1) / det);
    return out;
  };
  // A transform as a style writes it, in the lengths and angles that mean the same everywhere.
  var LENGTHS = { px: 1, in: 96, cm: 96 / 2.54, mm: 96 / 25.4, pt: 4 / 3, pc: 16 };
  var ANGLES = { deg: 1, rad: 180 / Math.PI, turn: 360, grad: 0.9 };
  var read = function (text) {
    var all = new DOMMatrix();
    var bad = function () { throw x.failure("Failed to construct 'DOMMatrix': Failed to parse '" + text + "'.", 'SyntaxError'); };
    var left = text.trim();
    if (!left || left === 'none') return all;
    var one = /^([a-z0-9]+)\(([^()]*)\)\s*/i;
    for (var found; left; left = left.slice(found[0].length)) {
      if (!(found = one.exec(left))) bad();
      var name = found[1].toLowerCase();
      var n = found[2].split(',').map(function (part, i) {
        var number = /^\s*([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)([a-z]*)\s*$/i.exec(part);
        if (!number) bad();
        var units = /^translate/.test(name) ? LENGTHS : /^skew/.test(name) || /^rotate/.test(name) && (name !== 'rotate3d' || i === 3) ? ANGLES : null;
        // Nothing needs a unit to be nothing.
        var size = !units || !number[2] && !Number(number[1]) ? (number[2] ? 0 : 1) : units[number[2].toLowerCase()];
        return Number(number[1]) * (size || bad());
      });
      if (name === 'matrix' && n.length === 6 || name === 'matrix3d' && n.length === 16) all.multiplySelf(new DOMMatrix(n));
      else if (name === 'translate' || name === 'translate3d') all.translateSelf(n[0], n[1], n[2]);
      else if (name === 'scale' || name === 'scale3d') all.scaleSelf(n[0], n[1], n[2]);
      else if (name === 'rotate' || name === 'rotatez') all.rotateSelf(n[0]);
      else if (name === 'rotate3d') all.rotateAxisAngleSelf(n[0], n[1], n[2], n[3]);
      else if (name === 'rotatex') all.rotateAxisAngleSelf(1, 0, 0, n[0]);
      else if (name === 'rotatey') all.rotateAxisAngleSelf(0, 1, 0, n[0]);
      else if (name === 'translatex') all.translateSelf(n[0]);
      else if (name === 'translatey') all.translateSelf(0, n[0]);
      else if (name === 'translatez') all.translateSelf(0, 0, n[0]);
      else if (name === 'scalex') all.scaleSelf(n[0], 1);
      else if (name === 'scaley') all.scaleSelf(1, n[0]);
      else if (name === 'scalez') all.scaleSelf(1, 1, n[0]);
      else if (name === 'skewx') all.skewXSelf(n[0]);
      else if (name === 'skewy') all.skewYSelf(n[0]);
      else if (name === 'skew') all.multiplySelf({ b: Math.tan((n[1] || 0) * Math.PI / 180), c: Math.tan(n[0] * Math.PI / 180) });
      else bad();
    }
    return all;
  };
  var given = function (v, otherwise) { return v === undefined ? otherwise : Number(v); };

  class DOMMatrixReadOnly {
    constructor(init) {
      var m = plain();
      var flat = true;
      if (init !== undefined) {
        if (typeof init === 'object' && init && (typeof init.length === 'number' || init[Symbol.iterator])) {
          var list = Array.from(init, Number);
          if (list.length !== 6 && list.length !== 16) throw new TypeError("Failed to construct 'DOMMatrix': The sequence must contain 6 elements for a 2D matrix or 16 elements for a 3D matrix.");
          if (list.length === 16) { m = list; flat = false; }
          else SIX.forEach(function (at, i) { m[at] = list[i]; });
        } else {
          var from = init instanceof DOMMatrixReadOnly ? init : read(String(init));
          m = from._m.slice();
          flat = from.is2D;
        }
      }
      Object.defineProperty(this, '_m', { value: m, writable: true });
      Object.defineProperty(this, '_flat', { value: flat, writable: true });
    }
    get is2D() { return this._flat; }
    get isIdentity() { return this._m.join() === plain().join(); }
    static fromMatrix(other) {
      var made = new this();
      other = other || {};
      if (other instanceof DOMMatrixReadOnly) { made._m = other._m.slice(); made._flat = other._flat; return made; }
      for (var name in PLACES) if (other[name] !== undefined) made._m[PLACES[name]] = Number(other[name]);
      made._flat = other.is2D !== undefined ? !!other.is2D : made._m.every(function (v, at) { return SIX.indexOf(at) >= 0 || v === plain()[at]; });
      return made;
    }
    static fromFloat32Array(list) { return new this(list); }
    static fromFloat64Array(list) { return new this(list); }
    inverse() { return DOMMatrix.fromMatrix(this).invertSelf(); }
    flipX() { return DOMMatrix.fromMatrix(this).multiplySelf({ a: -1 }); }
    flipY() { return DOMMatrix.fromMatrix(this).multiplySelf({ d: -1 }); }
    scaleNonUniform(sx, sy) { return this.scale(sx, given(sy, 1)); }
    transformPoint(point) {
      var p = DOMPoint.fromPoint(point), m = this._m;
      var row = function (r) { return m[r] * p.x + m[4 + r] * p.y + m[8 + r] * p.z + m[12 + r] * p.w; };
      return this._flat && p.z === 0 && p.w === 1 ? new DOMPoint(m[0] * p.x + m[4] * p.y + m[12], m[1] * p.x + m[5] * p.y + m[13]) : new DOMPoint(row(0), row(1), row(2), row(3));
    }
    toFloat32Array() { return new Float32Array(this._m); }
    toFloat64Array() { return new Float64Array(this._m); }
    toJSON() {
      var out = {};
      for (var name in PLACES) out[name] = this._m[PLACES[name]];
      out.is2D = this.is2D;
      out.isIdentity = this.isIdentity;
      return out;
    }
    toString() {
      var m = this._m;
      if (m.some(function (v) { return v - v !== 0; })) throw x.failure("Failed to execute 'toString' on 'DOMMatrixReadOnly': DOMMatrix cannot be serialized with NaN or Infinity values.", 'InvalidStateError');
      return this._flat ? 'matrix(' + SIX.map(function (at) { return m[at]; }).join(', ') + ')' : 'matrix3d(' + m.join(', ') + ')';
    }
  }
  class DOMMatrix extends DOMMatrixReadOnly {
    multiplySelf(other) { var by = DOMMatrixReadOnly.fromMatrix(other); this._m = times(this._m, by._m); this._flat = this._flat && by._flat; return this; }
    preMultiplySelf(other) { var by = DOMMatrixReadOnly.fromMatrix(other); this._m = times(by._m, this._m); this._flat = this._flat && by._flat; return this; }
    translateSelf(tx, ty, tz) {
      var by = plain();
      by[12] = given(tx, 0); by[13] = given(ty, 0); by[14] = given(tz, 0);
      this._m = times(this._m, by);
      if (by[14]) this._flat = false;
      return this;
    }
    scaleSelf(sx, sy, sz, ox, oy, oz) {
      var by = plain();
      by[0] = given(sx, 1); by[5] = given(sy, by[0]); by[10] = given(sz, 1);
      this.translateSelf(ox, oy, oz);
      this._m = times(this._m, by);
      if (by[10] !== 1) this._flat = false;
      return this.translateSelf(-given(ox, 0), -given(oy, 0), -given(oz, 0));
    }
    scale3dSelf(s, ox, oy, oz) { s = given(s, 1); return this.scaleSelf(s, s, s, ox, oy, oz); }
    rotateSelf(rx, ry, rz) {
      if (ry === undefined && rz === undefined) { rz = rx; rx = 0; }
      this.rotateAxisAngleSelf(0, 0, 1, given(rz, 0));
      if (given(ry, 0)) this.rotateAxisAngleSelf(0, 1, 0, ry);
      if (given(rx, 0)) this.rotateAxisAngleSelf(1, 0, 0, rx);
      return this;
    }
    rotateFromVectorSelf(px, py) { return this.rotateSelf(Math.atan2(given(py, 0), given(px, 0)) * 180 / Math.PI); }
    rotateAxisAngleSelf(ax, ay, az, angle) {
      ax = given(ax, 0); ay = given(ay, 0); az = given(az, 0);
      var long = Math.hypot(ax, ay, az);
      var by = turn(given(angle, 0));
      var s = by[0], c = by[1], t = 1 - c;
      if (ax || ay) this._flat = false;
      if (!long || !(s || t)) return this;
      ax /= long; ay /= long; az /= long;
      this._m = times(this._m, [
        t * ax * ax + c, t * ax * ay + s * az, t * ax * az - s * ay, 0,
        t * ax * ay - s * az, t * ay * ay + c, t * ay * az + s * ax, 0,
        t * ax * az + s * ay, t * ay * az - s * ax, t * az * az + c, 0,
        0, 0, 0, 1,
      ]);
      return this;
    }
    skewXSelf(angle) { return this.multiplySelf({ c: Math.tan(given(angle, 0) * Math.PI / 180) }); }
    skewYSelf(angle) { return this.multiplySelf({ b: Math.tan(given(angle, 0) * Math.PI / 180) }); }
    invertSelf() {
      var out = inverse(this._m);
      if (!out) this._flat = false;
      this._m = out || plain().map(function () { return NaN; });
      return this;
    }
    setMatrixValue(text) { var from = read(String(text)); this._m = from._m; this._flat = from._flat; return this; }
  }
  // Each that changes the matrix has one that leaves it and answers another.
  ['multiply', 'translate', 'scale', 'scale3d', 'rotate', 'rotateFromVector', 'rotateAxisAngle', 'skewX', 'skewY'].forEach(function (name) {
    Object.defineProperty(DOMMatrixReadOnly.prototype, name, { configurable: true, writable: true, value: function () {
      var made = DOMMatrix.fromMatrix(this);
      return made[name + 'Self'].apply(made, arguments);
    } });
  });
  Object.keys(PLACES).forEach(function (name) {
    var at = PLACES[name];
    var get = function () { return this._m[at]; };
    Object.defineProperty(DOMMatrixReadOnly.prototype, name, { configurable: true, enumerable: true, get: get });
    Object.defineProperty(DOMMatrix.prototype, name, { configurable: true, enumerable: true, get: get, set: function (v) {
      this._m[at] = Number(v);
      if (SIX.indexOf(at) < 0 && this._m[at] !== plain()[at]) this._flat = false;
    } });
  });
  class DOMPointReadOnly {
    constructor(px, py, pz, pw) { this.x = given(px, 0); this.y = given(py, 0); this.z = given(pz, 0); this.w = given(pw, 1); }
    static fromPoint(p) { p = p || {}; return new this(p.x, p.y, p.z, p.w); }
    matrixTransform(matrix) { return DOMMatrix.fromMatrix(matrix).transformPoint(this); }
    toJSON() { return { x: this.x, y: this.y, z: this.z, w: this.w }; }
  }
  class DOMPoint extends DOMPointReadOnly {}
  x.define('DOMMatrixReadOnly', DOMMatrixReadOnly);
  x.define('DOMMatrix', DOMMatrix);
  x.define('WebKitCSSMatrix', DOMMatrix);
  x.define('DOMPointReadOnly', DOMPointReadOnly);
  x.define('DOMPoint', DOMPoint);
  [[DOMMatrixReadOnly, 'DOMMatrixReadOnly'], [DOMMatrix, 'DOMMatrix'], [DOMPointReadOnly, 'DOMPointReadOnly'], [DOMPoint, 'DOMPoint']].forEach(function (one) {
    Object.defineProperty(one[0].prototype, Symbol.toStringTag, { value: one[1], configurable: true });
  });
})();
`;

const PATH = String.raw`
(function () {
  var g = globalThis;
  var x = g.__softnExtra;
  var proto = g.CanvasRenderingContext2D && g.CanvasRenderingContext2D.prototype;
  if (!proto || typeof proto.beginPath !== 'function') return;
  // A path's steps, and how many numbers each has at least.
  var STEPS = { moveTo: 2, lineTo: 2, arc: 5, arcTo: 5, ellipse: 7, rect: 4, roundRect: 4, quadraticCurveTo: 4, bezierCurveTo: 6, closePath: 0 };
  // Not one a browser leaves out (a number that is none), or stops at (a circle smaller than nothing).
  var isStep = function (step) {
    for (var i = 1; i <= STEPS[step[0]]; i++) if (step[i] - step[i] !== 0) return false;
    return !(step[0] === 'arc' && step[3] < 0 || step[0] === 'arcTo' && step[5] < 0 || step[0] === 'ellipse' && (step[3] < 0 || step[4] < 0));
  };

  // A path written as an SVG's is, read into the steps a canvas draws.
  var SIZES = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 };
  var NUMBER = /[\s,]*([-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?)/iy;
  var FLAG = /[\s,]*([01])/y;
  var readPath = function (text) {
    var steps = [];
    var put = function () { steps.push(Array.prototype.slice.call(arguments)); };
    var cx = 0, cy = 0, sx = 0, sy = 0, px = 0, py = 0, last = '';
    var parts = /([MLHVCSQTAZ])([^MLHVCSQTAZ]*)/gi;
    var found;
    if (!/^\s*m/i.test(text)) return steps;
    while ((found = parts.exec(text))) {
      var letter = found[1];
      var kind = letter.toLowerCase();
      var size = SIZES[kind];
      var numbers = [];
      for (var at = 0, one; ; at = pattern.lastIndex) {
        // The two flags of an arc are a digit each, and may be written against what follows them.
        var pattern = kind === 'a' && (numbers.length % 7 === 3 || numbers.length % 7 === 4) ? FLAG : NUMBER;
        pattern.lastIndex = at;
        if (!(one = pattern.exec(found[2]))) break;
        numbers.push(Number(one[1]));
      }
      if (size === 0) { put('closePath'); cx = sx; cy = sy; last = kind; continue; }
      for (var i = 0; i + size <= numbers.length; i += size) {
        var n = numbers.slice(i, i + size);
        if (letter === kind) {
          // Written from where the last step ended.
          if (kind === 'h') n[0] += cx;
          else if (kind === 'v') n[0] += cy;
          else if (kind === 'a') { n[5] += cx; n[6] += cy; }
          else for (var k = 0; k < size; k += 2) { n[k] += cx; n[k + 1] += cy; }
        }
        if (kind === 'm') { if (i === 0) { put('moveTo', n[0], n[1]); sx = n[0]; sy = n[1]; } else put('lineTo', n[0], n[1]); }
        else if (kind === 'l') put('lineTo', n[0], n[1]);
        else if (kind === 'h') { n = [n[0], cy]; put('lineTo', n[0], n[1]); }
        else if (kind === 'v') { n = [cx, n[0]]; put('lineTo', n[0], n[1]); }
        else if (kind === 'c' || kind === 's') {
          if (kind === 's') n = (last === 'c' ? [2 * cx - px, 2 * cy - py] : [cx, cy]).concat(n);
          put('bezierCurveTo', n[0], n[1], n[2], n[3], n[4], n[5]);
          px = n[2]; py = n[3];
        } else if (kind === 'q' || kind === 't') {
          if (kind === 't') n = (last === 'q' ? [2 * cx - px, 2 * cy - py] : [cx, cy]).concat(n);
          put('quadraticCurveTo', n[0], n[1], n[2], n[3]);
          px = n[0]; py = n[1];
        } else if (kind === 'a') arcTo(put, cx, cy, n);
        cx = n[n.length - 2]; cy = n[n.length - 1];
        last = kind === 's' ? 'c' : kind === 't' ? 'q' : kind;
      }
    }
    return steps;
  };
  // An SVG's arc, told by its ends, as a canvas's, told by its middle.
  var arcTo = function (put, x1, y1, n) {
    var rx = Math.abs(n[0]), ry = Math.abs(n[1]), turn = n[2] * Math.PI / 180, x2 = n[5], y2 = n[6];
    if (!rx || !ry) { put('lineTo', x2, y2); return; }
    if (x1 === x2 && y1 === y2) return;
    var cos = Math.cos(turn), sin = Math.sin(turn);
    var dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
    var ux = cos * dx + sin * dy, uy = cos * dy - sin * dx;
    var over = (ux * ux) / (rx * rx) + (uy * uy) / (ry * ry);
    if (over > 1) { rx *= Math.sqrt(over); ry *= Math.sqrt(over); }
    var below = rx * rx * uy * uy + ry * ry * ux * ux;
    var scale = Math.sqrt(Math.max(0, (rx * rx * ry * ry - below) / below)) * (!!n[3] === !!n[4] ? -1 : 1);
    var mx = scale * rx * uy / ry, my = -scale * ry * ux / rx;
    put('ellipse', cos * mx - sin * my + (x1 + x2) / 2, sin * mx + cos * my + (y1 + y2) / 2, rx, ry, turn,
      Math.atan2((uy - my) / ry, (ux - mx) / rx), Math.atan2((-uy - my) / ry, (-ux - mx) / rx), !n[4]);
  };

  var Path2D = function Path2D(from) {
    if (!(this instanceof Path2D)) throw new TypeError("Failed to construct 'Path2D': Please use the 'new' operator.");
    Object.defineProperty(this, '_steps', { value: from instanceof Path2D ? from._steps.slice() : from === undefined ? [] : readPath(String(from)) });
  };
  Object.keys(STEPS).forEach(function (name) {
    Path2D.prototype[name] = function () { var step = [name].concat(Array.prototype.slice.call(arguments)); if (isStep(step)) this._steps.push(step); };
  });
  var numbersOf = function (matrix) {
    return ['a', 'b', 'c', 'd', 'e', 'f'].map(function (name, i) { return matrix[name] === undefined ? (i === 0 || i === 3 ? 1 : 0) : Number(matrix[name]); });
  };
  Path2D.prototype.addPath = function (path, matrix) {
    if (!(path instanceof Path2D)) throw new TypeError("Failed to execute 'addPath' on 'Path2D': parameter 1 is not of type 'Path2D'.");
    var theirs = path._steps.slice();
    if (matrix) theirs = [['save'], ['transform'].concat(numbersOf(matrix))].concat(theirs, [['restore']]);
    for (var i = 0; i < theirs.length; i++) this._steps.push(theirs[i]);
  };
  Object.defineProperty(Path2D.prototype, Symbol.toStringTag, { value: 'Path2D', configurable: true });
  x.define('Path2D', Path2D);

  // The context's own path, and where its drawing is moved to: kept from here on, to be put
  // back after a Path2D is drawn, and to say what a point is in.
  var PLAIN = [1, 0, 0, 1, 0, 0];
  var times = function (m, n) {
    return [m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1], m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3], m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5]];
  };
  var stateOf = function (ctx) {
    var state = ctx._path;
    // Setting the canvas's size, to the one it has too, begins its context again: its path,
    // its transform and its saved states are those of a new one.
    if (!state || state.of !== ctx._saved) ctx._path = state = { of: ctx._saved, path: [], at: PLAIN, m: PLAIN, saved: [] };
    return state;
  };
  var plain = {};
  // After a call the context took (one with a number that is none is let be), with its command.
  var after = function (name, change) {
    plain[name] = proto[name];
    proto[name] = function () {
      var state = stateOf(this);
      var before = this._cmds.length;
      plain[name].apply(this, arguments);
      if (this._cmds.length > before) change(state, this._cmds[this._cmds.length - 1]);
    };
  };
  after('beginPath', function (s) { s.path = []; s.at = PLAIN; });
  Object.keys(STEPS).forEach(function (name) {
    after(name, function (s, step) {
      if (!isStep(step)) return;
      // Each step where the drawing was moved to at the time.
      if (s.at !== s.m) { s.path.push(['setTransform'].concat(s.m)); s.at = s.m; }
      s.path.push(step);
    });
  });
  after('save', function (s) { s.saved.push(s.m); });
  after('restore', function (s) { if (s.saved.length) s.m = s.saved.pop(); });
  // What each call that moves the drawing multiplies by.
  var MOVES = {
    scale: function (a) { return [+a[1], 0, 0, +a[2], 0, 0]; },
    rotate: function (a) { var c = Math.cos(a[1]), n = Math.sin(a[1]); return [c, n, -n, c, 0, 0]; },
    translate: function (a) { return [1, 0, 0, 1, +a[1], +a[2]]; },
    transform: function (a) { return a.slice(1, 7).map(Number); },
  };
  Object.keys(MOVES).forEach(function (name) { after(name, function (s, a) { s.m = times(s.m, MOVES[name](a)); }); });
  after('setTransform', function (s, a) { s.m = a.slice(1, 7).map(Number); });
  after('resetTransform', function (s) { s.m = PLAIN; });
  proto.getTransform = function () { return new g.DOMMatrix(stateOf(this).m); };
  var draw = function (ctx, steps) { for (var i = 0; i < steps.length; i++) plain[steps[i][0]].apply(ctx, steps[i].slice(1)); };
  ['fill', 'stroke', 'clip'].forEach(function (name) {
    var own = proto[name];
    proto[name] = function (path) {
      if (!(path instanceof Path2D)) return own.apply(this, arguments);
      plain.beginPath.call(this);
      draw(this, path._steps);
      own.apply(this, Array.prototype.slice.call(arguments, 1));
      // The path it was in the middle of, begun again.
      var state = stateOf(this);
      plain.beginPath.call(this);
      if (!state.path.length) return undefined;
      plain.save.call(this);
      plain.resetTransform.call(this);
      draw(this, state.path);
      plain.restore.call(this);
      return undefined;
    };
  });

  // A gradient that goes round.
  proto.createConicGradient = function (angle, cx, cy) {
    var made = this.createLinearGradient(0, 0, 0, 0);
    made.__grad = 'conic';
    made._args = [Number(angle) || 0, Number(cx) || 0, Number(cy) || 0];
    return made;
  };
  // A picture painted over and over. A canvas is taken as it is now: from a copy, which nothing draws on after.
  var CanvasPattern = function CanvasPattern(ref, how, picture) {
    this.__grad = 'pattern';
    this._args = [ref, how];
    this._stops = [];
    this._picture = picture;
  };
  CanvasPattern.prototype.setTransform = function (matrix) {
    this._args = [this._args[0], this._args[1], numbersOf(matrix || {})];
    g.__softnPaintChanged(this);
  };
  x.define('CanvasPattern', CanvasPattern);
  proto.createPattern = function (picture, repetition) {
    var how = repetition === null || repetition === '' ? 'repeat' : String(repetition);
    if (!/^(?:no-repeat|repeat|repeat-x|repeat-y)$/.test(how)) throw x.failure("Failed to execute 'createPattern' on 'CanvasRenderingContext2D': The provided type ('" + how + "') is not one of 'repeat', 'no-repeat', 'repeat-x', or 'repeat-y'.", 'SyntaxError');
    var tag = picture && picture.tagName ? String(picture.tagName).toUpperCase() : '';
    if (tag === 'IMG' && picture.complete === false) return null;
    if (tag === 'CANVAS' || tag === 'VIDEO') {
      var width = tag === 'VIDEO' ? picture.videoWidth : picture.width;
      var height = tag === 'VIDEO' ? picture.videoHeight : picture.height;
      if (!width || !height) {
        if (tag === 'VIDEO') return null;
        throw x.failure("Failed to execute 'createPattern' on 'CanvasRenderingContext2D': The image argument is a canvas element with a width or height of 0.", 'InvalidStateError');
      }
      var copy = g.document.createElement('canvas');
      copy.width = width;
      copy.height = height;
      copy.getContext('2d').drawImage(picture, 0, 0);
      picture = copy;
    }
    var ref = g.__softnPictureRef(picture);
    if (!ref) throw new TypeError("Failed to execute 'createPattern' on 'CanvasRenderingContext2D': The provided value is not a picture.");
    g.__softnMirrorPictureRef(ref, picture);
    return new CanvasPattern(ref, how, picture);
  };

  // The lines a path comes to, each a list of points on the canvas.
  var inverse = function (m) {
    var det = m[0] * m[3] - m[1] * m[2];
    return det ? [m[3] / det, -m[1] / det, -m[2] / det, m[0] / det, (m[2] * m[5] - m[3] * m[4]) / det, (m[1] * m[4] - m[0] * m[5]) / det] : null;
  };
  var placed = function (m, p) { return [m[0] * p[0] + m[2] * p[1] + m[4], m[1] * p[0] + m[3] * p[1] + m[5]]; };
  var linesOf = function (steps, m) {
    var lines = [];
    var line = null;
    var saved = [];
    var begin = function (p) { line = [placed(m, p)]; line.done = false; lines.push(line); };
    var to = function (p) {
      if (line && line.done) { line = [line[0]]; line.done = false; lines.push(line); }
      if (!line) begin(p); else line.push(placed(m, p));
    };
    var shut = function () { if (line) { line.push(line[0]); line.done = true; } };
    // Where the last step ended, as the steps are written now.
    var here = function () { var back = line && inverse(m); return back ? placed(back, line.done ? line[0] : line[line.length - 1]) : null; };
    var round = function (cx, cy, rx, ry, tilt, from, end, back) {
      var span = back ? from - end : end - from;
      span = Math.abs(end - from) >= 2 * Math.PI && span > 0 ? 2 * Math.PI : ((span % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
      var c = Math.cos(tilt), s = Math.sin(tilt);
      for (var i = 0; i <= 48; i++) {
        var at = from + (back ? -1 : 1) * span * i / 48;
        var ex = rx * Math.cos(at), ey = ry * Math.sin(at);
        to([cx + c * ex - s * ey, cy + s * ex + c * ey]);
      }
    };
    var corners = function (left, top, width, height, radii) {
      var list = (typeof radii === 'object' && radii && typeof radii.length === 'number' ? Array.from(radii) : [radii || 0]).map(function (r) { return typeof r === 'object' && r ? [+r.x || 0, +r.y || 0] : [+r || 0, +r || 0]; });
      var all = [list[0], list[1] || list[0], list[2] || list[0], list[3] || list[1] || list[0]];
      var w = Math.abs(width), h = Math.abs(height), Q = Math.PI / 2;
      var fit = Math.min(1, w / (all[0][0] + all[1][0]), w / (all[2][0] + all[3][0]), h / (all[0][1] + all[3][1]), h / (all[1][1] + all[2][1]));
      if (fit < 1) all = all.map(function (r) { return [r[0] * fit, r[1] * fit]; });
      // Written from its first corner, whichever way it goes from there.
      var before = m;
      m = times(m, [width < 0 ? -1 : 1, 0, 0, height < 0 ? -1 : 1, left, top]);
      begin([all[0][0], 0]);
      round(w - all[1][0], all[1][1], all[1][0], all[1][1], 0, -Q, 0);
      round(w - all[2][0], h - all[2][1], all[2][0], all[2][1], 0, 0, Q);
      round(all[3][0], h - all[3][1], all[3][0], all[3][1], 0, Q, 2 * Q);
      round(all[0][0], all[0][1], all[0][0], all[0][1], 0, 2 * Q, 3 * Q);
      shut();
      m = before;
    };
    var bend = function (a) {
      var p = here(), one = [a[0], a[1]];
      if (!p) { to(one); return; }
      var ax = p[0] - a[0], ay = p[1] - a[1], bx = a[2] - a[0], by = a[3] - a[1], r = a[4];
      var al = Math.hypot(ax, ay), bl = Math.hypot(bx, by), cross = ax * by - ay * bx;
      if (!al || !bl || !r || Math.abs(cross) < 1e-9) { to(one); return; }
      var half = Math.acos(Math.max(-1, Math.min(1, (ax * bx + ay * by) / al / bl))) / 2;
      var far = r / Math.tan(half), mid = r / Math.sin(half);
      var ux = ax / al + bx / bl, uy = ay / al + by / bl, ul = Math.hypot(ux, uy);
      var cx = a[0] + ux / ul * mid, cy = a[1] + uy / ul * mid;
      var t1 = [a[0] + ax / al * far, a[1] + ay / al * far], t2 = [a[0] + bx / bl * far, a[1] + by / bl * far];
      round(cx, cy, r, r, 0, Math.atan2(t1[1] - cy, t1[0] - cx), Math.atan2(t2[1] - cy, t2[0] - cx), cross > 0);
    };
    steps.forEach(function (step) {
      var name = step[0], a = step.slice(1).map(function (v) { return typeof v === 'object' ? v : Number(v); });
      if (name === 'save') saved.push(m);
      else if (name === 'restore') m = saved.pop();
      else if (name === 'setTransform') m = a;
      else if (name === 'transform') m = times(m, a);
      else if (name === 'moveTo') begin(a);
      else if (name === 'lineTo') to(a);
      else if (name === 'closePath') shut();
      else if (name === 'rect') { begin(a); to([a[0] + a[2], a[1]]); to([a[0] + a[2], a[1] + a[3]]); to([a[0], a[1] + a[3]]); shut(); }
      else if (name === 'roundRect') corners(a[0], a[1], a[2], a[3], step[5]);
      else if (name === 'arc') round(a[0], a[1], a[2], a[2], 0, a[3], a[4], step[6]);
      else if (name === 'ellipse') round(a[0], a[1], a[2], a[3], a[4], a[5], a[6], step[8]);
      else if (name === 'arcTo') bend(a);
      else {
        var from = here();
        if (!from) { from = [a[0], a[1]]; begin(from); }
        var c = name === 'bezierCurveTo' ? a : [from[0] + 2 * (a[0] - from[0]) / 3, from[1] + 2 * (a[1] - from[1]) / 3, a[2] + 2 * (a[0] - a[2]) / 3, a[3] + 2 * (a[1] - a[3]) / 3, a[2], a[3]];
        for (var i = 1; i <= 24; i++) {
          var t = i / 24, u = 1 - t;
          to([0, 1].map(function (k) { return u * u * u * from[k] + 3 * u * u * t * c[k] + 3 * u * t * t * c[2 + k] + t * t * t * c[4 + k]; }));
        }
      }
    });
    return lines;
  };
  // A path's steps as they are sent, kept for as long as there are no more of them.
  var sent = new WeakMap();
  var written = function (steps) {
    var kept = sent.get(steps);
    if (!kept || kept.count !== steps.length) sent.set(steps, kept = { count: steps.length, text: JSON.stringify(steps) });
    return kept.text;
  };
  // What is asked of the Worker's canvas, and of the lines where it does not say.
  var ask = function (ctx, args, name, among) {
    var given = args[0] instanceof Path2D ? 1 : 0;
    if (args.length < given + 2) throw new TypeError("Failed to execute '" + name + "' on 'CanvasRenderingContext2D': 2 arguments required, but only " + args.length + ' present.');
    var state = stateOf(ctx);
    var steps = given ? args[0]._steps : state.path;
    var p = [Number(args[given]), Number(args[given + 1])];
    if (p[0] - p[0] !== 0 || p[1] - p[1] !== 0 || !steps.length) return false;
    var rule = args[given + 2] === 'evenodd' ? 'evenodd' : 'nonzero';
    var pen = name === 'isPointInStroke' ? [ctx._lineWidth, ctx._lineCap, ctx._lineJoin, ctx._miterLimit, ctx._lineDash, ctx._lineDashOffset] : null;
    var said = g.__softnAsk2d('in', JSON.stringify([given ? state.m : PLAIN, state.m, p[0], p[1], rule, pen]), written(steps));
    return typeof said === 'boolean' ? said : among(ctx, linesOf(steps, given ? state.m : PLAIN), p, rule, state.m);
  };
  var nearest = function (p, a, b, blunt) {
    var dx = b[0] - a[0], dy = b[1] - a[1];
    var t = dx || dy ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy) : 0;
    if (blunt && (t < 0 && blunt[0] || t > 1 && blunt[1])) return Infinity;
    t = Math.max(0, Math.min(1, t));
    return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
  };
  proto.isPointInPath = function () {
    return ask(this, arguments, 'isPointInPath', function (ctx, lines, p, rule, m) {
      var winding = 0, crossings = 0, onEdge = false;
      if (!inverse(m)) return false;
      lines.forEach(function (line) {
        for (var i = 0; i < line.length; i++) {
          var a = line[i], b = line[(i + 1) % line.length];
          if (nearest(p, a, b) < 1e-6) onEdge = true;
          if ((a[1] <= p[1]) === (b[1] <= p[1])) continue;
          if (a[0] + (p[1] - a[1]) / (b[1] - a[1]) * (b[0] - a[0]) > p[0]) { crossings++; winding += b[1] > a[1] ? 1 : -1; }
        }
      });
      return onEdge || (rule === 'evenodd' ? crossings % 2 === 1 : winding !== 0);
    });
  };
  proto.isPointInStroke = function () {
    return ask(this, arguments, 'isPointInStroke', function (ctx, lines, p, rule, m) {
      // Where the line has its width: before the drawing is moved.
      var back = inverse(m);
      if (!back) return false;
      p = placed(back, p);
      return lines.some(function (line) {
        var own = line.map(function (point) { return placed(back, point); });
        for (var i = 0; i + 1 < own.length; i++) {
          var blunt = ctx._lineCap === 'butt' && !line.done && [i === 0, i + 2 === own.length];
          if (nearest(p, own[i], own[i + 1], blunt) <= ctx._lineWidth / 2) return true;
        }
        return false;
      });
    });
  };
})();
`;

export const CANVAS_PATHS_SOURCE = MATRIX + PATH;
