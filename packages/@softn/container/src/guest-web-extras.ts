/**
 * The parts of a browser few apps call, each compiled only for an app whose files name
 * something of it (web-extras-names.ts). Each runs after the document, the browser's globals
 * and guest-web-apis.ts, and adds to them; what it adds is made of what they already have, so
 * none of it reaches anything the app could not reach without it.
 */
import { CANVAS_PATHS_SOURCE } from './guest-canvas-paths';
import { CLIPBOARD_SOURCE } from './guest-clipboard';
import { GAMEPADS_SOURCE, POINTER_LOCK_SOURCE } from './guest-game-input';
import { INTL_SOURCE } from './guest-intl';
import { MEDIA_SOURCE, PLAYER_SOURCE } from './guest-media';
import { POPOVER_SOURCE } from './guest-popover';
import { SAMPLES_SOURCE, SOUND_SOURCE } from './guest-sound';
import type { WebExtra } from './web-extras-names';

/** Beside the program that asks it, for an app that reads its elements' computed style. */
export { StyleReader } from './style-reader';

/** What the groups share: written once, ahead of the first of them. */
const EXTRAS_SHARED = String.raw`
(function () {
  var g = globalThis;
  var El = g.HTMLElement && g.HTMLElement.prototype;
  var kept = Object.create(null);
  g.__softnExtra = {
    failure: function (message, name) { return new g.DOMException(message, name); },
    define: function (name, value) { if (typeof g[name] === 'undefined') g[name] = value; },
    // A list as the document has it at each reading.
    live: function (read) { return __softnShell.live(read); },
    // A property only some elements have. The document's elements share their class, so the
    // others keep one of their own when it is set on them, and have none until then.
    give: function (tags, name, get, set) {
      var by = kept[name];
      if (!by) {
        by = kept[name] = Object.create(null);
        var before = Object.getOwnPropertyDescriptor(El, name);
        Object.defineProperty(El, name, {
          configurable: true,
          get: function () { var own = by[this.localName]; return own ? own.get.call(this) : before && before.get ? before.get.call(this) : before ? before.value : undefined; },
          set: function (value) {
            var own = by[this.localName];
            if (own) { if (own.set) own.set.call(this, value); }
            else if (before && before.set) before.set.call(this, value);
            else Object.defineProperty(this, name, { value: value, writable: true, enumerable: true, configurable: true });
          },
        });
      }
      tags.split(' ').forEach(function (tag) { by[tag] = { get: get, set: set }; });
    },
    method: function (tags, name, fn) { g.__softnExtra.give(tags, name, function () { return fn; }); },
  };
})();
`;

const TABLE = String.raw`
(function () {
  var x = globalThis.__softnExtra;
  var doc = globalThis.document;
  var SECTIONS = 'thead tbody tfoot';
  var kids = function (el, names) {
    return Array.prototype.filter.call(el.children, function (kid) { return (' ' + names + ' ').indexOf(' ' + kid.localName + ' ') >= 0; });
  };
  var rowsOf = function (table) {
    var of = function (tag) { return kids(table, tag).reduce(function (all, part) { return all.concat(kids(part, 'tr')); }, []); };
    var middle = kids(table, 'tbody tr').reduce(function (all, part) { return all.concat(part.localName === 'tr' ? [part] : kids(part, 'tr')); }, []);
    return of('thead').concat(middle, of('tfoot'));
  };
  var lists = new WeakMap();
  // One list for as long as the element has it, as the document has it now.
  var listed = function (name, read) {
    return function () {
      var el = this;
      var mine = lists.get(el);
      if (!mine) lists.set(el, mine = {});
      return mine[name] || (mine[name] = x.live(function () { return read(el); }));
    };
  };
  var placeOf = function (index, length, last) {
    var at = index === undefined ? -1 : Number(index) || 0;
    if (at < -1 || at > (last ? length - 1 : length)) throw x.failure('The index provided (' + at + ') is outside the range [-1, ' + length + '].', 'IndexSizeError');
    return at;
  };
  x.give('table', 'rows', listed('rows', rowsOf));
  x.give(SECTIONS, 'rows', listed('rows', function (el) { return kids(el, 'tr'); }));
  x.give('textarea', 'rows', function () { return Number(this.getAttribute('rows')) || 2; }, function (value) { this.setAttribute('rows', value); });
  x.give('tr', 'cells', listed('cells', function (el) { return kids(el, 'td th'); }));
  x.give('table', 'tBodies', listed('tBodies', function (el) { return kids(el, 'tbody'); }));

  var insertInto = function (parent, tag, list, index) {
    var at = placeOf(index, list.length);
    var made = doc.createElement(tag);
    parent.insertBefore(made, at < 0 || at === list.length ? null : list[at]);
    return made;
  };
  var removeFrom = function (list, index) {
    var at = placeOf(index, list.length, true);
    var gone = list[at < 0 ? list.length - 1 : at];
    if (gone) gone.parentNode.removeChild(gone);
  };
  x.method('table', 'insertRow', function (index) {
    var rows = rowsOf(this);
    var at = placeOf(index, rows.length);
    var row = doc.createElement('tr');
    if (rows.length === 0) {
      var bodies = kids(this, 'tbody');
      var body = bodies[bodies.length - 1] || this.appendChild(doc.createElement('tbody'));
      body.appendChild(row);
    } else if (at < 0 || at === rows.length) rows[rows.length - 1].parentNode.appendChild(row);
    else rows[at].parentNode.insertBefore(row, rows[at]);
    return row;
  });
  x.method('table', 'deleteRow', function (index) { removeFrom(rowsOf(this), index); });
  x.method(SECTIONS, 'insertRow', function (index) { return insertInto(this, 'tr', kids(this, 'tr'), index); });
  x.method(SECTIONS, 'deleteRow', function (index) { removeFrom(kids(this, 'tr'), index); });
  x.method('tr', 'insertCell', function (index) { return insertInto(this, 'td', kids(this, 'td th'), index); });
  x.method('tr', 'deleteCell', function (index) { removeFrom(kids(this, 'td th'), index); });
  x.give('tr', 'rowIndex', function () { var table = this.closest('table'); return table ? rowsOf(table).indexOf(this) : -1; });
  x.give('tr', 'sectionRowIndex', function () { return this.parentNode ? kids(this.parentNode, 'tr').indexOf(this) : -1; });
  x.give('td th', 'cellIndex', function () { return this.parentNode ? kids(this.parentNode, 'td th').indexOf(this) : -1; });

  // The parts a table has one of: each found, put in its place, made or taken away.
  var part = function (tag, property, name) {
    var find = function (table) { return kids(table, tag)[0] || null; };
    var put = function (table, el) {
      var had = find(table);
      if (had) table.removeChild(had);
      if (!el) return;
      var before = tag === 'caption' ? table.firstChild : tag === 'thead' ? Array.prototype.filter.call(table.children, function (kid) { return kid.localName !== 'caption' && kid.localName !== 'colgroup'; })[0] : null;
      table.insertBefore(el, before || null);
    };
    x.give('table', property, function () { return find(this); }, function (el) { put(this, el); });
    x.method('table', 'create' + name, function () { var el = find(this); if (!el) { el = doc.createElement(tag); put(this, el); } return el; });
    x.method('table', 'delete' + name, function () { put(this, null); });
  };
  part('caption', 'caption', 'Caption');
  part('thead', 'tHead', 'THead');
  part('tfoot', 'tFoot', 'TFoot');
  x.method('table', 'createTBody', function () {
    var bodies = kids(this, 'tbody');
    var body = doc.createElement('tbody');
    this.insertBefore(body, bodies.length ? bodies[bodies.length - 1].nextSibling : null);
    return body;
  });
})();
`;

const FIELDS = String.raw`
(function () {
  var g = globalThis;
  var x = g.__softnExtra;
  var doc = g.document;
  var Input = g.HTMLInputElement.prototype;
  var Area = g.HTMLTextAreaElement.prototype;

  x.give('textarea', 'textLength', function () { return this.value.length; });

  // new Option(text, value, defaultSelected, selected)
  var Option = function Option(text, value, defaultSelected, selected) {
    var el = doc.createElement('option');
    if (text !== undefined) el.textContent = text;
    if (value !== undefined) el.setAttribute('value', value);
    // What it goes back to, and what it is now, are two things.
    if (defaultSelected) el.setAttribute('selected', '');
    if (selected || defaultSelected) el.selected = !!selected;
    return el;
  };
  Option.prototype = g.HTMLOptionElement.prototype;
  x.define('Option', Option);

  // The field a label is of.
  x.give('label', 'control', function () {
    var id = this.getAttribute('for');
    if (id !== null) return this.getRootNode().querySelector('[id="' + id.replace(/["\\]/g, '\\$&') + '"]');
    return this.querySelector('input:not([type="hidden"]), select, textarea, button, meter, output, progress');
  });

  // stepUp and stepDown: the next value the field's step allows, held between its min and max.
  var readAs = __softnShell.inputNumber;
  var writeAs = function (type, n, places) {
    return type === 'number' || type === 'range' ? String(Number(n.toFixed(Math.min(places, 20)))) : __softnShell.inputText(type, n);
  };
  var places = function (text) { var m = /\.(\d+)/.exec(String(text)); return m ? m[1].length : 0; };
  var stepBy = function (field, count, name) {
    var type = field.type;
    var given = field.getAttribute('step');
    var steps = __softnShell.stepsOf(field);
    if (!steps.size) throw x.failure("Failed to execute '" + name + "' on 'HTMLInputElement': This form element " + (given === 'any' ? 'does not have an allowed value step.' : 'does not support step.'), 'InvalidStateError');
    var step = steps.size;
    var base = steps.from;
    var low = readAs(type, field.getAttribute('min'));
    var high = readAs(type, field.getAttribute('max'));
    // A range is held to 100, and a time to its day.
    if ((type === 'range' || type === 'time') && low !== low) low = 0;
    if ((type === 'range' || type === 'time') && high !== high) high = type === 'time' ? 86399999 : 100;
    var from = readAs(type, field.value);
    if (from !== from) from = 0;
    var off = (from - base) / step;
    // From between two steps, the nearest one that way is the first.
    var to = Math.abs(off - Math.round(off)) < 1e-9 ? Math.round(off) + count : count > 0 ? Math.floor(off) + count : Math.ceil(off) + count;
    var value = base + to * step;
    if (low === low && value < low) value = base + Math.ceil((low - base) / step) * step;
    if (high === high && value > high) value = base + Math.floor((high - base) / step) * step;
    if ((count > 0 && value < from) || (count < 0 && value > from)) return;
    field.value = writeAs(type, value, Math.max(places(given), places(field.getAttribute('min')), places(field.value)));
  };
  Input.stepUp = function (n) { stepBy(this, n === undefined ? 1 : Number(n) || 0, 'stepUp'); };
  Input.stepDown = function (n) { stepBy(this, -(n === undefined ? 1 : Number(n) || 0), 'stepDown'); };

  // What is selected in a field. The page has the caret: where it is comes with the events the
  // field hears (a key, a click, the field left for a button), and what the code sets goes to
  // the page. A value set by the code puts the caret at its end, as in a browser.
  var SELECTS = { text: 1, search: 1, url: 1, tel: 1, password: 1 };
  var held = new WeakMap();
  var push = typeof g.__softnPushExtraOp === 'function' ? g.__softnPushExtraOp : null;
  var takes = function (field) { return field.localName === 'textarea' || !!SELECTS[field.type]; };
  var stateOf = function (field) {
    var value = field.value;
    var state = held.get(field);
    if (!state || state.value !== value) {
      var end = !state && value === field.defaultValue ? 0 : value.length;
      held.set(field, state = { value: value, start: end, end: end, direction: 'none' });
    }
    return state;
  };
  var select = function (field, start, end, direction, name) {
    if (!takes(field)) throw x.failure("Failed to execute '" + name + "' on 'HTMLInputElement': The input element's type ('" + field.type + "') does not support selection.", 'InvalidStateError');
    var state = stateOf(field);
    var size = state.value.length;
    state.end = Math.min(size, Math.max(0, Number(end) || 0));
    state.start = Math.min(state.end, Math.max(0, Number(start) || 0));
    state.direction = direction === 'forward' || direction === 'backward' ? direction : 'none';
    var id = field.__softnNode;
    if (push && typeof id === 'number' && id > 0 && field.isConnected) push(['p', id, 'selection', [state.start, state.end, state.direction]]);
  };
  [Input, Area].forEach(function (proto) {
    ['start', 'end', 'direction'].forEach(function (part) {
      Object.defineProperty(proto, 'selection' + part.charAt(0).toUpperCase() + part.slice(1), {
        configurable: true, enumerable: true,
        get: function () { return takes(this) ? stateOf(this)[part] : null; },
        set: function (value) {
          if (!takes(this)) throw x.failure("The input element's type ('" + this.type + "') does not support selection.", 'InvalidStateError');
          var now = stateOf(this);
          if (part === 'start') select(this, value, Math.max(Number(value) || 0, now.end), now.direction);
          else if (part === 'end') select(this, now.start, value, now.direction);
          else select(this, now.start, now.end, value);
        },
      });
    });
    proto.setSelectionRange = function (start, end, direction) { select(this, start, end, direction, 'setSelectionRange'); };
    proto.select = function () { if (takes(this)) select(this, 0, this.value.length, 'none', 'select'); };
    proto.setRangeText = function (text, start, end, mode) {
      if (!takes(this)) select(this, 0, 0, 'none', 'setRangeText');
      var state = stateOf(this);
      var first = state.start;
      var last = state.end;
      if (arguments.length === 1) { start = first; end = last; }
      if (start > end) throw x.failure('The provided start value (' + start + ') is larger than the provided end value (' + end + ').', 'IndexSizeError');
      var size = state.value.length;
      start = Math.min(size, Math.max(0, Number(start) || 0));
      end = Math.min(size, Math.max(0, Number(end) || 0));
      text = String(text);
      var over = start + text.length;
      var grown = over - end;
      this.value = state.value.slice(0, start) + text + state.value.slice(end);
      if (mode === 'select') { first = start; last = over; }
      else if (mode === 'start') first = last = start;
      else if (mode === 'end') first = last = over;
      else {
        first = first > end ? first + grown : first > start ? start : first;
        last = last > end ? last + grown : last > start ? over : last;
      }
      select(this, first, last, 'none');
    };
  });
  var plainEvent = g.__softnDocEvent;
  if (push && typeof plainEvent === 'function') {
    g.__softnDocEvent = function (id, type, props, path, told) {
      var field = props && props.caret ? __softnShell.byId(id) : null;
      if (field && (field.localName === 'input' || field.localName === 'textarea')) {
        held.set(field, { value: field.value, start: props.caret[0], end: props.caret[1], direction: props.caret[2] || 'none' });
      }
      return plainEvent(id, type, props, path, told);
    };
    // Heard whether or not the app listens for them: where the caret went.
    ['select', 'keyup', 'pointerup', 'focusout'].forEach(function (type) { push(['l', type]); });
  }
})();
`;

