/**
 * The mouse held by an element (pointer lock) and gamepads, as an app's script finds them in a
 * browser: two groups of guest-web-extras.ts, each compiled for an app whose files name it.
 *
 * The page decides (page-input.ts, page-gamepads.ts). The script asks with an 'input'
 * operation, is told with the turn's events, and reads the last it was told: what a game reads
 * in its frame is here already, and nothing waits for the page.
 */

/** What both groups share: an event the page sends for the document's own use, kept from the app's script. */
const HEARD = `
  var hears = function (type, fn) {
    var plain = g.__softnDocEvent;
    g.__softnDocEvent = function (id, kind, props, path, told) {
      if (kind !== type) return plain(id, kind, props, path, told);
      fn(props);
      return 0;
    };
  };
`;

export const POINTER_LOCK_SOURCE = String.raw`
(function () {
  var g = globalThis;
  var x = g.__softnExtra;
  var push = g.__softnPushExtraOp;
  var doc = g.document;
  var Doc = doc.constructor.prototype;
  ${HEARD}
  /** The element that holds the mouse, as the page last said, and what was asked for and not answered yet. */
  var held = null;
  var asked = Object.create(null);
  var count = 0;
  var tell = function (type) {
    var event = new g.Event(type, { bubbles: true });
    event.isTrusted = true;
    doc.dispatchEvent(event);
  };
  __softnShell.Element.prototype.requestPointerLock = function requestPointerLock(options) {
    var el = this;
    return new Promise(function (resolve, reject) {
      var token = ++count;
      asked[token] = { el: el, resolve: resolve, reject: reject };
      // The page's <html> and <body> are one box on the page.
      var id = !el.isConnected ? null : el === doc.documentElement ? 1 : el.__softnNode;
      push(['input', 'lock', token, id, options && options.unadjustedMovement ? 1 : 0]);
    });
  };
  Doc.exitPointerLock = function exitPointerLock() { push(['input', 'unlock']); };

  // As each tree sees it: from outside a shadow tree, the element it is attached to. An
  // element taken off the page holds nothing from then on; the page says so a moment later.
  var seenFrom = function (root) {
    for (var at = held && held.isConnected ? held : null; at; at = at.getRootNode().host) if (at.getRootNode() === root) return at;
    return null;
  };
  [Doc, __softnShell.ShadowRoot.prototype].forEach(function (proto) {
    Object.defineProperty(proto, 'pointerLockElement', { configurable: true, enumerable: true, get: function () { return seenFrom(this); } });
  });
  ['pointerlockchange', 'pointerlockerror'].forEach(function (type) {
    var handler = null;
    var listens = false;
    Object.defineProperty(Doc, 'on' + type, {
      configurable: true, enumerable: true,
      get: function () { return handler; },
      set: function (fn) {
        handler = typeof fn === 'function' ? fn : null;
        if (listens) return;
        listens = true;
        doc.addEventListener(type, function (event) { if (handler) return handler.call(doc, event); });
      },
    });
  });
  // How far the mouse moved comes with each move; an event the script makes itself moved nowhere.
  ['movementX', 'movementY'].forEach(function (name) {
    if (!(name in g.MouseEvent.prototype)) g.MouseEvent.prototype[name] = 0;
  });

  hears('softn:pointer-lock', function (props) {
    var mine = [].concat(props.t).map(function (token) {
      var one = asked[token];
      delete asked[token];
      return one;
    }).filter(Boolean);
    if (props.error) {
      tell('pointerlockerror');
      mine.forEach(function (one) { one.reject(x.failure(props.message, props.error)); });
      return;
    }
    held = !props.id ? null : mine.length ? mine[mine.length - 1].el : props.id === 1 ? doc.body : __softnShell.byId(props.id);
    tell('pointerlockchange');
    mine.forEach(function (one) { one.resolve(); });
  });
})();
`;

