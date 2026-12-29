/**
 * `navigator.clipboard` and `document.execCommand('copy')`, for an app that names either.
 *
 * A Copy button copies the way a page's does. The page the app is in does it (the same way
 * `softn.device.clipboardWrite()` always did), and only for a click or a key pressed inside the
 * app: asked at any other time it is refused, as a browser refuses a page. What is on the
 * clipboard is never read: an app would learn what the person copied from elsewhere.
 */
export const CLIPBOARD_SOURCE = String.raw`
(function () {
  var g = globalThis;
  var x = g.__softnExtra;
  var doc = g.document;
  var bridge = typeof host !== 'undefined' ? host : null;
  if (!bridge || !g.navigator) return;

  function refused(message) { return x.failure(message, 'NotAllowedError'); }
  function put(text) {
    return new Promise(function (resolve, reject) {
      bridge.call('device.call', ['device', 'clipboardWrite', JSON.stringify({ text: text })], function (reply) {
        if (reply && !reply.error && reply.result && reply.result.ok) resolve(undefined);
        else reject(refused(reply && reply.error ? String(reply.error) : 'This page may not write to the clipboard.'));
      });
    });
  }

  var kept = new WeakMap();
  var Item = function ClipboardItem(items, options) {
    if (!new.target) throw new TypeError("Failed to construct 'ClipboardItem': Please use the 'new' operator");
    var types = items !== null && typeof items === 'object' ? Object.keys(items) : [];
    if (types.length === 0) throw new TypeError("Failed to construct 'ClipboardItem': Empty dictionary argument");
    kept.set(this, items);
    this.types = Object.freeze(types);
    this.presentationStyle = options && options.presentationStyle ? String(options.presentationStyle) : 'unspecified';
  };
  Item.prototype.getType = function (type) {
    var items = kept.get(this);
    if (!Object.prototype.hasOwnProperty.call(items, type)) return Promise.reject(x.failure("Failed to execute 'getType' on 'ClipboardItem': The type was not found", 'NotFoundError'));
    return Promise.resolve(items[type]).then(function (value) { return typeof value === 'string' ? new g.Blob([value], { type: type }) : value; });
  };
  Item.supports = function (type) { return type === 'text/plain' || type === 'text/html'; };
  x.define('ClipboardItem', Item);

  var clipboard = {
    writeText: function (text) {
      if (arguments.length === 0) return Promise.reject(new TypeError("Failed to execute 'writeText' on 'Clipboard': 1 argument required, but only 0 present."));
      return put(String(text));
    },
    write: function (items) {
      var item = items && items[0];
      if (!(item instanceof g.ClipboardItem)) return Promise.reject(new TypeError("Failed to execute 'write' on 'Clipboard': The provided value is not a ClipboardItem."));
      var plain = item.types.indexOf('text/plain') >= 0;
      if (!plain && item.types.indexOf('text/html') < 0) return Promise.reject(refused('Only text is copied from an app here.'));
      return item.getType(plain ? 'text/plain' : 'text/html').then(function (blob) { return blob.text(); }).then(function (text) {
        if (plain) return put(text);
        // Written as HTML alone: the words of it.
        var held = doc.createElement('template');
        held.innerHTML = text;
        return put(held.content.textContent);
      });
    },
    readText: function () { return Promise.reject(refused('An app here cannot read the clipboard: let the person paste into a field.')); },
    read: function () { return Promise.reject(refused('An app here cannot read the clipboard: let the person paste into a field.')); },
    addEventListener: function () {},
    removeEventListener: function () {},
  };
  // (The engine's own, where it has one, refuses every call.)
  try { Object.defineProperty(g.navigator, 'clipboard', { value: clipboard, enumerable: true, configurable: true }); } catch (e) { try { g.navigator.clipboard = clipboard; } catch (e2) {} }

  // ---- execCommand('copy'), as older pages and libraries copy --------------------
  if (!doc || g.__softnWorkerSpec) return;
  // Whether a click or a key is being answered: a browser's own answer is false at any other time.
  var pressed = 0;
  ['click', 'keydown', 'pointerup'].forEach(function (type) { doc.addEventListener(type, function () { pressed = Date.now(); }, true); });
  // What was selected last by the code: a field's text, or the text of a range.
  var chosen = null;
  [g.HTMLInputElement, g.HTMLTextAreaElement].forEach(function (Field) {
    if (!Field) return;
    var proto = Field.prototype;
    ['select', 'setSelectionRange'].forEach(function (name) {
      var plain = proto[name];
      proto[name] = function (start, end) {
        chosen = { field: this, from: name === 'select' ? 0 : Number(start) || 0, to: name === 'select' ? Infinity : Number(end) || 0 };
        return plain ? plain.apply(this, arguments) : undefined;
      };
    });
  });
  var selection = typeof g.getSelection === 'function' ? g.getSelection() : null;
  if (selection) {
    var over = function (name, read) {
      var plain = selection[name];
      selection[name] = function (what) { chosen = read(what); return typeof plain === 'function' ? plain.apply(selection, arguments) : undefined; };
    };
    over('addRange', function (range) { return { text: function () { return String(range); } }; });
    over('selectAllChildren', function (node) { return { text: function () { return node ? node.textContent : ''; } }; });
    over('removeAllRanges', function () { return null; });
    over('empty', function () { return null; });
  }
  function selected() {
    var active = doc.activeElement;
    if (chosen && chosen.text) return chosen.text();
    var field = chosen ? chosen.field : active;
    if (!field || typeof field.value !== 'string' || field.type === 'password') return '';
    if (chosen) return field.value.slice(chosen.from, chosen.to);
    return typeof field.selectionStart === 'number' ? field.value.slice(field.selectionStart, field.selectionEnd) : '';
  }
  var plainCommand = doc.execCommand;
  doc.constructor.prototype.execCommand = function (command) {
    var name = String(command).toLowerCase();
    if (name !== 'copy' && name !== 'cut') return typeof plainCommand === 'function' ? plainCommand.apply(doc, arguments) : false;
    if (Date.now() - pressed > 1000) return false;
    // The app may put its own text on it, in the event (copy-to-clipboard does).
    var data = Object.create(null);
    var event = new g.ClipboardEvent(name, { bubbles: true, cancelable: true });
    var types = function () { return Object.keys(data); };
    try {
      Object.defineProperty(event, 'clipboardData', { value: {
        setData: function (type, text) { data[String(type).toLowerCase() === 'text' ? 'text/plain' : String(type).toLowerCase()] = String(text); },
        getData: function (type) { return data[String(type).toLowerCase() === 'text' ? 'text/plain' : String(type).toLowerCase()] || ''; },
        clearData: function (type) { if (type === undefined) data = Object.create(null); else delete data[String(type).toLowerCase()]; },
        get types() { return types(); }, items: [], files: [],
      } });
    } catch (e) {}
    var text = selected();
    (doc.activeElement || doc.body || doc).dispatchEvent(event);
    if (event.defaultPrevented) text = data['text/plain'] || '';
    else if (name === 'cut' && chosen && chosen.field) {
      var field = chosen.field;
      field.value = field.value.slice(0, chosen.from) + field.value.slice(Math.min(field.value.length, chosen.to));
    }
    if (text === '') return false;
    put(text).then(undefined, function (error) { g.console.warn('[SoftN] Not copied: ' + error.message); });
    return true;
  };
  var supported = doc.queryCommandSupported;
  doc.constructor.prototype.queryCommandSupported = function (command) { return /^(?:copy|cut)$/i.test(String(command)) || (typeof supported === 'function' && !!supported.call(doc, command)); };
})();
`;