const DOCUMENT = String.raw`
(function () {
  var g = globalThis;
  var x = g.__softnExtra;
  var proto = g.document.constructor.prototype;
  var LISTS = { forms: 'form', images: 'img', links: 'a[href], area[href]', embeds: 'embed', plugins: 'embed', anchors: 'a[name]' };
  Object.keys(LISTS).forEach(function (name) {
    if (name in proto) return;
    var list = null;
    Object.defineProperty(proto, name, { configurable: true, enumerable: true, get: function () {
      var doc = this;
      return list || (list = x.live(function () { return doc.querySelectorAll(LISTS[name]); }));
    } });
  });

  // The way events were made before they had constructors.
  var KINDS = { customevent: 'CustomEvent', event: 'Event', events: 'Event', htmlevents: 'Event', keyboardevent: 'KeyboardEvent', mouseevent: 'MouseEvent', mouseevents: 'MouseEvent', uievent: 'UIEvent', uievents: 'UIEvent', focusevent: 'FocusEvent', messageevent: 'MessageEvent', storageevent: 'StorageEvent', hashchangeevent: 'HashChangeEvent', dragevent: 'DragEvent' };
  proto.createEvent = function (kind) {
    var Kind = g[KINDS[String(kind).toLowerCase()]];
    if (!Kind) throw x.failure("Failed to execute 'createEvent' on 'Document': The provided event type ('" + kind + "') is invalid.", 'NotSupportedError');
    return new Kind('');
  };
  var init = function (names) {
    return function (type, bubbles, cancelable) {
      this.type = String(type);
      this.bubbles = !!bubbles;
      this.cancelable = !!cancelable;
      for (var i = 0; i < names.length; i++) if (arguments.length > i + 3 && names[i]) this[names[i]] = arguments[i + 3];
    };
  };
  var Base = g.Event.prototype;
  Base.initEvent = init([]);
  Base.initUIEvent = init(['view', 'detail']);
  Base.initCustomEvent = init(['detail']);
  Base.initMouseEvent = init(['view', 'detail', 'screenX', 'screenY', 'clientX', 'clientY', 'ctrlKey', 'altKey', 'shiftKey', 'metaKey', 'button', 'relatedTarget']);
  Base.initKeyboardEvent = init(['view', 'key', 'location', 'ctrlKey', 'altKey', 'shiftKey', 'metaKey']);

  var Node = g.Node;
  var POSITIONS = { DISCONNECTED: 1, PRECEDING: 2, FOLLOWING: 4, CONTAINS: 8, CONTAINED_BY: 16, IMPLEMENTATION_SPECIFIC: 32 };
  Object.keys(POSITIONS).forEach(function (name) { Node['DOCUMENT_POSITION_' + name] = Node.prototype['DOCUMENT_POSITION_' + name] = POSITIONS[name]; });
  var upFrom = function (node) { var way = []; for (var n = node; n; n = n.parentNode) way.unshift(n); return way; };
  Node.prototype.compareDocumentPosition = function (other) {
    if (this === other) return 0;
    var mine = upFrom(this);
    var its = upFrom(other);
    if (mine[0] !== its[0]) return 35;
    var i = 0;
    while (mine[i] && mine[i] === its[i]) i++;
    if (!mine[i]) return 20;
    if (!its[i]) return 10;
    for (var n = mine[i]; n; n = n.nextSibling) if (n === its[i]) return 4;
    return 2;
  };
  Node.prototype.isEqualNode = function (other) {
    if (!other || this.nodeType !== other.nodeType || this.nodeName !== other.nodeName || this.nodeValue !== other.nodeValue) return false;
    if (this.nodeType === 1) {
      var names = this.getAttributeNames();
      if (this.namespaceURI !== other.namespaceURI || names.length !== other.getAttributeNames().length) return false;
      for (var i = 0; i < names.length; i++) if (this.getAttribute(names[i]) !== other.getAttribute(names[i])) return false;
    }
    if (this.childNodes.length !== other.childNodes.length) return false;
    for (var a = this.firstChild, b = other.firstChild; a; a = a.nextSibling, b = b.nextSibling) if (!a.isEqualNode(b)) return false;
    return true;
  };
})();
`;

const CSS = String.raw`
(function () {
  // The properties every browser of these years has. A style is the page's to draw, and the
  // page is a thread away, so what it takes is answered from what is known here.
  var KNOWN = ' accent-color align-content align-items align-self all animation animation-delay animation-direction animation-duration animation-fill-mode animation-iteration-count animation-name animation-play-state animation-timing-function appearance aspect-ratio backdrop-filter backface-visibility background background-attachment background-blend-mode background-clip background-color background-image background-origin background-position background-repeat background-size block-size border border-block border-bottom border-bottom-color border-bottom-left-radius border-bottom-right-radius border-bottom-style border-bottom-width border-collapse border-color border-image border-inline border-left border-left-color border-left-style border-left-width border-radius border-right border-right-color border-right-style border-right-width border-spacing border-style border-top border-top-color border-top-left-radius border-top-right-radius border-top-style border-top-width border-width bottom box-shadow box-sizing break-after break-before break-inside caption-side caret-color clear clip clip-path color color-scheme column-count column-fill column-gap column-rule column-span column-width columns contain container container-name container-type content content-visibility counter-increment counter-reset cursor direction display empty-cells fill filter flex flex-basis flex-direction flex-flow flex-grow flex-shrink flex-wrap float font font-family font-feature-settings font-kerning font-size font-size-adjust font-stretch font-style font-variant font-variation-settings font-weight gap grid grid-area grid-auto-columns grid-auto-flow grid-auto-rows grid-column grid-column-end grid-column-gap grid-column-start grid-gap grid-row grid-row-end grid-row-gap grid-row-start grid-template grid-template-areas grid-template-columns grid-template-rows height hyphens image-rendering inline-size inset inset-block inset-inline isolation justify-content justify-items justify-self left letter-spacing line-height list-style list-style-image list-style-position list-style-type margin margin-block margin-bottom margin-inline margin-left margin-right margin-top mask mask-image max-block-size max-height max-inline-size max-width min-block-size min-height min-inline-size min-width mix-blend-mode object-fit object-position offset-path opacity order orphans outline outline-color outline-offset outline-style outline-width overflow overflow-anchor overflow-wrap overflow-x overflow-y overscroll-behavior padding padding-block padding-bottom padding-inline padding-left padding-right padding-top perspective perspective-origin place-content place-items place-self pointer-events position quotes resize right rotate row-gap scale scroll-behavior scroll-margin scroll-padding scroll-snap-align scroll-snap-stop scroll-snap-type shape-outside stroke stroke-width tab-size table-layout text-align text-align-last text-decoration text-decoration-color text-decoration-line text-decoration-style text-decoration-thickness text-indent text-overflow text-rendering text-shadow text-transform text-underline-offset top touch-action transform transform-origin transform-style transition transition-delay transition-duration transition-property transition-timing-function translate unicode-bidi user-select vertical-align visibility white-space widows width will-change word-break word-spacing word-wrap writing-mode z-index zoom ';
  var VALUES = {
    display: ' none block inline inline-block flex inline-flex grid inline-grid flow-root contents table inline-table table-row table-cell table-column table-caption table-row-group table-header-group table-footer-group list-item subgrid ruby math ',
    position: ' static relative absolute fixed sticky -webkit-sticky ',
  };
  var EVERY = ' inherit initial unset revert revert-layer ';
  var has = function (list, word) { return list.indexOf(' ' + word + ' ') >= 0; };
  var declared = function (property, value) {
    var name = String(property).trim();
    var given = String(value).trim().toLowerCase();
    if (name.slice(0, 2) === '--') return true;
    name = name.toLowerCase();
    if (given === '' || /[;{}]|!\s*important/.test(given)) return false;
    // A prefixed name most browsers know as the plain one.
    if (!has(KNOWN, name) && !(name.slice(0, 8) === '-webkit-' && has(KNOWN, name.slice(8)))) return false;
    if (/^(?:var|env)\(/.test(given)) return true;
    return !VALUES[name] || has(EVERY, given) || (given !== 'subgrid' && has(VALUES[name], given));
  };
  // A condition as @supports has it: not, and, or, selector(…), and a declaration in brackets.
  var holds = function (text) {
    text = text.trim();
    var depth = 0;
    var parts = [];
    var from = 0;
    var joint = '';
    for (var i = 0; i < text.length; i++) {
      var c = text.charAt(i);
      if (c === '(') depth++;
      else if (c === ')') depth--;
      else if (depth === 0) {
        var word = /^\s(and|or)\s/i.exec(text.slice(i, i + 5));
        if (word) { joint = word[1].toLowerCase(); parts.push(text.slice(from, i)); i += word[0].length - 1; from = i; }
      }
    }
    if (parts.length) {
      parts.push(text.slice(from));
      return joint === 'and' ? parts.every(holds) : parts.some(holds);
    }
    if (/^not[\s(]/i.test(text)) return !holds(text.slice(3));
    var asked = /^selector\(([\s\S]*)\)$/i.exec(text);
    if (asked) { try { globalThis.document.createElement('p').matches(asked[1]); return true; } catch (e) { return false; } }
    if (text.charAt(0) === '(' && text.charAt(text.length - 1) === ')') text = text.slice(1, -1).trim();
    if (text.charAt(0) === '(' || /^not[\s(]/i.test(text)) return holds(text);
    var colon = text.indexOf(':');
    return colon > 0 && declared(text.slice(0, colon), text.slice(colon + 1));
  };
  globalThis.__softnExtra.define('CSS', {
    escape: function (value) {
      var text = String(value);
      var out = '';
      for (var i = 0; i < text.length; i++) {
        var code = text.charCodeAt(i);
        var c = text.charAt(i);
        if (code === 0) out += '\ufffd';
        else if (code < 32 || code === 127 || (code > 47 && code < 58 && (i === 0 || (i === 1 && text.charAt(0) === '-')))) out += '\\' + code.toString(16) + ' ';
        else out += code > 127 || /[\w-]/.test(c) && !(c === '-' && text.length === 1) ? c : '\\' + c;
      }
      return out;
    },
    supports: function (property, value) { return arguments.length > 1 ? declared(property, value) : holds(String(property)); },
  });
})();
`;