export const GAMEPADS_SOURCE = String.raw`
(function () {
  var g = globalThis;
  var x = g.__softnExtra;
  var push = g.__softnPushExtraOp;
  ${HEARD}
  // Interfaces a script may name and not call, as a browser has them.
  var named = function (name) {
    var Class = function () { throw new TypeError('Illegal constructor'); };
    Object.defineProperty(Class, 'name', { value: name, configurable: true });
    Object.defineProperty(Class.prototype, Symbol.toStringTag, { value: name, configurable: true });
    x.define(name, Class);
    return Class;
  };
  var Gamepad = named('Gamepad');
  var GamepadButton = named('GamepadButton');
  var Actuator = named('GamepadHapticActuator');
  var GamepadEvent = class GamepadEvent extends g.Event {
    constructor(type, init) {
      super(type, init);
      this.gamepad = (init && init.gamepad) || null;
    }
  };
  x.define('GamepadEvent', GamepadEvent);

  /** The four places, each with the pad in it as it last changed: a new object at each change, as a browser gives. */
  var places = [null, null, null, null];
  var asked = false;
  g.navigator.getGamepads = function getGamepads() {
    if (!asked) push(['input', 'pads']);
    asked = true;
    return places.slice();
  };

  var effects = Object.create(null);
  var count = 0;
  var ask = function (what, place, rest) {
    return new Promise(function (resolve) {
      effects[++count] = resolve;
      push(['input', what, count, place].concat(rest));
    });
  };
  var actuator = function (place) {
    var made = Object.create(Actuator.prototype);
    var number = function (value) { return Number(value) || 0; };
    made.type = 'dual-rumble';
    made.effects = Object.freeze(['dual-rumble']);
    made.playEffect = function playEffect(type, params) {
      if (type !== 'dual-rumble') {
        return Promise.reject(type === 'trigger-rumble' ? x.failure('This gamepad does not play that effect.', 'NotSupportedError') : new TypeError("The provided value '" + type + "' is not a valid enum value of type GamepadHapticEffectType."));
      }
      var how = params || {};
      return ask('rumble', place, [number(how.startDelay), number(how.duration), number(how.strongMagnitude), number(how.weakMagnitude)]);
    };
    made.reset = function reset() { return ask('still', place, []); };
    return made;
  };

  var told = function (place, pad, connected, before) {
    var made = Object.create(Gamepad.prototype);
    made.id = 'Gamepad';
    made.index = place;
    made.connected = connected;
    made.mapping = pad[0] ? 'standard' : '';
    made.timestamp = g.performance.now();
    made.buttons = Object.freeze(pad[4].map(function (value, at) {
      var button = Object.create(GamepadButton.prototype);
      button.pressed = !!((pad[2] >>> at) & 1);
      button.touched = !!((pad[3] >>> at) & 1);
      button.value = value;
      return Object.freeze(button);
    }));
    made.axes = Object.freeze(pad[5].slice());
    made.vibrationActuator = before ? before.vibrationActuator : pad[1] ? actuator(place) : null;
    return made;
  };
  var tell = function (type, pad) {
    var event = new GamepadEvent(type, { gamepad: pad });
    event.isTrusted = true;
    g.dispatchEvent(event);
  };
  ['gamepadconnected', 'gamepaddisconnected'].forEach(function (type) {
    var handler = null;
    var listens = false;
    Object.defineProperty(g, 'on' + type, {
      configurable: true, enumerable: true,
      get: function () { return handler; },
      set: function (fn) {
        handler = typeof fn === 'function' ? fn : null;
        if (listens) return;
        listens = true;
        g.addEventListener(type, function (event) { if (handler) return handler.call(g, event); });
      },
    });
  });

  // Each place that changed: its pad, or null once it is gone.
  hears('softn:gamepads', function (props) {
    var news = props.p.map(function (one) {
      var before = places[one[0]];
      var now = one[1] && told(one[0], one[1], true, before);
      places[one[0]] = now;
      if (!before === !now) return null;
      if (before) before.connected = false;
      return now ? ['gamepadconnected', now] : ['gamepaddisconnected', before];
    });
    news.forEach(function (one) { if (one) tell(one[0], one[1]); });
  });
  hears('softn:gamepad-effect', function (props) {
    var done = effects[props.t];
    delete effects[props.t];
    if (done) done(props.r);
  });
})();
`;
