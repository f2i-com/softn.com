/**
 * Popovers (`popover`, `popovertarget`, `showPopover()`), for an app that names one.
 *
 * The page never gets the attribute: the browser draws an open popover over the whole page,
 * over whatever asks the person for consent (host-policy.ts). The app's side has them here, by the
 * HTML standard's rules: one is hidden until it is opened, by its button or by code; an `auto`
 * one closes at a press beside it, at Escape and when another opens; `beforetoggle` and
 * `toggle` tell of it. It is drawn inside the app's box, above the rest of the app (ui-css.ts).
 */
export const POPOVER_SOURCE = String.raw`
(function () {
  var g = globalThis;
  var x = g.__softnExtra;
  var doc = g.document;
  if (!doc || g.__softnWorkerSpec) return;
  var OPEN = 'data-softn-popover-open';
  var El = g.HTMLElement.prototype;
  if (typeof El.showPopover === 'function') return;
  // The open ones, in the order they opened: { el, kind, by (the button that opened it), focus }.
  var open = [];

  if (typeof g.ToggleEvent === 'undefined') {
    g.ToggleEvent = class ToggleEvent extends g.Event {
      constructor(type, init) {
        super(type, init);
        this.oldState = init && init.oldState !== undefined ? String(init.oldState) : '';
        this.newState = init && init.newState !== undefined ? String(init.newState) : '';
        this.source = (init && init.source) || null;
      }
    };
  }
  function kindOf(el) {
    var given = el.getAttribute('popover');
    if (given === null) return null;
    given = given.trim().toLowerCase();
    return given === '' || given === 'auto' ? 'auto' : given === 'hint' ? 'hint' : 'manual';
  }
  function at(el) { for (var i = 0; i < open.length; i++) if (open[i].el === el) return i; return -1; }
  // The open popover a node is in, or whose button it is in; -1 for none.
  function around(node) {
    for (var i = open.length - 1; i >= 0; i--) {
      if (open[i].kind === 'manual') continue;
      if (open[i].el.contains(node) || (open[i].by && open[i].by.contains(node))) return i;
    }
    return -1;
  }
  // One 'toggle' for what happened since the last was told, as a task of its own.
  var telling = new Map();
  function tell(el, was, now, source) {
    var due = telling.get(el);
    if (due) { due.now = now; return; }
    telling.set(el, { was: was, now: now });
    g.setTimeout(function () {
      var last = telling.get(el);
      telling.delete(el);
      el.dispatchEvent(new g.ToggleEvent('toggle', { oldState: last.was, newState: last.now, source: source }));
    }, 0);
  }
  function close(i, refocus) {
    var one = open[i];
    // What was opened from inside it closes first.
    if (one.kind !== 'manual') for (var j = open.length - 1; j > i; j--) if (open[j] && open[j].kind !== 'manual') close(j, false);
    i = at(one.el);
    if (i < 0) return;
    one.el.dispatchEvent(new g.ToggleEvent('beforetoggle', { oldState: 'open', newState: 'closed' }));
    i = at(one.el);
    if (i < 0) return;
    open.splice(i, 1);
    var had = one.el.contains(doc.activeElement);
    one.el.removeAttribute(OPEN);
    if (refocus && had && one.focus && one.focus.isConnected) one.focus.focus();
    tell(one.el, 'open', 'closed', null);
  }
  /** Those above place i, of the kinds that close by themselves. */
  function closeAbove(i, refocus) { for (var j = open.length - 1; j > i; j--) if (open[j] && open[j].kind !== 'manual') close(j, refocus); }
  function show(el, by) {
    var kind = kindOf(el);
    if (kind === null) throw x.failure("Failed to execute 'showPopover' on 'HTMLElement': Not supported on elements that do not have a valid value for the 'popover' attribute.", 'NotSupportedError');
    if (at(el) >= 0) return;
    if (!el.isConnected) throw x.failure("Failed to execute 'showPopover' on 'HTMLElement': Invalid on disconnected popover elements.", 'InvalidStateError');
    if (!el.dispatchEvent(new g.ToggleEvent('beforetoggle', { cancelable: true, oldState: 'closed', newState: 'open', source: by }))) return;
    if (at(el) >= 0 || !el.isConnected || kindOf(el) !== kind) return;
    if (kind !== 'manual') closeAbove(Math.max(around(el.parentNode), by ? around(by) : -1), false);
    var focus = doc.activeElement;
    open.push({ el: el, kind: kind, by: by || null, focus: focus });
    el.setAttribute(OPEN, '');
    var first = el.hasAttribute('autofocus') ? el : el.querySelector('[autofocus]');
    if (first) first.focus();
    tell(el, 'closed', 'open', by || null);
  }
  function hide(el) {
    if (kindOf(el) === null && at(el) < 0) throw x.failure("Failed to execute 'hidePopover' on 'HTMLElement': Not supported on elements that do not have a valid value for the 'popover' attribute.", 'NotSupportedError');
    var i = at(el);
    if (i >= 0) close(i, true);
  }
  El.showPopover = function showPopover(options) { show(this, options && options.source ? options.source : null); };
  El.hidePopover = function hidePopover() { hide(this); };
  El.togglePopover = function togglePopover(options) {
    var force = options !== null && typeof options === 'object' ? options.force : options;
    var is = at(this) >= 0;
    if (is && force !== true) hide(this);
    else if (!is && force !== false) show(this, options && typeof options === 'object' && options.source ? options.source : null);
    else if (kindOf(this) === null) hide(this);
    return at(this) >= 0;
  };
  Object.defineProperty(El, 'popover', {
    configurable: true, enumerable: true,
    get: function () { return kindOf(this); },
    set: function (value) {
      if (value === null || value === undefined) { if (at(this) >= 0) close(at(this), true); this.removeAttribute('popover'); }
      else this.setAttribute('popover', String(value));
    },
  });

  // ---- The button that opens one ------------------------------------------------
  var given = new WeakMap();
  function targetOf(button) {
    var set = given.get(button);
    if (set !== undefined) return set;
    var id = button.getAttribute('popovertarget');
    var el = id ? button.getRootNode().querySelector('[id="' + id.replace(/["\\]/g, '\\$&') + '"]') : null;
    return el && kindOf(el) !== null ? el : null;
  }
  x.give('button input', 'popoverTargetElement', function () { return targetOf(this); }, function (el) {
    given.set(this, el === null || el === undefined ? null : el);
    if (el) this.setAttribute('popovertarget', ''); else this.removeAttribute('popovertarget');
  });
  x.give('button input', 'popoverTargetAction', function () {
    var action = (this.getAttribute('popovertargetaction') || '').toLowerCase();
    return action === 'show' || action === 'hide' ? action : 'toggle';
  }, function (action) { this.setAttribute('popovertargetaction', String(action)); });
  function pressed(event) {
    if (!event || event.defaultPrevented || !event.target || typeof event.target.closest !== 'function') return;
    var button = event.target.closest('button, input');
    if (!button || button.disabled || !button.hasAttribute('popovertarget')) return;
    if (button.localName === 'input' && !/^(?:button|submit|reset|image)$/.test(button.type)) return;
    // A button that sends its form sends it, and opens nothing.
    if (button.form && /^(?:submit|image|reset)$/.test(button.type)) return;
    var el = targetOf(button);
    if (!el) return;
    var action = button.popoverTargetAction;
    var is = at(el) >= 0;
    if (is && action !== 'show') hide(el);
    else if (!is && action !== 'hide') show(el, button);
  }

  // What a browser does of itself comes after every listener of the app's, whoever stopped the event.
  var seen = null;
  ['click', 'keydown'].forEach(function (type) { g.addEventListener(type, function (event) { seen = event; }, true); });
  var from = null;
  function after(type) {
    var event = seen;
    if (!event || event.type !== type) return;
    seen = null;
    if (type === 'click') pressed(event);
    else if (event.key === 'Escape' && !event.defaultPrevented) {
      for (var i = open.length - 1; i >= 0; i--) if (open[i].kind !== 'manual') { close(i, true); break; }
    }
  }
  var plainEvent = g.__softnDocEvent;
  if (typeof plainEvent === 'function') {
    g.__softnDocEvent = function (id, type) {
      var node = type === 'pointerdown' || type === 'pointerup' ? __softnShell.byId(id) : null;
      var answer;
      try { answer = plainEvent.apply(this, arguments); } finally {
        if (type === 'click' || type === 'keydown') after(type);
        else if (type === 'pointerdown') from = open.length > 0 ? { place: node ? around(node) : -1 } : null;
        else if (type === 'pointerup' && from) {
          // Pressed and let go beside it, not dragged out of it.
          var place = node ? around(node) : -1;
          if (place === from.place) closeAbove(place, false);
          from = null;
        }
      }
      return answer;
    };
  }
  var push = g.__softnPushExtraOp;
  if (typeof push === 'function') ['click', 'keydown', 'pointerdown', 'pointerup'].forEach(function (type) { push(['l', type]); });
  var plainClick = El.click;
  if (typeof plainClick === 'function') El.click = function click() { seen = null; plainClick.call(this); after('click'); };
})();
`;