const PERFORMANCE = String.raw`
(function () {
  var g = globalThis;
  var x = g.__softnExtra;
  var perf = g.performance;
  // The most kept: an app that marks every frame and clears none does not grow for as long as it runs.
  var MOST = 10000;
  var entries = [];
  var observers = [];
  var made = function (name) {
    var C = function () { throw new TypeError('Illegal constructor'); };
    Object.defineProperty(C, 'name', { value: name, configurable: true });
    return C;
  };
  var Entry = made('PerformanceEntry');
  Entry.prototype.toJSON = function () { return Object.assign({}, this); };
  var Mark = made('PerformanceMark');
  Mark.prototype = Object.create(Entry.prototype);
  var Measure = made('PerformanceMeasure');
  Measure.prototype = Object.create(Entry.prototype);
  x.define('PerformanceEntry', Entry);
  x.define('PerformanceMark', Mark);
  x.define('PerformanceMeasure', Measure);
  var add = function (Kind, type, name, start, duration, detail) {
    var entry = Object.assign(Object.create(Kind.prototype), { name: String(name), entryType: type, startTime: start, duration: duration, detail: detail === undefined ? null : g.structuredClone(detail) });
    entries.push(entry);
    if (entries.length > MOST) entries.shift();
    observers.forEach(function (o) {
      if (o._types.indexOf(type) < 0) return;
      if (o._due.push(entry) === 1) Promise.resolve().then(function () { if (o._due.length) o._fn(listOf(o._due.splice(0)), o); });
    });
    return entry;
  };
  var inOrder = function (list) { return list.slice().sort(function (a, b) { return a.startTime - b.startTime; }); };
  var listOf = function (list) {
    return {
      getEntries: function () { return inOrder(list); },
      getEntriesByType: function (type) { return inOrder(list).filter(function (e) { return e.entryType === type; }); },
      getEntriesByName: function (name, type) { return inOrder(list).filter(function (e) { return e.name === name && (type === undefined || e.entryType === type); }); },
    };
  };
  // A moment, given as a time or as the last mark of a name.
  var moment = function (given, otherwise) {
    if (given === undefined || given === null) return otherwise;
    if (typeof given === 'number') return given;
    for (var i = entries.length - 1; i >= 0; i--) if (entries[i].entryType === 'mark' && entries[i].name === given) return entries[i].startTime;
    throw x.failure("Failed to execute 'measure' on 'Performance': The mark '" + given + "' does not exist.", 'SyntaxError');
  };
  perf.mark = function (name, options) {
    var given = options || {};
    return add(Mark, 'mark', name, given.startTime === undefined ? perf.now() : Number(given.startTime), 0, given.detail);
  };
  perf.measure = function (name, from, to) {
    var given = from !== null && typeof from === 'object' ? from : { start: from, end: to };
    var duration = given.duration;
    var end = given.end === undefined && duration !== undefined ? moment(given.start, 0) + duration : moment(given.end, perf.now());
    var start = given.start === undefined && duration !== undefined ? end - duration : moment(given.start, 0);
    return add(Measure, 'measure', name, start, end - start, given.detail);
  };
  var clear = function (type) { return function (name) { entries = entries.filter(function (e) { return e.entryType !== type || (name !== undefined && e.name !== String(name)); }); }; };
  perf.clearMarks = clear('mark');
  perf.clearMeasures = clear('measure');
  perf.getEntries = function () { return listOf(entries).getEntries(); };
  perf.getEntriesByType = function (type) { return listOf(entries).getEntriesByType(type); };
  perf.getEntriesByName = function (name, type) { return listOf(entries).getEntriesByName(name, type); };
  if (typeof perf.toJSON !== 'function') perf.toJSON = function () { return { timeOrigin: perf.timeOrigin }; };
  // It hears of the app's own marks and measures; the browser's own entries are the page's.
  var Observer = function PerformanceObserver(fn) {
    if (!(this instanceof Observer)) throw new TypeError("Failed to construct 'PerformanceObserver': Please use the 'new' operator.");
    Object.defineProperties(this, { _fn: { value: fn }, _types: { value: [], writable: true }, _due: { value: [] } });
  };
  Observer.supportedEntryTypes = Object.freeze(['mark', 'measure']);
  Observer.prototype.observe = function (options) {
    var given = options || {};
    this._types = given.entryTypes ? given.entryTypes.slice() : this._types.concat([String(given.type)]);
    if (observers.indexOf(this) < 0) observers.push(this);
    if (!given.buffered) return;
    var self = this;
    var past = entries.filter(function (e) { return e.entryType === given.type; });
    if (past.length) Promise.resolve().then(function () { self._fn(listOf(past), self); });
  };
  Observer.prototype.disconnect = function () { var at = observers.indexOf(this); if (at >= 0) observers.splice(at, 1); this._due.length = 0; };
  Observer.prototype.takeRecords = function () { return this._due.splice(0); };
  x.define('PerformanceObserver', Observer);
})();
`;

const TEXT = String.raw`
(function () {
  var g = globalThis;
  var Plain = g.TextDecoder;
  if (typeof Plain !== 'function') return;
  // One character a byte, as every name for it means on the web: windows-1252.
  var LATIN = /^(?:windows-1252|cp1252|x-cp1252|latin-?1|l1|iso-?8859-?1|iso_8859-1|us-ascii|ascii|ansi_x3\.4-1968|cp819|ibm819)$/;
  var HIGH = '\u20ac\u0081\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\u008d\u017d\u008f\u0090\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u009d\u017e\u0178';
  var Decoder = function TextDecoder(label, options) {
    if (!(this instanceof Decoder)) throw new TypeError("Failed to construct 'TextDecoder': Please use the 'new' operator.");
    if (label === undefined || !LATIN.test(String(label).trim().toLowerCase())) return label === undefined ? new Plain() : new Plain(label, options);
    var self = Object.create(Decoder.prototype);
    Object.defineProperties(self, {
      encoding: { value: 'windows-1252' }, fatal: { value: !!(options && options.fatal) }, ignoreBOM: { value: !!(options && options.ignoreBOM) },
      decode: { value: function (input) {
        if (input === undefined) return '';
        var bytes = input instanceof ArrayBuffer ? new Uint8Array(input) : new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
        var out = '';
        for (var i = 0; i < bytes.length; i += 4096) out += String.fromCharCode.apply(null, bytes.subarray(i, i + 4096));
        return out.replace(/[\x80-\x9f]/g, function (c) { return HIGH.charAt(c.charCodeAt(0) - 128); });
      } },
    });
    return self;
  };
  Decoder.prototype = Plain.prototype;
  g.TextDecoder = Decoder;
})();
`;

const RESPONSE = String.raw`
(function () {
  var g = globalThis;
  var Response = g.Response;
  if (typeof Response !== 'function') return;
  Response.error = function () {
    var response = new Response(null);
    response.type = 'error'; response.status = 0; response.ok = false;
    return response;
  };
  Response.redirect = function (address, status) {
    var code = status === undefined ? 302 : Number(status);
    if ([301, 302, 303, 307, 308].indexOf(code) < 0) throw new RangeError("Failed to execute 'redirect' on 'Response': Invalid status code");
    return new Response(null, { status: code, headers: { location: new g.URL(address, g.location ? g.location.href : undefined).href } });
  };
  // A form as it was sent: its parts, a file's as the file.
  var plainForm = Response.prototype.formData;
  Response.prototype.formData = function () {
    var type = String(this.headers.get('content-type') || '');
    var boundary = /^multipart\/form-data\b.*?;\s*boundary=(?:"([^"]+)"|([^;\s]+))/i.exec(type);
    if (!boundary) {
      if (/^application\/x-www-form-urlencoded\b/i.test(type)) return plainForm.call(this);
      return Promise.reject(new TypeError("Failed to execute 'formData' on 'Response': Missing or unsupported Content-Type."));
    }
    var mark = '--' + (boundary[1] || boundary[2]);
    return this.bytes().then(function (bytes) {
      // A character a byte, to look for the marks between the parts; what a part holds is read from the bytes.
      var text = '';
      for (var i = 0; i < bytes.length; i += 4096) text += String.fromCharCode.apply(null, bytes.subarray(i, i + 4096));
      var words = function (from, to) { return new g.TextDecoder().decode(bytes.subarray(from, to)); };
      var form = new g.FormData();
      var at = text.indexOf(mark);
      while (at >= 0) {
        var head = at + mark.length;
        if (text.substr(head, 2) === '--') return form;
        var body = text.indexOf('\r\n\r\n', head);
        var next = text.indexOf('\r\n' + mark, body);
        if (body < 0 || next < 0) break;
        var lines = words(head, body);
        var name = /;\s*name="([^"]*)"/i.exec(lines);
        var file = /;\s*filename="([^"]*)"/i.exec(lines);
        var kind = /^content-type:\s*(.*)$/im.exec(lines);
        if (!name) break;
        var plain = function (part) { return part.replace(/%0D%0A/gi, '\r\n').replace(/%22/g, '"'); };
        if (file) form.append(plain(name[1]), new g.File([bytes.slice(body + 4, next)], plain(file[1]), { type: kind ? kind[1].trim() : 'application/octet-stream' }));
        else form.append(plain(name[1]), words(body + 4, next));
        at = next + 2;
      }
      throw new TypeError("Failed to execute 'formData' on 'Response': Failed to fetch");
    });
  };
})();
`;

const STREAMS = String.raw`
(function () {
  var g = globalThis;
  var x = g.__softnExtra;
  var Readable = g.ReadableStream;
  if (typeof Readable !== 'function') return;
  var promise = function () {
    var made = {};
    made.promise = new Promise(function (resolve, reject) { made.resolve = resolve; made.reject = reject; });
    // Handled, as a browser marks it: one nobody asks about is no error nobody caught.
    made.promise.then(undefined, function () {});
    return made;
  };
  var attempt = function (fn, self, args) {
    try { return Promise.resolve(fn ? fn.apply(self, args) : undefined); } catch (e) { return Promise.reject(e); }
  };
  var room = function (strategy, otherwise) { return strategy && strategy.highWaterMark !== undefined ? Number(strategy.highWaterMark) : otherwise; };
  var strategyClass = function (name, size) {
    var C = function (init) { this.highWaterMark = Number(init.highWaterMark); };
    C.prototype.size = size;
    Object.defineProperty(C, 'name', { value: name, configurable: true });
    x.define(name, C);
  };
  strategyClass('CountQueuingStrategy', function () { return 1; });
  strategyClass('ByteLengthQueuingStrategy', function (chunk) { return chunk.byteLength; });

  // Written to a piece at a time: each goes to the sink when the one before it has been taken.
  class WritableStream {
    constructor(sink, strategy) {
      var self = this;
      this._sink = sink || {};
      this._size = strategy && typeof strategy.size === 'function' ? strategy.size : function () { return 1; };
      this._most = room(strategy, 1);
      this._waiting = [];
      this._held = 0;
      this._state = 'writable';
      this._writer = null;
      this._closed = promise();
      this._ready = promise();
      this._stopper = typeof g.AbortController === 'function' ? new g.AbortController() : null;
      this._controller = { signal: this._stopper ? this._stopper.signal : undefined, error: function (reason) { self._fail(reason); } };
      this._busy = true;
      if (this._most > 0) this._ready.resolve();
      attempt(this._sink.start, this._sink, [this._controller]).then(function () { self._busy = false; self._next(); }, function (e) { self._fail(e); });
    }
    get locked() { return this._writer !== null; }
    _put(chunk) {
      if (this._state !== 'writable') return Promise.reject(this._state === 'errored' ? this._error : new TypeError('Cannot write to a closed writable stream'));
      var size;
      try { size = Number(this._size(chunk)); } catch (e) { this._fail(e); return Promise.reject(e); }
      var job = promise();
      job.chunk = chunk;
      job.size = size;
      var had = this._most - this._held > 0;
      this._held += size;
      if (had && this._most - this._held <= 0) this._ready = promise();
      this._waiting.push(job);
      this._next();
      return job.promise;
    }
    _end() {
      if (this._state !== 'writable') return Promise.reject(this._state === 'errored' ? this._error : new TypeError('Cannot close a closed writable stream'));
      this._state = 'closing';
      this._waiting.push(null);
      this._next();
      return this._closed.promise;
    }
    _next() {
      if (this._busy || !this._waiting.length || this._state === 'errored') return;
      var self = this;
      var job = this._waiting.shift();
      this._busy = true;
      this._now = job;
      attempt(job ? this._sink.write : this._sink.close, this._sink, job ? [job.chunk, this._controller] : []).then(function () {
        self._busy = false;
        self._now = null;
        if (!job) { if (self._state !== 'errored') { self._state = 'closed'; self._closed.resolve(); } return; }
        job.resolve();
        var had = self._most - self._held > 0;
        self._held -= job.size;
        if (!had && self._most - self._held > 0) self._ready.resolve();
        self._next();
      }, function (e) { self._busy = false; self._now = null; if (job) job.reject(e); self._fail(e); });
    }
    _fail(reason) {
      if (this._state === 'errored' || this._state === 'closed') return;
      this._state = 'errored';
      this._error = reason;
      this._waiting.splice(0).forEach(function (job) { if (job) job.reject(reason); });
      this._ready.reject(reason);
      if (this._most - this._held > 0) { this._ready = promise(); this._ready.reject(reason); }
      this._closed.reject(reason);
    }
    abort(reason) {
      if (this._state === 'closed' || this._state === 'errored') return Promise.resolve();
      this._fail(reason);
      if (this._stopper) this._stopper.abort(reason);
      return attempt(this._sink.abort, this._sink, [reason]).then(function () {});
    }
    close() {
      if (this.locked) return Promise.reject(new TypeError("Failed to execute 'close' on 'WritableStream': Cannot close a locked stream"));
      return this._end();
    }
    getWriter() {
      if (this.locked) throw new TypeError("Failed to execute 'getWriter' on 'WritableStream': Cannot create writer when WritableStream is locked");
      var stream = this;
      var gone = function () { return stream._writer !== writer; };
      var refused = function () { return Promise.reject(new TypeError('This writable stream writer has been released and cannot be used')); };
      var writer = {
        get closed() { return stream._closed.promise; },
        get ready() { return gone() ? refused() : stream._ready.promise; },
        get desiredSize() { return stream._state === 'errored' ? null : stream._state === 'closed' ? 0 : stream._most - stream._held; },
        write: function (chunk) { return gone() ? refused() : stream._put(chunk); },
        close: function () { return gone() ? refused() : stream._end(); },
        abort: function (reason) { return gone() ? refused() : stream.abort(reason); },
        releaseLock: function () { if (!gone()) stream._writer = null; },
      };
      this._writer = writer;
      return writer;
    }
  }
  x.define('WritableStream', WritableStream);

  // Written to on one side and read on the other, each piece changed on its way, no faster than it is read.
  class TransformStream {
    constructor(transformer, writing, reading) {
      var way = transformer || {};
      var most = room(reading, 0);
      var out = null;
      var over = false;
      var fed = null;      // The reader's asking, answered when there is a piece for it.
      var wanted = null;   // A piece written, waiting to be asked for.
      var feed = function () { if (fed) { var done = fed; fed = null; done(); } };
      var controller = {
        enqueue: function (chunk) {
          if (over) throw new TypeError("Failed to execute 'enqueue' on 'TransformStreamDefaultController': Readable side is not in a state that permits enqueue");
          out.enqueue(chunk);
          feed();
        },
        error: function (reason) { over = true; out.error(reason); feed(); self.writable._fail(reason); },
        terminate: function () { over = true; out.close(); feed(); self.writable._fail(new TypeError('The transform stream has been terminated')); },
        get desiredSize() { return over ? null : most - self.readable._queue.length; },
      };
      var self = this;
      this.readable = new Readable({
        start: function (c) { out = c; },
        pull: function () {
          return new Promise(function (resolve) {
            fed = resolve;
            if (wanted) { var go = wanted; wanted = null; go(); }
          });
        },
        cancel: function (reason) { over = true; if (wanted) { wanted(); wanted = null; } feed(); self.writable._fail(reason); return attempt(way.cancel, way, [reason]); },
      });
      var failed = function (e) { over = true; out.error(e); feed(); throw e; };
      this.writable = new WritableStream({
        start: function () { return attempt(way.start, way, [controller]).then(undefined, failed); },
        write: function (chunk) {
          var asked = fed || self.readable._queue.length < most ? Promise.resolve() : new Promise(function (resolve) { wanted = resolve; });
          return asked.then(function () {
            if (over) return undefined;
            if (typeof way.transform !== 'function') { controller.enqueue(chunk); return undefined; }
            return way.transform(chunk, controller);
          }).then(undefined, failed);
        },
        close: function () { return attempt(way.flush, way, [controller]).then(function () { if (!over) { over = true; out.close(); } feed(); }, failed); },
        abort: function (reason) { over = true; out.error(reason); feed(); return attempt(way.cancel, way, [reason]); },
      }, writing);
    }
  }
  x.define('TransformStream', TransformStream);

  var plainThrough = Readable.prototype.pipeThrough;
  Readable.prototype.pipeThrough = function (pair, options) {
    if (pair && pair.readable && pair.writable) { this.pipeTo(pair.writable, options).then(undefined, function () {}); return pair.readable; }
    if (!pair || typeof pair._softnTransform !== 'function') throw new TypeError("Failed to execute 'pipeThrough' on 'ReadableStream': Required member readable is undefined.");
    return plainThrough.call(this, pair);
  };
  Readable.prototype.pipeTo = function (to, options) {
    var given = options || {};
    var reader;
    var writer;
    try { writer = to.getWriter(); reader = this.getReader(); } catch (e) { if (writer) writer.releaseLock(); return Promise.reject(e); }
    var stop = given.signal;
    var stopped = false;
    var letGo = function () { if (stop) stop.removeEventListener('abort', onStop); reader.releaseLock(); writer.releaseLock(); };
    var halt = null;
    var onStop = function () { stopped = true; halt(stop.reason); };
    var over = new Promise(function (resolve, reject) { halt = reject; });
    var step = function () {
      return writer.ready.then(function () { return reader.read(); }).then(function (got) {
        if (stopped) return undefined;
        if (got.done) return given.preventClose ? undefined : writer.close();
        writer.write(got.value).then(undefined, function () {});
        return step();
      });
    };
    if (stop) { if (stop.aborted) onStop(); else stop.addEventListener('abort', onStop); }
    // Whichever side failed, the other is told, unless the caller keeps it.
    return Promise.race([over, stopped ? over : step()]).then(function () { letGo(); }, function (e) {
      var writes = to._state === 'errored';
      var told = [];
      if (!given.preventAbort && !writes) told.push(writer.abort(e));
      if (!given.preventCancel && (writes || stopped)) told.push(reader.cancel(e));
      return Promise.allSettled(told).then(function () { letGo(); throw e; });
    });
  };
  // Two readers of one stream: each piece goes to both, and waits for whichever is behind.
  Readable.prototype.tee = function () {
    var reader = this.getReader();
    var outs = [];
    var gone = [false, false];
    var reading = null;
    var pull = function () {
      return reading || (reading = reader.read().then(function (got) {
        reading = null;
        outs.forEach(function (out, i) { if (!gone[i]) { if (got.done) out.close(); else out.enqueue(got.value); } });
      }, function (e) { reading = null; outs.forEach(function (out) { out.error(e); }); }));
    };
    return [0, 1].map(function (i) {
      return new Readable({
        start: function (c) { outs[i] = c; },
        pull: pull,
        cancel: function (reason) { gone[i] = true; if (gone[1 - i]) return reader.cancel(reason); return undefined; },
      });
    });
  };
  if (typeof Readable.from !== 'function') {
    Readable.from = function (source) {
      var steps = source[Symbol.asyncIterator] ? source[Symbol.asyncIterator]() : source[Symbol.iterator]();
      return new Readable({
        pull: function (c) { return Promise.resolve(steps.next()).then(function (got) { if (got.done) { c.close(); return undefined; } return Promise.resolve(got.value).then(function (value) { c.enqueue(value); }); }); },
        cancel: function (reason) { return steps.return ? steps.return(reason) : undefined; },
      });
    };
  }

  var Encoder = class TextEncoderStream extends TransformStream {
    constructor() {
      var encoder = new g.TextEncoder();
      var half = '';
      super({
        // A character written in two halves, one in each of two pieces, is one character.
        transform: function (chunk, out) {
          var text = half + String(chunk);
          var last = text.charCodeAt(text.length - 1);
          half = last >= 0xd800 && last < 0xdc00 ? text.slice(-1) : '';
          if (half) text = text.slice(0, -1);
          if (text) out.enqueue(encoder.encode(text));
        },
        flush: function (out) { if (half) out.enqueue(encoder.encode(half)); },
      });
      this.encoding = 'utf-8';
    }
  };
  x.define('TextEncoderStream', Encoder);
  // The one there is, with the two sides a pipe is made of.
  var Plain = g.TextDecoderStream;
  if (typeof Plain === 'function' && !('writable' in Plain.prototype)) {
    ['readable', 'writable'].forEach(function (side) {
      Object.defineProperty(Plain.prototype, side, { configurable: true, get: function () {
        if (!this._pair) {
          var change = this._softnTransform();
          var put = function (chunk, out) { var text = change(chunk); if (text) out.enqueue(text); };
          Object.defineProperty(this, '_pair', { value: new TransformStream({ transform: put, flush: function (out) { put(null, out); } }) });
        }
        return this._pair[side];
      } });
    });
  }
})();
`;

const CHANNEL = String.raw`
(function () {
  var g = globalThis;
  var x = g.__softnExtra;
  // Between the parts of this app's page and no further: the browser's own BroadcastChannel is
  // one for the whole site, which every app on it would share, and none is ever opened.
  var open = [];
  class BroadcastChannel extends g.EventTarget {
    constructor(name) {
      super();
      if (arguments.length === 0) throw new TypeError("Failed to construct 'BroadcastChannel': 1 argument required, but only 0 present.");
      Object.defineProperty(this, 'name', { value: String(name), enumerable: true });
      this.onmessage = null;
      this.onmessageerror = null;
      open.push(this);
    }
    postMessage(message) {
      if (open.indexOf(this) < 0) throw x.failure("Failed to execute 'postMessage' on 'BroadcastChannel': Channel is closed", 'InvalidStateError');
      var from = this;
      var heard = open.filter(function (other) { return other !== from && other.name === from.name; });
      // Taken now, as it is now.
      var kept = g.structuredClone(message);
      heard.forEach(function (other, i) {
        var data = i === 0 ? kept : g.structuredClone(kept);
        g.setTimeout(function () {
          if (open.indexOf(other) < 0) return;
          var event = new g.MessageEvent('message', { data: data, origin: g.location ? g.location.origin : '' });
          other.dispatchEvent(event);
          if (typeof other.onmessage === 'function') return other.onmessage(event);
        }, 0);
      });
    }
    close() { var at = open.indexOf(this); if (at >= 0) open.splice(at, 1); }
  }
  x.define('BroadcastChannel', BroadcastChannel);
})();
`;

const RANGE = String.raw`
(function () {
  var g = globalThis;
  var x = g.__softnExtra;
  var doc = g.document;
  var Range = g.Range;
  if (typeof Range !== 'function') return;
  var proto = Range.prototype;
  var isText = function (node) { return node.nodeType === 3 || node.nodeType === 8; };
  var sizeOf = function (node) { return isText(node) ? node.data.length : node.childNodes.length; };
  var placeOf = function (node) { var at = 0; for (var n = node.previousSibling; n; n = n.previousSibling) at++; return at; };
  var upFrom = function (node) { var way = []; for (var n = node; n; n = n.parentNode) way.unshift(n); return way; };
  // Which of two places in the tree is first: -1, 0 or 1.
  var order = function (a, aAt, b, bAt) {
    if (a === b) return aAt < bAt ? -1 : aAt > bAt ? 1 : 0;
    var one = upFrom(a);
    var two = upFrom(b);
    if (one[0] !== two[0]) throw x.failure('The two are not in the same tree.', 'WrongDocumentError');
    var i = 0;
    while (one[i] && one[i] === two[i]) i++;
    if (!one[i]) return placeOf(two[i]) < aAt ? 1 : -1;
    if (!two[i]) return placeOf(one[i]) < bAt ? -1 : 1;
    return placeOf(one[i]) < placeOf(two[i]) ? -1 : 1;
  };
  var checked = function (node, offset) {
    var at = Number(offset) || 0;
    if (at < 0 || at > sizeOf(node)) throw x.failure('The offset ' + offset + " is larger than the node's length (" + sizeOf(node) + ').', 'IndexSizeError');
    return at;
  };
  var before = function (a, aAt, b, bAt) { return upFrom(a)[0] !== upFrom(b)[0] || order(a, aAt, b, bAt) > 0; };
  // An end put before the start takes the start with it, and a start past the end the end.
  proto.setStart = function (node, offset) {
    var at = checked(node, offset);
    if (before(node, at, this.endContainer, this.endOffset)) { this.endContainer = node; this.endOffset = at; }
    this.startContainer = node; this.startOffset = at;
  };
  proto.setEnd = function (node, offset) {
    var at = checked(node, offset);
    if (before(this.startContainer, this.startOffset, node, at)) { this.startContainer = node; this.startOffset = at; }
    this.endContainer = node; this.endOffset = at;
  };

  // What of a node's children is between the two ends: each whole, or a part of it. All of it is
  // settled before anything is moved, so that moving one changes no other's place.
  var within = function (range, node) {
    var plan = [];
    for (var kid = node.firstChild, at = 0; kid; kid = kid.nextSibling, at++) {
      if (order(node, at + 1, range.startContainer, range.startOffset) <= 0 || order(node, at, range.endContainer, range.endOffset) >= 0) continue;
      var from = kid === range.startContainer && isText(kid) ? range.startOffset : 0;
      var to = kid === range.endContainer && isText(kid) ? range.endOffset : isText(kid) ? sizeOf(kid) : 0;
      if (isText(kid)) plan.push({ node: kid, from: from, to: to, whole: from === 0 && to === sizeOf(kid) && kid !== range.startContainer && kid !== range.endContainer });
      else if (order(node, at, range.startContainer, range.startOffset) >= 0 && order(node, at + 1, range.endContainer, range.endOffset) <= 0) plan.push({ node: kid, whole: true });
      else plan.push({ node: kid, kids: within(range, kid) });
    }
    return plan;
  };
  var carry = function (plan, into, move) {
    plan.forEach(function (part) {
      if (part.whole) into.appendChild(move ? part.node : part.node.cloneNode(true));
      else if (part.kids) carry(part.kids, into.appendChild(part.node.cloneNode(false)), move);
      else {
        var text = part.node.data;
        var piece = part.node.cloneNode(false);
        piece.data = text.slice(part.from, part.to);
        into.appendChild(piece);
        if (move) part.node.data = text.slice(0, part.from) + text.slice(part.to);
      }
    });
  };
  var taken = function (range, move) {
    var out = doc.createDocumentFragment();
    var at = range.startContainer;
    if (range.collapsed) return out;
    if (at === range.endContainer && isText(at)) {
      carry([{ node: at, from: range.startOffset, to: range.endOffset }], out, move);
      if (move) range.collapse(true);
      return out;
    }
    var plan = within(range, range.commonAncestorContainer);
    if (!move) { carry(plan, out, false); return out; }
    // Where it ends up: where it began, or just past what of the start's side is left.
    var place = range.startContainer;
    var offset = range.startOffset;
    if (!place.contains(range.endContainer)) {
      while (place.parentNode && !place.parentNode.contains(range.endContainer)) place = place.parentNode;
      offset = placeOf(place) + 1;
      place = place.parentNode;
    }
    carry(plan, out, true);
    range.startContainer = range.endContainer = place;
    range.startOffset = range.endOffset = offset;
    return out;
  };
  proto.extractContents = function () { return taken(this, true); };
  proto.cloneContents = function () { return taken(this, false); };
  proto.deleteContents = function () { taken(this, true); };
  proto.surroundContents = function (parent) {
    var partly = function (plan) { return plan.some(function (part) { return !!part.kids; }); };
    if (!isText(this.commonAncestorContainer) && partly(within(this, this.commonAncestorContainer))) throw x.failure("Failed to execute 'surroundContents' on 'Range': The Range has partially selected a non-Text node.", 'InvalidStateError');
    var inner = this.extractContents();
    parent.textContent = '';
    this.insertNode(parent);
    parent.appendChild(inner);
    this.selectNode(parent);
  };
  proto.toString = function () {
    var text = '';
    var add = function (plan) {
      plan.forEach(function (part) {
        if (part.kids) add(part.kids);
        else if (part.node.nodeType === 3) text += part.whole ? part.node.data : part.node.data.slice(part.from, part.to);
        else if (part.node.nodeType === 1) text += part.node.textContent;
      });
    };
    if (this.collapsed) return '';
    if (this.startContainer === this.endContainer && isText(this.startContainer)) return this.startContainer.data.slice(this.startOffset, this.endOffset);
    add(within(this, this.commonAncestorContainer));
    return text;
  };
  proto.compareBoundaryPoints = function (how, other) {
    var mine = how === 0 || how === 3 ? [this.startContainer, this.startOffset] : [this.endContainer, this.endOffset];
    var its = how === 0 || how === 1 ? [other.startContainer, other.startOffset] : [other.endContainer, other.endOffset];
    return order(mine[0], mine[1], its[0], its[1]);
  };
  proto.comparePoint = function (node, offset) {
    var at = checked(node, offset);
    return order(node, at, this.startContainer, this.startOffset) < 0 ? -1 : order(node, at, this.endContainer, this.endOffset) > 0 ? 1 : 0;
  };
  proto.isPointInRange = function (node, offset) { return upFrom(node)[0] === upFrom(this.startContainer)[0] && this.comparePoint(node, offset) === 0; };
  proto.intersectsNode = function (node) {
    if (upFrom(node)[0] !== upFrom(this.startContainer)[0]) return false;
    if (!node.parentNode) return true;
    var at = placeOf(node);
    return order(node.parentNode, at, this.endContainer, this.endOffset) < 0 && order(node.parentNode, at + 1, this.startContainer, this.startOffset) > 0;
  };
})();
`;

const XML = String.raw`
(function () {
  var g = globalThis;
  var doc = g.document;
  var XHTML = 'http://www.w3.org/1999/xhtml';
  var SVG = 'http://www.w3.org/2000/svg';
  var MATH = 'http://www.w3.org/1998/Math/MathML';
  var FIXED = { xml: 'http://www.w3.org/XML/1998/namespace', xlink: 'http://www.w3.org/1999/xlink' };
  var elementOf = function (uri, name) {
    return uri === XHTML || uri === SVG || uri === MATH ? doc.createElementNS(uri, name) : __softnShell.xml(uri, name);
  };

  // XML as a browser reads it: names in their case, each in its namespace, and text that is not
  // well formed answered with a document that says what is wrong with it and where.
  var NAME = '[A-Za-z_:\\u0080-\\uffff][-\\w:.\\u0080-\\uffff]*';
  var OPEN = new RegExp('<(' + NAME + ')', 'y');
  var ATTR = new RegExp('\\s+(' + NAME + ')\\s*=\\s*(?:"([^"<]*)"|\'([^\'<]*)\')', 'y');
  var DONE = /\s*(\/?)>/y;
  var CLOSE = new RegExp('</(' + NAME + ')\\s*>', 'y');
  var read = function (text) {
    var at = 0;
    var entities = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
    var fail = function (why) { throw { why: why, at: at }; };
    var find = function (mark, from) { var end = text.indexOf(mark, from); if (end < 0) fail('Premature end of data'); return end; };
    var next = function (pattern) { pattern.lastIndex = at; var found = pattern.exec(text); if (found) at = pattern.lastIndex; return found; };
    var plain = function (raw) {
      if (raw.indexOf('&') < 0) return raw;
      return raw.replace(/&(?:#x([0-9a-f]+);|#(\d+);|([^\s;&<]+);)?/gi, function (all, hex, number, name) {
        if (hex || number) { var code = parseInt(hex || number, hex ? 16 : 10); if (code && code <= 0x10ffff) return String.fromCodePoint(code); fail('xmlParseCharRef: invalid xmlChar value ' + code); }
        if (name && Object.prototype.hasOwnProperty.call(entities, name)) return entities[name];
        return fail(name ? "Entity '" + name + "' not defined" : 'xmlParseEntityRef: no name');
      });
    };
    var root = null;
    var open = [];
    var top = { kids: [], spaces: { '': null, xml: FIXED.xml } };
    var here = top;
    if (/^\s+<\?xml\s/.test(text)) fail('XML or text declaration not at start of entity');
    while (at < text.length) {
      var angle = text.indexOf('<', at);
      if (angle !== at) {
        var words = text.slice(at, angle < 0 ? text.length : angle);
        if (here !== top) here.kids.push(plain(words.replace(/\r\n?/g, '\n')));
        else if (/\S/.test(words)) fail(root ? 'Extra content at the end of the document' : "Start tag expected, '<' not found");
        at = angle < 0 ? text.length : angle;
        continue;
      }
      var mark = text.charAt(at + 1);
      var end;
      if (mark === '/') {
        var closed = next(CLOSE);
        if (!closed) fail('Specification mandates value for the closing tag');
        if (here === top || closed[1] !== here.name) fail('Opening and ending tag mismatch: ' + (here.name || '?') + ' and ' + closed[1]);
        if (here.kids.length) here.el.append.apply(here.el, here.kids);
        here = open.pop();
      } else if (mark === '?') {
        at = find('?>', at) + 2;
      } else if (text.substr(at, 4) === '<!--') {
        end = find('-->', at + 4);
        if (here !== top) here.kids.push(doc.createComment(text.slice(at + 4, end)));
        at = end + 3;
      } else if (text.substr(at, 9) === '<![CDATA[') {
        if (here === top) fail("Start tag expected, '<' not found");
        end = find(']]>', at);
        here.kids.push(text.slice(at + 9, end));
        at = end + 3;
      } else if (/^<!DOCTYPE/i.test(text.substr(at, 9)) && !root) {
        end = find('>', at);
        var inner = text.indexOf('[', at);
        if (inner >= 0 && inner < end) {
          var last = find(']', inner);
          // The entities it names, where each is plain text: none may be made of others.
          text.slice(inner, last).replace(/<!ENTITY\s+([-\w.:]+)\s+(?:"([^"&<%]*)"|'([^'&<%]*)')\s*>/g, function (all, name, one, two) { entities[name] = one === undefined ? two : one; return ''; });
          end = find('>', last);
        }
        at = end + 1;
      } else {
        if (here === top && root) fail('Extra content at the end of the document');
        var tag = next(OPEN);
        if (!tag) fail('StartTag: invalid element name');
        var attrs = [];
        var spaces = here.spaces;
        for (var attr = next(ATTR); attr; attr = next(ATTR)) {
          var value = plain((attr[2] === undefined ? attr[3] : attr[2]).replace(/[\t\r\n]/g, ' '));
          for (var i = 0; i < attrs.length; i++) if (attrs[i][0] === attr[1]) fail('Attribute ' + attr[1] + ' redefined');
          attrs.push([attr[1], value]);
          var declares = /^xmlns(?::(.+))?$/.exec(attr[1]);
          if (declares) { if (spaces === here.spaces) spaces = Object.assign({}, spaces); spaces[declares[1] || ''] = value || null; }
        }
        var tail = next(DONE);
        if (!tail) fail(/^\s*[^\s>\/]/.test(text.slice(at, at + 50)) ? 'attributes construct error' : "Couldn't find end of Start Tag " + tag[1]);
        [tag[1]].concat(attrs.map(function (pair) { return pair[0]; })).forEach(function (name, n) {
          var colon = name.indexOf(':');
          var prefix = colon > 0 ? name.slice(0, colon) : '';
          if (prefix && prefix !== 'xmlns' && spaces[prefix] === undefined) fail('Namespace prefix ' + prefix + (n ? ' for ' : ' on ') + name.slice(colon + 1) + ' is not defined');
        });
        var el = elementOf(spaces[tag[1].indexOf(':') > 0 ? tag[1].slice(0, tag[1].indexOf(':')) : ''], tag[1]);
        for (var k = 0; k < attrs.length; k++) el.setAttribute(attrs[k][0], attrs[k][1]);
        if (here === top) root = el;
        else here.kids.push(el);
        if (!tail[1]) { open.push(here); here = { el: el, name: tag[1], kids: [], spaces: spaces }; }
      }
    }
    if (here !== top) fail('Premature end of data in tag ' + here.name);
    if (!root) fail('Document is empty');
    return root;
  };
  // The root of the document a text is; or, of a text that is none, a parsererror that says why.
  g.__softnReadXml = function (text) {
    text = String(text).replace(/^\uFEFF/, '');
    try { return read(text); } catch (e) {
      if (!e || !e.why) throw e;
      var lines = text.slice(0, e.at).split('\n');
      var root = __softnShell.xml(XHTML, 'parsererror');
      root.textContent = 'This page contains the following errors:error on line ' + lines.length + ' at column ' + (lines[lines.length - 1].length + 1) + ': ' + e.why;
      return root;
    }
  };

  // And written as XML: a drawing taken out of the page says which namespace it is in, or
  // what it is saved as is not a picture.
  var VOID = ' area base br col embed hr img input link meta param source track wbr ';
  var safe = function (text) { return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); };
  var write = function (node, space, prefixes) {
    if (node.nodeType === 3) return safe(node.nodeValue);
    if (node.nodeType === 8) return '<!--' + node.nodeValue + '-->';
    var kids = node.localName === 'template' && node.content ? node.content.childNodes : node.childNodes;
    var inner = function (at, known) { return Array.prototype.map.call(kids, function (kid) { return write(kid, at, known); }).join(''); };
    if (node.nodeType !== 1) return inner(space, prefixes);
    var uri = node.namespaceURI || '';
    var html = uri === XHTML && !node.prefix;
    var name = html ? node.localName : node.tagName;
    var names = node.getAttributeNames();
    var known = Object.assign({}, prefixes);
    var out = '<' + name;
    names.forEach(function (attr) { if (attr.slice(0, 6) === 'xmlns:') known[attr.slice(6)] = true; });
    var say = function (prefix, where) { if (prefix && !known[prefix] && where) { known[prefix] = true; out += ' xmlns:' + prefix + '="' + safe(where) + '"'; } };
    if (node.prefix) say(node.prefix, uri);
    else { if (uri !== space && names.indexOf('xmlns') < 0) out += ' xmlns="' + safe(uri) + '"'; space = uri; }
    names.forEach(function (attr) {
      var prefix = attr.indexOf(':') > 0 ? attr.slice(0, attr.indexOf(':')) : '';
      if (prefix !== 'xmlns') say(prefix, prefix === 'xml' ? '' : FIXED[prefix]);
      out += ' ' + attr + '="' + safe(node.getAttribute(attr)).replace(/"/g, '&quot;').replace(/\t/g, '&#9;').replace(/\n/g, '&#10;').replace(/\r/g, '&#13;') + '"';
    });
    if (!kids.length) return out + (!html ? '/>' : VOID.indexOf(' ' + name + ' ') >= 0 ? ' />' : '></' + name + '>');
    return out + '>' + inner(space, known) + '</' + name + '>';
  };
  var Serializer = function XMLSerializer() {};
  Serializer.prototype.serializeToString = function (node) {
    if (!node || typeof node.nodeType !== 'number') throw new TypeError("Failed to execute 'serializeToString' on 'XMLSerializer': parameter 1 is not of type 'Node'.");
    return write(node.nodeType === 9 ? node.documentElement : node, '', {});
  };
  g.XMLSerializer = Serializer;
  if (typeof g.Element.prototype.getElementsByTagNameNS !== 'function') {
    g.Element.prototype.getElementsByTagNameNS = function (uri, name) {
      var el = this;
      return g.__softnExtra.live(function () {
        return Array.prototype.filter.call(el.querySelectorAll('*'), function (each) { return (uri === '*' || each.namespaceURI === uri) && (name === '*' || each.localName === name); });
      });
    };
  }
})();
`;

const STYLES = String.raw`
(function () {
  var g = globalThis;
  var x = g.__softnExtra;
  var doc = g.document;
  if (!doc || !doc.documentElement || typeof WeakMap !== 'function' || typeof Proxy !== 'function') return;
  // The sheets are read in the Worker (style-reader.ts): their text goes there once, and what
  // comes back is which declarations may be an element's, in their order. Which of their
  // selectors fit it is asked here, where the document is.
  var ask = function (op, a, b, c, d) { return host.callSync('session', 'styles', op, JSON.stringify([a, b, c, d])); };
  var begun = ask('start') || { sheets: [], gaps: [] };
  var gaps = begun.gaps;
  var html = doc.documentElement;

  // ---- What has changed ----
  // tick: any change at all, after which nothing read before is taken for what is so now.
  // turn: the page says once in each what it knows.
  var tick = 1;
  var turn = 1;
  var plainTake = g.__softnDocTake;
  if (typeof plainTake === 'function') g.__softnDocTake = function (failed) {
    var taken = plainTake(failed);
    turn++;
    tick++;
    return taken;
  };
  var plainSync = g.__softnDocSync;
  if (typeof plainSync === 'function') g.__softnDocSync = function (changes) {
    // What the person did to a field or the focus, and what SoftN draws, is told and not heeded.
    tick++;
    return plainSync(changes);
  };
  // A field's state is no attribute, and a selector asks after it.
  [g.HTMLElement, g.HTMLInputElement, g.HTMLSelectElement, g.HTMLOptionElement, g.HTMLTextAreaElement, g.HTMLFormElement, g.HTMLDialogElement].forEach(function (of) {
    var proto = of && of.prototype;
    if (!proto) return;
    ['checked', 'indeterminate', 'value', 'selectedIndex', 'selected'].forEach(function (name) {
      var had = Object.getOwnPropertyDescriptor(proto, name);
      if (!had || !had.set || !had.configurable) return;
      Object.defineProperty(proto, name, { configurable: true, enumerable: had.enumerable, get: had.get, set: function (value) { tick++; had.set.call(this, value); } });
    });
    ['focus', 'blur', 'reset', 'show', 'showModal', 'close', 'setCustomValidity'].forEach(function (name) {
      var had = Object.getOwnPropertyDescriptor(proto, name);
      if (!had || typeof had.value !== 'function' || !had.configurable) return;
      var plain = had.value;
      Object.defineProperty(proto, name, { configurable: true, enumerable: had.enumerable, writable: true, value: function () { tick++; return plain.apply(this, arguments); } });
    });
  });
  var running = 0;
  var plainRunning = g.__softnScriptRunning;
  if (typeof plainRunning === 'function') g.__softnScriptRunning = function (id) { running = Number(id) || 0; heard.turn = 0; return plainRunning(id); };

  // What the page has told the Worker: its version, and the element the pointer is over with all it is in.
  var heard = { turn: 0, version: -1, over: [], down: 0 };
  var listen = function () {
    if (heard.turn === turn) return;
    heard.turn = turn;
    var now = ask('facts', running);
    if (!now || now[0] === heard.version) return;
    if (heard.version >= 0) tick++;
    heard.over = now[1]; heard.down = now[2];
    heard.version = now[0];
  };

  // ---- The sheets of the page ----
  var SHEET = /^(?:style|link)$/;
  var seq = 0;
  var records = new WeakMap();
  var scopes = new WeakMap();
  // Put into the head by insertBefore and prepend: before the sheets of the page's own, it may be.
  var early = new WeakSet();
  if (doc.head) ['insertBefore', 'prepend'].forEach(function (name) {
    var plain = doc.head[name];
    if (typeof plain !== 'function') return;
    Object.defineProperty(doc.head, name, { configurable: true, writable: true, value: function () {
      var nodes = name === 'prepend' ? arguments : arguments[1] ? [] : [arguments[0]];
      for (var i = 0; i < nodes.length; i++) if (nodes[i] && typeof nodes[i] === 'object') early.add(nodes[i]);
      return plain.apply(this, arguments);
    } });
  });
  var sheetOf = function (owner) { return g.__softnSheets ? g.__softnSheets.of(owner) : undefined; };
  var recordOf = function (owner) {
    var rec = records.get(owner);
    if (rec) return rec;
    records.set(owner, rec = { id: ++seq, owner: owner, scope: null, fresh: true, cuts: [], own: 0, count: 0, there: false });
    if (owner.localName === 'link') ['load', 'error'].forEach(function (type) {
      owner.addEventListener(type, function () { rec.there = type; renew(rec); });
    });
    return rec;
  };
  var pend = function (rec) {
    tick++;
    if (rec.scope && rec.scope.pending.indexOf(rec) < 0) rec.scope.pending.push(rec);
  };
  var renew = function (rec) { rec.fresh = true; pend(rec); };
  // A rule put in or taken out by script is known at once, before it is written into the page at the turn's end.
  if (g.__softnSheets) g.__softnSheets.heard = function (sheet, at, removed, text) {
    var rec = sheet.ownerNode && records.get(sheet.ownerNode);
    if (!rec) return;
    if (at === undefined) return renew(rec);
    if (!rec.fresh) {
      var last = rec.cuts[rec.cuts.length - 1];
      if (text !== null && last && last[1] === 0 && last[0] + last[2].length === rec.own + at) last[2].push(text);
      else rec.cuts.push([rec.own + at, removed, text === null ? [] : [text]]);
      rec.count += (text === null ? 0 : 1) - removed;
    }
    pend(rec);
  };
  var sheetsIn = function (nodes) {
    var found = [];
    for (var i = 0; nodes && i < nodes.length; i++) {
      var node = nodes[i];
      if (node.nodeType !== 1) continue;
      if (SHEET.test(node.localName)) found.push(node);
      else if (node.firstChild !== null) found.push.apply(found, Array.prototype.slice.call(node.querySelectorAll('style, link')));
    }
    return found;
  };
  __softnShell.heed(function (record) {
    tick++;
    var target = record.target;
    if (record.type === 'attributes') {
      if (SHEET.test(target.localName)) {
        var changed = records.get(target);
        if (changed && record.attributeName === 'href') changed.there = false;
        if (changed) renew(changed);
      }
      return;
    }
    var owner = record.type === 'characterData' ? target.parentNode : target;
    if (owner && owner.localName === 'style') {
      var rec = records.get(owner);
      var sheet = sheetOf(owner);
      var written = sheet && sheet._text;
      var added = record.addedNodes || [];
      // The rules put in by script, written into the page.
      if (!rec || (written && (target === written || added[0] === written))) return;
      if (!rec.fresh && record.type === 'childList' && added.length === 1 && added[0].nodeType === 3 && !(record.removedNodes || []).length && !record.nextSibling && rec.own === rec.count) {
        var cut = rec.cuts[rec.cuts.length - 1];
        if (cut) cut[2].push(added[0].nodeValue);
        else rec.cuts.push([rec.count, 0, [added[0].nodeValue]]);
        rec.own++;
        rec.count++;
        pend(rec);
      } else renew(rec);
      return;
    }
    if (record.type !== 'childList') return;
    var gone = sheetsIn(record.removedNodes);
    var come = sheetsIn(record.addedNodes);
    if (!gone.length && !come.length) return;
    come.forEach(recordOf);
    var scope = scopes.get(target.getRootNode());
    if (!scope || !scope.recs) return;
    // One more at the end of the head, as most are added, is only one more.
    var end = scope.recs[scope.recs.length - 1];
    if (!gone.length && come.length === 1 && come[0].parentNode === target && !record.nextSibling && target === doc.head && (!end || end.owner.parentNode === target)) {
      var one = recordOf(come[0]);
      one.scope = scope;
      one.last = true;
      scope.recs.push(one);
      renew(one);
    } else scope.recs = null;
  });

  var send = function (rec, scope) {
    var owner = rec.owner;
    var edit = { id: rec.id, scope: scope.id };
    if (rec.last) { edit.last = true; rec.last = false; }
    if (rec.fresh) {
      var disabled = owner.getAttribute('disabled') !== null;
      edit.media = owner.getAttribute('media') || '';
      edit.early = early.has(owner);
      for (var n = owner.nextSibling; n && !edit.early; n = n.nextSibling) if (n.localName === 'script') edit.early = true;
      if (owner.localName === 'link') {
        var rel = (owner.getAttribute('rel') || '').toLowerCase().split(/\s+/);
        edit.href = owner.getAttribute('href') || '';
        edit.off = disabled || edit.href === '' || rel.indexOf('stylesheet') < 0 || rel.indexOf('alternate') >= 0;
        edit.wait = !rec.there;
        edit.failed = rec.there === 'error';
      } else {
        var sheet = sheetOf(owner);
        var type = owner.getAttribute('type');
        var texts = [];
        for (var c = owner.firstChild; c; c = c.nextSibling) if (c.nodeType === 3 && !(sheet && c === sheet._text)) texts.push(c.nodeValue);
        var own = texts.length;
        if (sheet) for (var i = 0; i < sheet.cssRules.length; i++) texts.push(sheet.cssRules[i].cssText);
        edit.off = (!!type && type.toLowerCase() !== 'text/css') || !!(sheet && sheet.disabled);
        edit.cuts = [[0, rec.sent || 0, texts]];
        rec.own = own;
        rec.count = texts.length;
      }
      rec.fresh = false;
    } else edit.cuts = rec.cuts;
    rec.cuts = [];
    rec.sent = rec.count;
    edit.loose = rec.count > rec.own ? rec.own : -1;
    scope.unknown = ask('sheet', edit) === true;
  };
  // The sheets of the document, or of a shadow tree, told as they are now.
  var scopeOf = function (root) {
    listen();
    var scope = scopes.get(root);
    if (!scope) scopes.set(root, scope = { id: ++seq, root: root, recs: null, pending: [], about: Object.create(null), unknown: false, version: heard.version });
    if (scope.recs === null) {
      var had = scope.had || [];
      scope.recs = Array.prototype.filter.call(root.querySelectorAll('style, link'), function (owner) { return owner.localName === 'style' || /stylesheet/i.test(owner.getAttribute('rel') || ''); }).map(recordOf);
      scope.pending = [];
      scope.recs.forEach(function (rec) { rec.scope = scope; rec.last = false; if (rec.fresh || rec.cuts.length) scope.pending.push(rec); });
      var gone = had.filter(function (rec) { return scope.recs.indexOf(rec) < 0; });
      gone.forEach(function (rec) { if (rec.scope === scope) { rec.scope = null; records.delete(rec.owner); } });
      if (gone.length) ask('gone', gone.map(function (rec) { return rec.id; }));
      scope.had = scope.recs;
      scope.unknown = ask('scope', scope.id, (root === doc ? begun.sheets.map(function (sheet) { return sheet.id; }) : []).concat(scope.recs.map(function (rec) { return rec.id; }))) === true;
      scope.about = Object.create(null);
    }
    if (scope.pending.length) {
      var list = scope.pending;
      scope.pending = [];
      list.forEach(function (rec) { send(rec, scope); });
      scope.about = Object.create(null);
    }
    if (scope.version !== heard.version) {
      scope.version = heard.version;
      scope.about = Object.create(null);
      scope.unknown = ask('scope', scope.id) === true;
    }
    // Sheets it was given as objects are not drawn by the page here, and are by a browser.
    var given = root.adoptedStyleSheets;
    scope.given = !!given && given.length > 0;
    return scope;
  };

  // ---- An element ----
  var states = new WeakMap();
  var stateOf = function (el) {
    var state = states.get(el);
    if (!state || state.tick !== tick) states.set(el, state = { tick: tick, vals: Object.create(null), out: Object.create(null) });
    return state;
  };
  // What an element is in as the page draws it: a slot, the host of its shadow tree, its parent.
  var above = function (el) {
    var up = el.parentNode;
    if (!up) return null;
    if (up.nodeType === 11) return up.host || null;
    if (up.nodeType !== 1) return null;
    return (up.shadowRoot && el.assignedSlot) || up;
  };
  var HTML_NS = 'http://www.w3.org/1999/xhtml';
  var plainTag = function (el) { return el.namespaceURI === HTML_NS ? el.localName : ''; };
  var rootOf = function (el) { var state = stateOf(el); return state.root || (state.root = el.getRootNode()); };
  var keysOf = function (el) {
    var state = stateOf(el);
    if (state.keys) return state.keys;
    var keys = ['', String(el.localName).toLowerCase()];
    var names = el.getAttribute('class');
    if (names) names.split(/[\t\n\f\r ]+/).forEach(function (name) { if (name) keys.push('.' + name); });
    var id = el.getAttribute('id');
    if (id) keys.push('#' + id);
    return state.keys = keys;
  };

  // ---- Which declaration is an element's ----
  // One of them: [what it is asked, 1 perhaps | 2 the browser's own | 4 important, value, text, what that needs, name].
  var DUNNO = [0, 0, null, null, 'x', ''];
  var NONE = [];
  var aboutOf = function (scope, prop) {
    var about = scope.about[prop];
    if (!about) {
      about = scope.about[prop] = ask('about', scope.id, prop);
      about.lists = Object.create(null);
      about.kept = 0;
      if (about.k) { var by = Object.create(null); about.k.forEach(function (key) { by[key] = true; }); about.k = by; }
    }
    return about;
  };
  var listOf = function (scope, prop, all, part) {
    var about = aboutOf(scope, prop);
    var keys = NONE;
    var name = part;
    for (var i = 0; i < all.length; i++) if (!about.k || about.k[all[i]]) { if (keys === NONE) keys = []; keys.push(all[i]); name += ' ' + all[i]; }
    if (keys === NONE) return NONE;
    var list = about.lists[name];
    if (!list) {
      if (++about.kept > 5000) { about.lists = Object.create(null); about.kept = 0; }
      list = about.lists[name] = ask('find', scope.id, prop, keys, part);
    }
    return list;
  };
  // What the pointer is over: the element the page named, all it is in, and the field of a label among them.
  // Taken out of the page meanwhile, it leaves what it was in: a browser says the same. Null where nothing of it is left.
  var pointed = { tick: -1, all: null };
  var FIELD = 'input:not([type="hidden" i]), button, select, textarea, meter, output, progress';
  var pointedAt = function () {
    if (pointed.tick === tick) return pointed.all;
    pointed.tick = tick;
    var el = null;
    for (var i = 0; i < heard.over.length && !(el && el.isConnected); i++) el = heard.over[i] === 1 ? doc.body : __softnShell.byId(heard.over[i]);
    if (el && !el.isConnected) el = null;
    pointed.all = el ? [] : null;
    for (; el; el = above(el)) {
      pointed.all.push(el);
      if (el.localName !== 'label') continue;
      var named = el.getAttribute('for');
      var field = named === null ? el.querySelector(FIELD) : rootOf(el).getElementById(named);
      if (field && field.matches(FIELD)) pointed.all.push(field);
    }
    return pointed.all;
  };
  // 1 where the selector fits, 2 where it may.
  var fits = function (el, asked) {
    if (asked === 0) return 1;
    try {
      if (typeof asked === 'string') return el.matches(asked) ? 1 : 0;
      var kind = asked[2];
      if (kind === 'over') {
        var under = pointedAt();
        if (!under) return el.matches(asked[0]) || el.matches(asked[1]) ? 2 : 0;
        return el.matches(asked[under.indexOf(el) >= 0 ? 0 : 1]) ? 1 : 0;
      }
      if (kind === 'focus' && (!doc.activeElement || doc.activeElement === doc.body)) return el.matches(asked[3]) ? 1 : 0;
      if (kind === 'near' && gaps.indexOf(el.parentNode === doc.body ? 1 : el.parentNode && el.parentNode.__softnNode) < 0) return el.matches(asked[0]) ? 1 : 0;
      if (kind !== 'near' && kind !== 'far' && el.matches(asked[0])) return 1;
      return el.matches(asked[1]) ? 2 : 0;
    } catch (e) { return 2; }
  };
  var alike = function (a, b) { return a[4] !== 'x' && b[4] !== 'x' && a[2] === b[2] && a[3] === b[3] && a[4] === b[4]; };
  var styled = Object.create(null);
  var styledCount = 0;
  var inlineOf = function (el) {
    var text = el.getAttribute('style');
    if (!text) return NONE;
    var got = styled[text];
    if (!got) {
      if (++styledCount > 2000) { styled = Object.create(null); styledCount = 0; }
      got = styled[text] = ask('inline', text);
      Object.keys(got).forEach(function (prop) { var one = got[prop]; got[prop] = [0, one[4] ? 4 : 0, one[0], one[1], one[2], one[3]]; });
    }
    return got;
  };
  // What an element's own attributes say of its look, which any sheet of the page's goes before.
  var HINTS = {
    width: /^width$/, height: /^height$/, align: /^(?:text-align|float|vertical-align|margin-.*)$/, valign: /^vertical-align$/, bgcolor: /^background-color$/, background: /^background-image$/,
    color: /color$|^stroke$|^fill$/, size: /^(?:font-size|height|width|border-.*)$/, face: /^font-family$/, border: /^(?:border|padding)-|^width$/, nowrap: /^white-space$/, noshade: /^border-|color$/, clear: /^clear$/,
    hspace: /^margin-/, vspace: /^margin-/, cellspacing: /^border-spacing$/, bordercolor: /^border-/, rules: /^border-/, frame: /^border-/, type: /^list-style-type$/, text: /^color$/, link: /^color$/,
    marginwidth: /^margin-/, marginheight: /^margin-/, leftmargin: /^margin-/, topmargin: /^margin-/, wrap: /^(?:white-space|overflow-wrap)$/, transform: /^transform$/, popover: /./,
  };
  var hinted = Object.create(null);
  var hintOf = function (el, prop) {
    if (prop === 'display' && el.getAttribute('hidden') !== null) return el.getAttribute('hidden').toLowerCase() === 'until-found' ? DUNNO : [0, 0, 'none', null, '', prop];
    if (prop === 'direction') { var dir = (el.getAttribute('dir') || '').toLowerCase(); if (dir === 'ltr' || dir === 'rtl') return [0, 0, dir, null, '', prop]; }
    var drawn = el.namespaceURI !== HTML_NS;
    // A drawing's attributes are its style, of the least weight: fill="red".
    if (drawn && prop !== 'transform' && el.getAttribute(prop) !== null) {
      var text = el.getAttribute(prop);
      if (prop === 'font-size' && /^[\d.]+$/.test(text)) text += 'px';
      var said = ask('inline', prop + ':' + text)[prop];
      return said ? [0, 0, said[0], said[1], said[2], said[3]] : DUNNO;
    }
    var hints = hinted[prop] || (hinted[prop] = Object.keys(HINTS).filter(function (name) { return HINTS[name].test(prop); }));
    for (var i = 0; i < hints.length; i++) if (el.getAttribute(hints[i]) !== null) return DUNNO;
    if (/^(?:padding|border)-/.test(prop) && /^t[dh]$/.test(el.localName)) {
      for (var up = el.parentNode; up && up.nodeType === 1; up = up.parentNode) if (up.localName === 'table') { if (['cellpadding', 'border', 'rules', 'frame'].some(function (one) { return up.getAttribute(one) !== null; })) return DUNNO; break; }
    }
    return null;
  };
  // What comes after every sheet of the page's, and before the browser's own.
  var beforeBrowser = function (el, prop, part) {
    var from = function (host, key, sure) {
      var scope = host.shadowRoot && scopeOf(host.shadowRoot);
      if (!scope) return null;
      if (scope.unknown || scope.given) return DUNNO;
      var list = listOf(scope, prop, [key], part);
      for (var i = 0; i < list.length; i++) {
        var fit = fits(el, list[i][0]);
        if (fit) return !sure || fit === 2 || list[i][1] & 1 ? DUNNO : list[i];
      }
      return null;
    };
    return (el.shadowRoot && from(el, ':host', true)) || (el.parentNode && el.parentNode.shadowRoot && from(el.parentNode, '::slotted', false)) || (part ? null : hintOf(el, prop));
  };
  var chosen = function (el, prop, part, browsers) {
    var inline = part || browsers ? null : inlineOf(el)[prop] || null;
    if (inline && inline[1] & 4) return inline;
    var root = rootOf(el);
    var scope = scopeOf(root);
    if (scope.unknown || scope.given) return inline || DUNNO;
    if (root !== doc && el.getAttribute('part') !== null && listOf(scopeOf(doc), prop, ['::part'], part).length) return DUNNO;
    var may = null;
    var asked = browsers;
    var end = function (one) {
      for (var i = 0; may && i < may.length; i++) if (!one || !alike(may[i], one)) return DUNNO;
      return one;
    };
    var list = listOf(scope, prop, keysOf(el), part);
    for (var i = 0; i < list.length; i++) {
      var one = list[i];
      var flags = one[1];
      if (inline && !(flags & 4)) return end(inline);
      if ((flags & 6) === 2 && !asked) {
        asked = true;
        var hint = beforeBrowser(el, prop, part);
        if (hint) return end(hint);
      } else if (browsers && !(flags & 2)) continue;
      var fit = fits(el, one[0]);
      if (!fit) continue;
      if (fit === 1 && !(flags & 1)) return end(one);
      (may || (may = [])).push(one);
    }
    return end(inline || (asked ? null : beforeBrowser(el, prop, part)));
  };

  // ---- What it comes to ----
  // A text for a value; null for one that is not known; undefined for a custom property that is not there.
  var valueOf = function (el, prop, part) {
    if (part) return worked(el, prop, part, chosen(el, prop, part, false));
    var vals = stateOf(el).vals;
    if (prop in vals) return vals[prop];
    // Asked for by itself, on the way: not known.
    vals[prop] = null;
    return vals[prop] = worked(el, prop, '', chosen(el, prop, '', false));
  };
  var number = function (value) { return value === null || value === undefined ? null : parseFloat(value); };
  var size = function (el) { return el ? number(valueOf(el, 'font-size', '')) : 16; };
  var colorOf = function (el, part) { return valueOf(el, 'color', part); };
  // Whether lines run as they do by themselves, from the left and downwards: margin-inline-start is then the left one.
  var flows = function (el) { return valueOf(el, 'direction', '') === 'ltr' && valueOf(el, 'writing-mode', '') === 'horizontal-tb'; };
  // Whether an element's font is the one of even widths and nothing else, which a browser makes smaller.
  var evenly = function (el) { if (!el) return false; var name = valueOf(el, 'font-family', ''); return name === null ? null : name === 'monospace'; };

  // var(--name, otherwise): undefined where it comes to nothing.
  var filled = function (el, text, part) {
    for (var turns = 0; turns < 200 && text.length < 200000; turns++) {
      var at = text.search(/\bvar\(/i);
      if (at < 0) return text;
      var depth = 0;
      var end = at + 3;
      for (; end < text.length; end++) { var c = text.charAt(end); if (c === '(') depth++; else if (c === ')' && --depth === 0) break; }
      var inside = text.slice(at + 4, end);
      var comma = inside.indexOf(',');
      var got = valueOf(el, (comma < 0 ? inside : inside.slice(0, comma)).trim(), part);
      if (got === null) return null;
      if (got === undefined) { if (comma < 0) return undefined; got = inside.slice(comma + 1).trim(); }
      // What is beside it stays apart from it.
      text = text.slice(0, at) + (at > 0 && /[-\w%]$/.test(text.slice(0, at)) ? ' ' : '') + got + (/^[-\w%]/.test(text.slice(end + 1)) ? ' ' : '') + text.slice(end + 1);
    }
    return null;
  };
  var WORDS = { inherit: 1, initial: 1, unset: 1, revert: 1, 'revert-layer': 1 };
  var workedOut = Object.create(null);
  var workedCount = 0;
  // A text with what the element has put to it: its value, null, or a word of CSS's as { word }.
  var made = function (el, prop, part, one) {
    var text = one[3];
    var needs = one[4];
    var name = one[5];
    if (needs === 'k') return { word: text };
    var up = part ? el : above(el);
    var ctx = {};
    if (needs === '$') {
      text = filled(el, text, part);
      if (text === null) return null;
      if (text === undefined) return { word: 'unset' };
      text = text.trim();
      if (WORDS[text.toLowerCase()]) return { word: text.toLowerCase() };
      if (prop.slice(0, 2) === '--') return text;
      needs = '';
    }
    for (var turns = 0; turns < 4; turns++) {
      if (/f/.test(needs) && !flows(el)) return null;
      if (/e/.test(needs) && (ctx.e = prop === 'font-size' ? size(up) : number(valueOf(el, 'font-size', part))) === null) return null;
      if (/r/.test(needs) && (ctx.r = el === html && prop === 'font-size' ? 16 : size(html)) === null) return null;
      if (/w/.test(needs) && (ctx.w = up ? number(valueOf(up, 'font-weight', '')) : 400) === null) return null;
      if (/c/.test(needs) && (ctx.c = prop === 'color' ? (up ? colorOf(up, '') : null) : colorOf(el, part)) === null) return null;
      var key = [heard.version, name, prop, text, ctx.e, ctx.r, ctx.w, ctx.c].join('|');
      var got = workedOut[key];
      if (got === undefined) {
        if (++workedCount > 5000) { workedOut = Object.create(null); workedCount = 0; }
        got = workedOut[key] = ask('value', name, prop, text, ctx);
      }
      if (!Array.isArray(got)) return got === false ? { word: 'unset' } : got;
      if (got[0] === 'k') return { word: got[1] };
      if (got[0] === 'f') return flows(el) ? got[1] : null;
      if (got[1] === needs) return null;
      needs = got[1]; text = got[2]; name = got[3];
    }
    return null;
  };
  var SIDE = /(?:top|bottom)-(?:left|right)|top|right|bottom|left/;
  var SIDES = ['top', 'right', 'bottom', 'left'];
  var CORNERS = ['top-left', 'top-right', 'bottom-right', 'bottom-left'];
  var SIDED = /^(?:(?:margin|padding|border)-)?(?:top|right|bottom|left)(?:-(?:width|style|color))?$|^border-\w+-\w+-(radius)$/;
  var worked = function (el, prop, part, one) {
    var about = aboutOf(scopeOf(rootOf(el)), prop);
    var value;
    var word = null;
    if (!one) word = 'unset';
    else if (one[4] === 'x') return null;
    else {
      value = one[2] === null || one[4] === '$' ? made(el, prop, part, one) : one[4] === 'f' && !flows(el) ? null : one[2];
      if (value === null) return null;
      if (typeof value === 'object') { word = value.word; value = null; }
      // The colour of the text said as the colour of the text is the one around it.
      else if (prop === 'color' && value === 'currentcolor') word = 'inherit';
    }
    // Lines that run another way: a rule for where they begin is for a side that is not this one's name.
    var side = SIDED.exec(prop);
    if (side && !flows(el)) {
      for (var s = 0; s < 4; s++) {
        var by = chosen(el, prop.replace(SIDE, (side[1] ? CORNERS : SIDES)[s]), part, false);
        if (by && by[4] === 'f') return null;
      }
    }
    if (word === 'revert') return worked(el, prop, part, chosen(el, prop, part, true));
    if (word === 'revert-layer') return null;
    var up = part ? el : above(el);
    var taken = word === 'inherit' || (word === 'unset' && about.h);
    if (taken && up) value = valueOf(up, prop, '');
    else if (word) value = about.i === null ? (prop.slice(0, 2) === '--' ? undefined : null) : about.i;
    if (prop === 'font-size' && value !== null) {
      var even = evenly(el);
      if (even === null || (one && one[4] === 'm' && even)) return null;
      // Smaller where it comes to be of even widths, by a rule that goes by how its size was said.
      if (even !== evenly(up) && (!one || !/^[\d.]+(?:px|rem|pt)$/.test(one[3] || one[2]) || word)) return null;
    }
    return about.m && value !== null && animated(el, prop, part) ? null : value;
  };

  // ---- Animations ----
  // Of a property with one, the value is the page's to know: while it runs, and after it where it
  // is to stay as it ended. A transition ends at what is worked out here, and is answered so from
  // its beginning: an app reckons with what it reads, and has nothing to reckon with in ''.
  var animated = function (el, prop, part) {
    var names = valueOf(el, 'animation-name', part);
    if (names !== 'none') {
      var scope = scopeOf(rootOf(el));
      var from = root(scope);
      var through = scope.about['@' + names];
      if (!through) {
        through = scope.about['@' + names] = Object.create(null);
        from.forEach(function (id) { ask('frames', id, names === null ? null : names.split(', ')).forEach(function (one) { through[one] = true; }); });
      }
      if (through[prop]) return true;
    }
    if (part || typeof el.getAnimations !== 'function') return false;
    var state = stateOf(el);
    if (!state.moves) {
      state.moves = Object.create(null);
      el.getAnimations().forEach(function (one) {
        var list = one.effect.getKeyframes();
        (Array.isArray(list) ? list : [list]).forEach(function (frame) {
          Object.keys(frame || {}).forEach(function (key) { var name = nameOf(dashed(key)); if (name) (name.s || [name.p]).forEach(function (one) { state.moves[one] = true; }); });
        });
      });
    }
    return !!state.moves[prop];
  };
  var root = function (scope) { return scope.root === doc ? [scope.id] : [scope.id, scopeOf(doc).id]; };

  // ---- As the app reads it ----
  var BLOCKS = { inline: 'block', 'inline-block': 'block', 'inline-flex': 'flex', 'inline-grid': 'grid', 'inline-table': 'table', 'table-cell': 'block', 'table-row': 'block', 'table-caption': 'block', 'table-row-group': 'block', 'table-header-group': 'block', 'table-footer-group': 'block', 'table-column': 'block', 'table-column-group': 'block' };
  // What lays an element out: what it is in, past what has no box of its own.
  var layoutOf = function (el, part) {
    for (var up = part ? el : above(el); up; up = above(up)) {
      var display = seen(up, 'display', '');
      if (display !== 'contents') return { el: up, display: display };
    }
    return { el: null, display: 'block' };
  };
  var placed = function (el, part) { var position = valueOf(el, 'position', part); return position === null ? null : position === 'absolute' || position === 'fixed'; };
  // Whether an element has a box: null where that is not known.
  var REPLACED = /^(?:img|video|canvas|iframe|embed|object|audio|input|textarea|select|button|svg|meter|progress)$/;
  var boxed = function (el) {
    var state = stateOf(el);
    if (state.box !== undefined) return state.box;
    var box = true;
    var display = seen(el, 'display', '');
    var up = above(el);
    if (display === null) box = null;
    else if (display === 'none') box = false;
    else if (up) {
      var tag = up.localName;
      if (up.shadowRoot && el.parentNode === up) box = false;
      else if (/^(?:canvas|video|audio|object|select|iframe|datalist|math)$/.test(tag) || up.namespaceURI !== HTML_NS || (tag === 'details' && up.getAttribute('open') === null) || valueOf(up, 'content-visibility', '') !== 'visible') box = null;
      var around = boxed(up);
      if (around === false) box = false;
      else if (around === null) box = null;
    }
    return state.box = box;
  };
  // Its own (what is in one of display: contents has its), or of its ::before or ::after, which has one where it has a content.
  var boxOf = function (el, part) {
    var display = seen(el, 'display', part);
    if (display === 'contents') return false;
    if (!part) return boxed(el);
    var content = valueOf(el, 'content', part);
    return boxed(el) === false || content === 'normal' || content === 'none' || display === 'none' ? false : boxed(el) === null || content === null || display === null ? null : true;
  };
  var pixels = function (value) { return typeof value === 'string' && /^-?[\d.]+(?:e[-+]?\d+)?px$/.test(value) ? parseFloat(value) : null; };
  var written = function (n) { n = Number(Math.fround(n).toPrecision(6)); return (n === 0 ? 0 : n) + 'px'; };
  // A width or a height as it is laid out: only what is said in px, and nothing changes.
  var laidOut = function (el, prop, value, part) {
    var box = boxOf(el, part);
    if (box === false) return value;
    var display = seen(el, 'display', part);
    if (box === null || display === null) return null;
    if (display === 'contents') return value;
    var tag = plainTag(el);
    if (!tag && el.localName !== 'svg') return null;
    if (display === 'inline' && !REPLACED.test(el.localName)) return value;
    var wide = prop === 'width';
    var n = pixels(value);
    if (n === null || /table|ruby|^-/.test(display) || /^(?:table|t[rdh]|thead|tbody|tfoot|col|colgroup|fieldset|legend|hr)$/.test(tag)) return null;
    var least = seen(el, 'min-' + prop, part);
    var top = valueOf(el, 'max-' + prop, part);
    if (top !== 'none') { if (pixels(top) === null) return null; n = Math.min(n, pixels(top)); }
    if (least !== 'auto') { if (pixels(least) === null) return null; n = Math.max(n, pixels(least)); }
    var free = placed(el, part);
    if (free === null) return null;
    if (!free) {
      var by = layoutOf(el, part);
      if (by.display === null) return null;
      if (/flex$/.test(by.display)) {
        var way = valueOf(by.el, 'flex-direction', '');
        if (way === null) return null;
        // What it is along the line may be more, or less, by how much room there is.
        if ((way.indexOf('row') === 0) === wide && !(valueOf(el, 'flex-grow', part) === '0' && valueOf(el, 'flex-shrink', part) === '0' && valueOf(el, 'flex-basis', part) === 'auto')) return null;
      }
    }
    var ends = wide ? ['left', 'right'] : ['top', 'bottom'];
    var sizing = valueOf(el, 'box-sizing', part);
    if (sizing === null) return null;
    if (sizing === 'border-box') {
      var around = 0;
      for (var i = 0; i < 2; i++) {
        var inner = pixels(valueOf(el, 'padding-' + ends[i], part));
        var line = pixels(seen(el, 'border-' + ends[i] + '-width', part));
        if (inner === null || line === null) return null;
        around += inner + line;
      }
      n = Math.max(n, around);
    } else {
      // A scrollbar takes its room from the inside.
      var over = seen(el, wide ? 'overflow-y' : 'overflow-x', part);
      if (over !== 'visible' && over !== 'hidden' && over !== 'clip') return null;
    }
    return written(Math.trunc(n * 64) / 64);
  };
  var OPPOSITE = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' };
  // One property as a browser says it: null where that is not known.
  var seen = function (el, prop, part) {
    var out = part ? null : stateOf(el).out;
    if (out && prop in out) return out[prop];
    var value = said(el, prop, part);
    if (out) out[prop] = value;
    return value;
  };
  var said = function (el, prop, part) {
    var value = valueOf(el, prop, part);
    if (value === null) return null;
    if (value === 'currentcolor') return colorOf(el, part);
    switch (prop) {
      case 'display':
        if (!BLOCKS[value]) return value;
        var out = placed(el, part);
        var float = valueOf(el, 'float', part);
        if (out === true || (el === html && !part) || (float !== null && float !== 'none')) return BLOCKS[value];
        if (out === null || float === null) return null;
        var by = layoutOf(el, part).display;
        return by === null ? null : /(?:flex|grid)$/.test(by) ? BLOCKS[value] : value;
      case 'float':
        return value === 'none' ? value : placed(el, part) === null ? null : placed(el, part) ? 'none' : value;
      case 'overflow-x': case 'overflow-y':
        var other = valueOf(el, prop === 'overflow-x' ? 'overflow-y' : 'overflow-x', part);
        if (value !== 'visible' && value !== 'clip') return value;
        return other === null ? null : other === 'visible' || other === 'clip' ? value : value === 'visible' ? 'auto' : 'hidden';
      case 'border-top-width': case 'border-right-width': case 'border-bottom-width': case 'border-left-width':
        var line = valueOf(el, prop.replace('width', 'style'), part);
        return line === null ? null : line === 'none' || line === 'hidden' ? '0px' : value;
      case 'outline-width':
        // Of an outline that is not drawn, one version of a browser says nought and the next how wide it would be.
        return /^(?:none|hidden)$/.test(valueOf(el, 'outline-style', part) || 'none') ? null : value;
      case 'line-height':
        if (!/^[\d.]+$/.test(value)) return value;
        var letters = number(valueOf(el, 'font-size', part));
        return letters === null ? null : written(Number(value) * letters);
      case 'min-width': case 'min-height':
        if (value !== 'auto') return value;
        var lays = layoutOf(el, part).display;
        var has = boxOf(el, part);
        if (lays === null || has === null) return null;
        if (!has || !/(?:flex|grid)$/.test(lays)) return '0px';
        // One placed by itself is no part of the row.
        return placed(el, part) === null ? null : placed(el, part) ? '0px' : 'auto';
      case 'width': case 'height': return laidOut(el, prop, value, part);
      // Nothing that is not laid out is turned.
      case 'transform': return value === 'none' ? value : boxOf(el, part) === null ? null : boxOf(el, part) ? value : 'none';
      case 'margin-top': case 'margin-right': case 'margin-bottom': case 'margin-left':
      case 'padding-top': case 'padding-right': case 'padding-bottom': case 'padding-left':
        return pixels(value) !== null || boxed(el) === false ? value : null;
      case 'top': case 'right': case 'bottom': case 'left':
        if (pixels(value) !== null || boxed(el) === false) return value;
        var position = valueOf(el, 'position', part);
        if (position === 'static') return value;
        if (position !== 'relative' || value !== 'auto') return null;
        var across = valueOf(el, OPPOSITE[prop], part);
        return across === 'auto' ? '0px' : pixels(across) === null ? null : written(-pixels(across));
      case 'grid-template-columns': case 'grid-template-rows':
        var grid = seen(el, 'display', part);
        return grid === null || /grid$/.test(grid) ? null : value;
      case 'content': return part === 'before' || part === 'after' ? (value === 'normal' ? 'none' : value) : value;
      default: return value;
    }
  };
  var named = Object.create(null);
  var nameOf = function (name) { return name in named ? named[name] : named[name] = ask('name', name); };
  var asked = function (el, name, part) {
    if (part !== '' && part !== 'before' && part !== 'after') return '';
    var prop = String(name).trim();
    var custom = prop.slice(0, 2) === '--';
    var of = custom ? { p: prop } : nameOf(prop.toLowerCase());
    // What is in no document has no style.
    if (!of || !el.isConnected || (of.f && !flows(el))) return '';
    if (custom) return aboutOf(scopeOf(rootOf(el)), prop).t ? '' : valueOf(el, prop, part) || '';
    if (of.p) return seen(el, of.p, part) || '';
    var parts = [];
    for (var i = 0; i < of.s.length; i++) { var one = seen(el, of.s[i], part); if (!one) return ''; parts.push(one); }
    return ask('join', of.j, parts) || '';
  };
  var dashed = function (name) { return name === 'cssFloat' ? 'float' : name.replace(/[A-Z]/g, function (c) { return '-' + c.toLowerCase(); }).replace(/^(webkit|moz|ms)-/, '-$1-'); };
  var kept = new WeakMap();
  var all = null;
  var names = function () { return all || (all = ask('names')); };
  g.getComputedStyle = function getComputedStyle(el, pseudo) {
    if (!el || el.nodeType !== 1) throw new TypeError("Failed to execute 'getComputedStyle' on 'Window': parameter 1 is not of type 'Element'.");
    var part = pseudo ? (/^::?([-\w]+)/.exec(String(pseudo)) || ['', ''])[1].toLowerCase() : '';
    var style = part ? null : kept.get(el);
    if (style) return style;
    var refuse = function (what) { return function () { throw x.failure("Failed to execute '" + what + "' on 'CSSStyleDeclaration': These styles are computed, and therefore the properties are read-only.", 'NoModificationAllowedError'); }; };
    var methods = {
      getPropertyValue: function (name) { return asked(el, name, part); },
      getPropertyPriority: function () { return ''; },
      setProperty: refuse('setProperty'), removeProperty: refuse('removeProperty'),
      item: function (at) { return names()[at] || ''; },
    };
    // As it is at each reading.
    style = new Proxy({}, {
      get: function (target, key) {
        if (key === Symbol.iterator) return function () { return names()[Symbol.iterator](); };
        if (typeof key !== 'string') return undefined;
        if (Object.prototype.hasOwnProperty.call(methods, key)) return methods[key];
        if (key === 'length') return names().length;
        if (key === 'cssText') return '';
        if (key === 'parentRule') return null;
        return /^\d+$/.test(key) ? methods.item(Number(key)) : asked(el, dashed(key), part);
      },
      has: function (target, key) { return typeof key === 'string' && (Object.prototype.hasOwnProperty.call(methods, key) || nameOf(dashed(key)) !== null); },
      set: function () { return true; },
    });
    if (!part) kept.set(el, style);
    return style;
  };
})();
`;

const GROUPS: Record<WebExtra, string> = {
  locale: INTL_SOURCE, clipboard: CLIPBOARD_SOURCE, popover: POPOVER_SOURCE,
  table: TABLE, fields: FIELDS, document: DOCUMENT, css: CSS, performance: PERFORMANCE, text: TEXT, response: RESPONSE,
  streams: STREAMS, channel: CHANNEL, range: RANGE, path: CANVAS_PATHS_SOURCE, xml: XML, styles: STYLES,
  pointer: POINTER_LOCK_SOURCE, gamepad: GAMEPADS_SOURCE, media: MEDIA_SOURCE, player: PLAYER_SOURCE, sound: SOUND_SOURCE, samples: SAMPLES_SOURCE,
};
/** What a Worker of the app's has a use for: it has no document, and hears no channel of the page's. */
const FOR_WORKERS: ReadonlySet<WebExtra> = new Set<WebExtra>(['locale', 'performance', 'text', 'response', 'streams']);

/** The program of the groups named, for the app's page or for a Worker of its. */
export function webExtrasSource(names: readonly WebExtra[], forWorker = false): string {
  const wanted = forWorker ? names.filter((name) => FOR_WORKERS.has(name)) : names;
  return wanted.length === 0 ? '' : [EXTRAS_SHARED, ...wanted.map((name) => GROUPS[name])].join('\n');
}
