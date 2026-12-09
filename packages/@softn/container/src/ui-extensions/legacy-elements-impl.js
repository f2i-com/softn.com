// Ported zero-React SoftN v1 UI Extension Custom Elements (lazy-loaded on demand).
/**
 * Tile-aligned overscan, screen-density sampling, and bounded backing-store budget
 * for large tilemaps (`<TileMap viewport={true} />`).
 */
const MAX_TILEMAP_DIM = 4096;
const MAX_TILEMAP_TILES_PER_PAINT = 262_144;
const MAX_TILEMAP_CANVAS_SIDE = 4096;
const MAX_TILEMAP_ATLAS_SIDE = 4096;

function computeTileWindow(rect, clip, width, height, tileSize, dpr) {
  if (!(rect.width > 0 && rect.height > 0 && width > 0 && height > 0 && tileSize > 0)) return null;
  const safeW = Math.min(Math.floor(width), MAX_TILEMAP_DIM);
  const safeH = Math.min(Math.floor(height), MAX_TILEMAP_DIM);
  if (safeW <= 0 || safeH <= 0) return null;
  const left = Math.max(rect.left, clip.left);
  const top = Math.max(rect.top, clip.top);
  const right = Math.min(rect.left + rect.width, clip.right);
  const bottom = Math.min(rect.top + rect.height, clip.bottom);
  if (right <= left || bottom <= top) return null;
  const tx = rect.width / safeW;
  const ty = rect.height / safeH;
  const margin = 96;
  const block = 4;
  const x0 = Math.max(0, Math.floor((left - rect.left - margin) / tx / block) * block);
  const y0 = Math.max(0, Math.floor((top - rect.top - margin) / ty / block) * block);
  let x1 = Math.min(safeW, Math.ceil((right - rect.left + margin) / tx / block) * block);
  let y1 = Math.min(safeH, Math.ceil((bottom - rect.top + margin) / ty / block) * block);
  let cols = x1 - x0;
  let rows = y1 - y0;
  if (cols <= 0 || rows <= 0) return null;
  if (cols > MAX_TILEMAP_CANVAS_SIDE) { cols = MAX_TILEMAP_CANVAS_SIDE; x1 = x0 + cols; }
  if (rows > MAX_TILEMAP_CANVAS_SIDE) { rows = MAX_TILEMAP_CANVAS_SIDE; y1 = y0 + rows; }
  if (cols * rows > MAX_TILEMAP_TILES_PER_PAINT) {
    rows = Math.max(1, Math.floor(MAX_TILEMAP_TILES_PER_PAINT / cols));
    y1 = x1 > x0 ? y0 + rows : y0;
  }
  const density = Math.min(2, Math.max(1, Number.isFinite(dpr) ? dpr : 1));
  const pixels = Math.max(
    1,
    Math.min(
      tileSize,
      Math.ceil(Math.max(tx, ty) * density),
      Math.floor(Math.sqrt(8_000_000 / (cols * rows))),
      Math.floor(MAX_TILEMAP_CANVAS_SIDE / cols),
      Math.floor(MAX_TILEMAP_CANVAS_SIDE / rows),
    ),
  );
  return { x0, y0, x1, y1, pixels };
}

/**
 * Hardware-friendly 2D Canvas TileMap Custom Element (`<softn-tilemap>`).
 * Supports both full-canvas (`viewport: false`) and viewport-clipped (`viewport: true`)
 * rendering with one-time vector/SVG tileset atlas rasterization and `@visibleRangeChange`.
 */
class SoftNTileMapElement extends HTMLElement {
  static get observedAttributes() {
    return ['data-tilemap'];
  }
  constructor() {
    super();
    this._root = this.attachShadow({ mode: 'closed' });
    this._style = document.createElement('style');
    this._style.textContent = ':host{display:block;position:relative;overflow:visible}canvas{display:block}';
    this._canvas = document.createElement('canvas');
    this._canvas.width = 1;
    this._canvas.height = 1;
    this._canvas.style.cssText = 'display:block;image-rendering:pixelated;';
    this._root.append(this._style, this._canvas);
    this._cfg = null;
    this._imgSrc = null;
    this._atlas = null;
    this._loadSeq = 0;
    this._dirty = true;
    this._lastWindow = '';
    this._lastRange = '';
    this._raf = 0;
    this._remaining = 0;
    this._prevRect = '';
    this._stable = 0;
    this._disposed = false;
    this._ancestors = [];
    this._ro = null;
    this._mo = null;
    this._onWinSchedule = () => this._schedule();
  }
  connectedCallback() {
    this._disposed = false;
    this._attachObservers();
    // Re-walk ancestors after the current DomOp batch finishes bottom-up attachment
    queueMicrotask(() => {
      if (!this._disposed && this.isConnected) {
        this._attachObservers();
        this._schedule();
      }
    });
    this._parseAndSync();
  }
  disconnectedCallback() {
    this._disposed = true;
    if (this._raf) { cancelAnimationFrame(this._raf); this._raf = 0; }
    this._detachObservers();
  }
  attributeChangedCallback() {
    this._parseAndSync();
  }
  _attachObservers() {
    this._detachObservers();
    const list = [];
    const root = this.getRootNode && this.getRootNode();
    let p = this.parentElement;
    // Stay strictly within the container's closed ShadowRoot; never traverse out across root.host
    // into the embedding page's DOM.
    while (p && p !== root) {
      list.push(p);
      p = p.parentElement;
    }
    this._ancestors = list;
    if (typeof ResizeObserver === 'function') {
      this._ro = new ResizeObserver(this._onWinSchedule);
      this._ro.observe(this);
      for (const anc of list) this._ro.observe(anc);
    }
    if (typeof MutationObserver === 'function') {
      this._mo = new MutationObserver(this._onWinSchedule);
      // Observe local-shadow ancestors for style/class changes (e.g. world pan/zoom transform)
      let cur = this.parentElement;
      while (cur) {
        this._mo.observe(cur, { attributes: true, attributeFilter: ['style', 'class'] });
        cur = cur.parentElement;
      }
    }
    window.addEventListener('resize', this._onWinSchedule);
    window.addEventListener('scroll', this._onWinSchedule, true);
  }
  _detachObservers() {
    if (this._ro) { this._ro.disconnect(); this._ro = null; }
    if (this._mo) { this._mo.disconnect(); this._mo = null; }
    window.removeEventListener('resize', this._onWinSchedule);
    window.removeEventListener('scroll', this._onWinSchedule, true);
    this._ancestors = [];
  }
  _resolveSrc(raw) {
    const s = String(raw || '').trim();
    if (!s) return null;
    if (/^data:image\/(?:png|jpeg|jpg|gif|webp|avif);/i.test(s)) return s;
    if (/^(?:data:|blob:|https?:|\/\/|javascript:)/i.test(s)) return null;
    const clean = s.replace(/^vfs:/i, '').replace(/^\/+/, '');
    return this._softnResolveVfs ? this._softnResolveVfs(clean) : null;
  }
  _parseAndSync() {
    let cfg = null;
    try { cfg = JSON.parse(this.getAttribute('data-tilemap') || '{}'); } catch { return; }
    this._cfg = cfg;
    this._dirty = true;

    const rawSrc = String(cfg.src || '').trim();
    if (rawSrc !== this._imgSrc) {
      this._atlas = null;
      const seq = ++this._loadSeq;
      const resolvedUrl = this._resolveSrc(rawSrc);
      if (!rawSrc || resolvedUrl) {
        this._imgSrc = rawSrc;
      }
      if (resolvedUrl) {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
          if (this._disposed || seq !== this._loadSeq) return;
          const rawW = img.naturalWidth || img.width;
          const rawH = img.naturalHeight || img.height;
          if (rawW > 0 && rawH > 0) {
            // Rasterize vector/SVG or PNG tileset once onto a bounded offscreen canvas atlas
            const aw = Math.min(rawW, MAX_TILEMAP_ATLAS_SIDE);
            const ah = Math.min(rawH, MAX_TILEMAP_ATLAS_SIDE);
            const atlas = document.createElement('canvas');
            atlas.width = aw;
            atlas.height = ah;
            const actx = atlas.getContext('2d');
            if (actx) {
              actx.drawImage(img, 0, 0, aw, ah, 0, 0, aw, ah);
              this._atlas = atlas;
            } else {
              this._atlas = img;
            }
            this._dirty = true;
            this._schedule();
          }
        };
        img.src = resolvedUrl;
      }
    }
    this._schedule();
  }
  _schedule() {
    if (this._disposed || !this.isConnected) return;
    this._remaining = 16;
    this._stable = 0;
    if (!this._raf) {
      this._raf = requestAnimationFrame(() => this._tick());
    }
  }
  _tick() {
    this._raf = 0;
    if (this._disposed) return;
    this._paint();
    if (this._cfg && this._cfg.viewport && !this._disposed && --this._remaining > 0 && this._stable < 2) {
      this._raf = requestAnimationFrame(() => this._tick());
    }
  }
  _paint() {
    const cfg = this._cfg;
    if (!cfg) return;
    const tileSize = Math.max(8, Number(cfg.tileSize) || 32);
    const scale = Number(cfg.scale) > 0 ? Number(cfg.scale) : 1;
    const cols = Math.max(1, Number(cfg.tilesetColumns) || 8);
    const layers = Array.isArray(cfg.layers) ? cfg.layers : [];
    let mapW = Math.floor(Number(cfg.mapWidth) || 0);
    let mapH = Math.floor(Number(cfg.mapHeight) || 0);
    if (mapW <= 0 || mapH <= 0) {
      for (const layer of layers) {
        const data = Array.isArray(layer) ? layer : (Array.isArray(layer?.data) ? layer.data : null);
        if (!data) continue;
        if (Array.isArray(data[0])) {
          mapH = Math.max(mapH, data.length);
          for (const row of data) if (Array.isArray(row)) mapW = Math.max(mapW, row.length);
        }
      }
    }
    if (mapW <= 0 || mapH <= 0) return;

    if (cfg.viewport) {
      this._paintViewport(cfg, layers, tileSize, cols, mapW, mapH, scale);
    } else {
      this._paintFull(cfg, layers, tileSize, cols, mapW, mapH, scale);
    }
  }
  _paintViewport(cfg, layers, tileSize, cols, mapW, mapH, scale) {
    if (this._ancestors.length < 3 && this.isConnected) {
      this._attachObservers();
    }
    const rect = this.getBoundingClientRect();
    const clip = { left: 0, top: 0, right: window.innerWidth, bottom: window.innerHeight };
    for (const parent of this._ancestors) {
      const css = getComputedStyle(parent);
      const cx = /(hidden|clip|auto|scroll)/.test(css.overflowX);
      const cy = /(hidden|clip|auto|scroll)/.test(css.overflowY);
      if (!cx && !cy) continue;
      const box = parent.getBoundingClientRect();
      if (cx) { clip.left = Math.max(clip.left, box.left); clip.right = Math.min(clip.right, box.right); }
      if (cy) { clip.top = Math.max(clip.top, box.top); clip.bottom = Math.min(clip.bottom, box.bottom); }
    }
    const view = computeTileWindow(rect, clip, mapW, mapH, tileSize, window.devicePixelRatio);
    const rectKey = `${rect.left.toFixed(1)},${rect.top.toFixed(1)},${rect.width.toFixed(1)},${rect.height.toFixed(1)}`;
    this._stable = rectKey === this._prevRect ? this._stable + 1 : 0;
    this._prevRect = rectKey;

    const range = view
      ? { x: view.x0, y: view.y0, width: view.x1 - view.x0, height: view.y1 - view.y0 }
      : { x: 0, y: 0, width: 0, height: 0 };
    const rangeKey = JSON.stringify(range);
    if (rangeKey !== this._lastRange) {
      this._lastRange = rangeKey;
      this.dispatchEvent(new CustomEvent('tilemap-visiblerange', { bubbles: true, composed: true, detail: range }));
    }

    if (!view) {
      if (this._canvas.width !== 1 || this._canvas.height !== 1) {
        this._canvas.width = 1;
        this._canvas.height = 1;
      }
      this._canvas.style.display = 'none';
      this._lastWindow = '';
      this._dirty = true;
      return;
    }

    const winKey = JSON.stringify(view);
    if (!this._dirty && winKey === this._lastWindow) return;
    const atlas = this._atlas;
    if (!atlas) return;
    const ctx = this._canvas.getContext('2d');
    if (!ctx) return;

    const vCols = Math.min(Math.max(0, range.width), MAX_TILEMAP_CANVAS_SIDE);
    const vRows = Math.min(Math.max(0, range.height), MAX_TILEMAP_CANVAS_SIDE);
    const px = Math.max(1, view.pixels);
    const w = Math.min(vCols * px, MAX_TILEMAP_CANVAS_SIDE);
    const h = Math.min(vRows * px, MAX_TILEMAP_CANVAS_SIDE);
    if (w <= 0 || h <= 0) return;
    if (this._canvas.width !== w) this._canvas.width = w;
    if (this._canvas.height !== h) this._canvas.height = h;
    Object.assign(this._canvas.style, {
      position: 'absolute',
      display: 'block',
      pointerEvents: 'none',
      left: `${view.x0 * tileSize * scale}px`,
      top: `${view.y0 * tileSize * scale}px`,
      width: `${vCols * tileSize * scale}px`,
      height: `${vRows * tileSize * scale}px`,
      imageRendering: cfg.smooth ? 'auto' : 'pixelated',
    });
    ctx.imageSmoothingEnabled = !!cfg.smooth;
    ctx.clearRect(0, 0, w, h);

    const safeMapW = Math.min(Math.max(1, Math.floor(mapW)), MAX_TILEMAP_DIM);
    for (const layer of layers) {
      if (layer && layer.visible === false) continue;
      const data = Array.isArray(layer) ? layer : (Array.isArray(layer?.data) ? layer.data : null);
      if (!data || !data.length) continue;
      if (Array.isArray(data[0])) {
        const yEnd = Math.min(view.y1, data.length);
        for (let y = view.y0; y < yEnd; y++) {
          const row = data[y];
          if (!Array.isArray(row)) continue;
          const xEnd = Math.min(view.x1, row.length);
          for (let x = view.x0; x < xEnd; x++) {
            const tile = row[x];
            if (tile == null || tile < 0) continue;
            ctx.drawImage(
              atlas,
              (tile % cols) * tileSize,
              Math.floor(tile / cols) * tileSize,
              tileSize,
              tileSize,
              (x - view.x0) * px,
              (y - view.y0) * px,
              px,
              px,
            );
          }
        }
      } else {
        const yEnd = Math.min(view.y1, Math.ceil(data.length / safeMapW));
        for (let y = view.y0; y < yEnd; y++) {
          const base = y * safeMapW;
          const xEnd = Math.min(view.x1, Math.max(0, data.length - base));
          for (let x = view.x0; x < xEnd; x++) {
            const tile = data[base + x];
            if (tile == null || tile < 0) continue;
            ctx.drawImage(
              atlas,
              (tile % cols) * tileSize,
              Math.floor(tile / cols) * tileSize,
              tileSize,
              tileSize,
              (x - view.x0) * px,
              (y - view.y0) * px,
              px,
              px,
            );
          }
        }
      }
    }
    this._lastWindow = winKey;
    this._dirty = false;
  }
  _paintFull(cfg, layers, tileSize, cols, mapW, mapH, scale) {
    if (!this._dirty) return;
    const rawW = Math.round(mapW * tileSize);
    const rawH = Math.round(mapH * tileSize);
    const maxDim = 8192;
    const down = Math.min(1, maxDim / Math.max(1, rawW, rawH));
    const cw = Math.max(1, Math.round(rawW * down));
    const ch = Math.max(1, Math.round(rawH * down));
    const cellPx = tileSize * down;
    const cssW = Math.round(mapW * tileSize * scale);
    const cssH = Math.round(mapH * tileSize * scale);
    if (this._canvas.width !== cw) this._canvas.width = cw;
    if (this._canvas.height !== ch) this._canvas.height = ch;
    Object.assign(this._canvas.style, {
      position: 'static',
      display: 'block',
      width: `${cssW}px`,
      height: `${cssH}px`,
      imageRendering: cfg.smooth ? 'auto' : 'pixelated',
    });
    const ctx = this._canvas.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingEnabled = !!cfg.smooth;
    ctx.clearRect(0, 0, cw, ch);
    const atlas = this._atlas;
    if (!atlas) return;

    for (const layer of layers) {
      if (layer && layer.visible === false) continue;
      const data = Array.isArray(layer) ? layer : (Array.isArray(layer?.data) ? layer.data : null);
      if (!data || !data.length) continue;
      if (Array.isArray(data[0])) {
        for (let y = 0; y < Math.min(mapH, data.length); y++) {
          const row = data[y];
          if (!row) continue;
          for (let x = 0; x < Math.min(mapW, row.length); x++) {
            const tile = row[x];
            if (tile == null || tile < 0) continue;
            ctx.drawImage(
              atlas,
              (tile % cols) * tileSize,
              Math.floor(tile / cols) * tileSize,
              tileSize,
              tileSize,
              x * cellPx,
              y * cellPx,
              cellPx,
              cellPx,
            );
          }
        }
      } else {
        for (let i = 0; i < Math.min(mapW * mapH, data.length); i++) {
          const tile = data[i];
          if (tile == null || tile < 0) continue;
          const x = i % mapW;
          const y = Math.floor(i / mapW);
          ctx.drawImage(
            atlas,
            (tile % cols) * tileSize,
            Math.floor(tile / cols) * tileSize,
            tileSize,
            tileSize,
            x * cellPx,
            y * cellPx,
            cellPx,
            cellPx,
          );
        }
      }
    }
    this._dirty = false;
  }
}

/**
 * Lazy-loaded Three.js WebGL2 PBR `<softn-scene3d>` element.
 * Zero bytes of Three.js are ever fetched unless this element actually connects to the DOM!
 */
let scene3dRuntimeUrl = '/runtime/';
function resolveScene3dEngineUrl(overrideUrl) {
  const base = String(overrideUrl || scene3dRuntimeUrl || '/runtime/').replace(/\/?$/, '/');
  const loc =
    typeof document !== 'undefined' && document.baseURI
      ? document.baseURI
      : typeof globalThis.location?.href === 'string' && /^https?:/i.test(globalThis.location.href)
        ? globalThis.location.href
        : 'https://app.softn.local/';
  return new URL('vendor/scene3d-engine.js', new URL(base, loc)).href;
}

class SoftNScene3DElement extends HTMLElement {
  static get observedAttributes() {
    return ['data-scene', 'data-static-scene'];
  }
  constructor() {
    super();
    this._root = this.attachShadow({ mode: 'closed' });
    this._controller = null;
    this._loading = false;
    this._disposed = false;
    this._lastStaticRaw = null;
    this._cachedStatic = null;
    this._lastDynRaw = null;
    this._cachedDyn = null;
  }
  connectedCallback() {
    this._disposed = false;
    if (this._controller) {
      this._applyLatest(true);
      return;
    }
    queueMicrotask(() => {
      if (this.isConnected && !this._disposed) {
        void this._bootThreeLazy();
      }
    });
  }
  disconnectedCallback() {
    // Defer disposal by a microtask so transient DOM moves never tear down the WebGL2 context!
    queueMicrotask(() => {
      if (this.isConnected) return;
      this._disposed = true;
      if (this._controller) {
        this._controller.dispose();
        this._controller = null;
      }
    });
  }
  attributeChangedCallback(name) {
    this._applyLatest(name === 'data-static-scene');
  }
  revokeNetUrls() {
    if (this._controller && typeof this._controller.revokeNetUrls === 'function') {
      this._controller.revokeNetUrls();
    }
  }
  _parseStatic() {
    const raw = this.getAttribute('data-static-scene') || '';
    if (raw === this._lastStaticRaw) return this._cachedStatic;
    this._lastStaticRaw = raw;
    try {
      const parsed = raw ? JSON.parse(raw) : [];
      this._cachedStatic = Array.isArray(parsed) ? parsed : [];
    } catch {
      this._cachedStatic = [];
    }
    return this._cachedStatic;
  }
  _parseDyn() {
    const raw = this.getAttribute('data-scene') || '{}';
    if (raw === this._lastDynRaw && this._cachedDyn) return this._cachedDyn;
    this._lastDynRaw = raw;
    try {
      this._cachedDyn = JSON.parse(raw);
    } catch {
      this._cachedDyn = {};
    }
    return this._cachedDyn;
  }
  _applyLatest(staticChanged = false) {
    if (!this._controller) return;
    if (staticChanged || this._cachedStatic === null) {
      const statics = this._parseStatic();
      if (typeof this._controller.updateStatic === 'function') {
        this._controller.updateStatic(statics);
      }
    }
    this._controller.update(this._parseDyn());
  }
  async _bootThreeLazy() {
    if (this._loading || this._controller || this._disposed) return;
    this._loading = true;
    this._root.innerHTML =
      '<style>:host{display:block;position:relative;width:100%;height:100%;min-height:240px;overflow:hidden;box-sizing:border-box;}</style><div style="position:absolute;inset:0;display:flex;align-items:center;justify-content:center;width:100%;height:100%;background:#0b0f1a;color:#94a3b8;font:500 12px/1.4 system-ui,sans-serif;">Loading Three.js WebGL2 engine…</div>';
    try {
      const trustedRuntimeUrl = typeof this._softnRuntimeUrl === 'string' && this._softnRuntimeUrl ? this._softnRuntimeUrl : undefined;
      const engineUrl = resolveScene3dEngineUrl(trustedRuntimeUrl);
      const mod = await import(/* @vite-ignore */ engineUrl).catch((err) => {
        if (typeof __SOFTN_INLINE_WORKER__ === 'undefined' || __SOFTN_INLINE_WORKER__) {
          return import('./scene3d-engine.js');
        }
        throw err;
      });
      const { mountThreeScene } = mod;
      if (this._disposed || !this.isConnected) return;
      this._controller = mountThreeScene(this, this._root, this._softnResolveVfs || null, this._softnCheckExternalUrl || null);
      this._applyLatest(true);
    } catch (err) {
      if (!this._disposed) {
        this._root.replaceChildren();
        const st = document.createElement('style');
        st.textContent = ':host{display:block;position:relative;width:100%;height:100%;min-height:240px;overflow:hidden;box-sizing:border-box;}';
        const errBox = document.createElement('div');
        errBox.style.cssText = 'position:absolute;inset:0;display:flex;align-items:center;justify-content:center;padding:1rem;background:#0b0f1a;color:#f87171;font:500 12px/1.4 system-ui,sans-serif;';
        errBox.textContent = `Failed to load Three.js: ${String(err?.message || err)}`;
        this._root.append(st, errBox);
      }
    } finally {
      this._loading = false;
    }
  }
}



const PIXEL_B64 = (() => {
  const table = new Int8Array(128).fill(-1);
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  for (let i = 0; i < chars.length; i++) table[chars.charCodeAt(i)] = i;
  // Support URL-safe base64 aliases too
  table[45] = 62; // '-'
  table[95] = 63; // '_'
  return table;
})();

function decodeBase64IntoBuf(src, dest) {
  const lim = dest.length;
  let acc = 0, bits = 0, w = 0;
  for (let i = 0; i < src.length; i++) {
    const c = src.charCodeAt(i);
    if (c === 61) break;
    const v = c < 128 ? PIXEL_B64[c] : -1;
    if (v < 0) continue;
    acc = (acc << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      if (w < lim) dest[w] = (acc >>> bits) & 0xff;
      w++;
    }
  }
  return w;
}

function parsePaletteEntry(entry) {
  if (Array.isArray(entry)) {
    const r = entry[0] & 255, g = entry[1] & 255, b = entry[2] & 255;
    const a = entry.length > 3 ? (entry[3] <= 1 ? Math.round(entry[3] * 255) : entry[3]) & 255 : 255;
    return ((a << 24) | (b << 16) | (g << 8) | r) >>> 0;
  }
  const s = String(entry || '').trim();
  if (s.startsWith('#')) {
    const h = s.slice(1);
    if (h.length === 3) {
      const r = parseInt(h[0] + h[0], 16), g = parseInt(h[1] + h[1], 16), b = parseInt(h[2] + h[2], 16);
      return ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0;
    }
    if (h.length >= 6) {
      const r = parseInt(h.slice(0, 2), 16), g = parseInt(h.slice(2, 4), 16), b = parseInt(h.slice(4, 6), 16);
      const a = h.length >= 8 ? parseInt(h.slice(6, 8), 16) : 255;
      return ((a << 24) | (b << 16) | (g << 8) | r) >>> 0;
    }
  }
  return 0xff000000;
}

/**
 * High-FPS dense framebuffer element (`<softn-pixelcanvas>`).
 * Powers emulators & pixel renderers (Pocket 160x144, Soft-DOS 320x200) via direct `putImageData`.
 */
class SoftNPixelCanvasElement extends HTMLElement {
  static get observedAttributes() {
    return ['data-width', 'data-height', 'data-fit', 'data-smooth', 'data-palette', 'data-frame'];
  }
  constructor() {
    super();
    this._root = this.attachShadow({ mode: 'closed' });
    this._style = document.createElement('style');
    this._style.textContent = ':host{display:flex;align-items:center;justify-content:center;width:100%;height:100%;overflow:hidden}canvas{display:block;max-width:100%;max-height:100%;object-fit:contain}';
    this._canvas = document.createElement('canvas');
    this._root.append(this._style, this._canvas);
    this._ctx = this._canvas.getContext('2d');
    this._imgData = null;
    this._u32 = null;
    this._scratch = new Uint8Array(320 * 240 * 4);
    this._palette = new Uint32Array(256);
    for (let i = 0; i < 256; i++) this._palette[i] = ((255 << 24) | (i << 16) | (i << 8) | i) >>> 0;
    this._paletteRev = -1;
    this._fpsFrames = 0;
    this._fpsStart = performance.now();
  }
  connectedCallback() {
    this._syncAttrs();
  }
  attributeChangedCallback(name, _oldVal, newVal) {
    if (name === 'data-frame') {
      if (newVal) {
        try { this.renderFrame(JSON.parse(newVal)); } catch {}
      }
      return;
    }
    this._syncAttrs();
  }
  _syncAttrs() {
    const w = Math.max(1, Math.min(2048, Number(this.getAttribute('data-width')) || 160));
    const h = Math.max(1, Math.min(2048, Number(this.getAttribute('data-height')) || 144));
    this._ensureSize(w, h);
    const smooth = this.getAttribute('data-smooth') === 'true';
    this._canvas.style.imageRendering = smooth ? 'auto' : 'pixelated';
    const fit = this.getAttribute('data-fit') || 'contain';
    this._canvas.style.objectFit = fit === 'cover' || fit === 'fill' ? fit : 'contain';
    this._canvas.style.width = '100%';
    this._canvas.style.height = '100%';
    const rawPal = this.getAttribute('data-palette');
    if (rawPal) {
      try { this._applyPalette(JSON.parse(rawPal)); } catch {}
    }
  }
  _ensureSize(w, h) {
    if (this._canvas.width !== w || this._canvas.height !== h || !this._imgData) {
      this._canvas.width = w;
      this._canvas.height = h;
      if (!this._ctx) return;
      this._imgData = this._ctx.createImageData(w, h);
      this._u32 = new Uint32Array(this._imgData.data.buffer);
    }
  }
  _applyPalette(pal) {
    if (!pal) return;
    if (typeof pal === 'string') {
      const buf = new Uint8Array(768);
      const n = decodeBase64IntoBuf(pal, buf);
      const count = Math.min(256, Math.floor(n / 3));
      for (let i = 0; i < count; i++) {
        const r = buf[i * 3], g = buf[i * 3 + 1], b = buf[i * 3 + 2];
        this._palette[i] = ((255 << 24) | (b << 16) | (g << 8) | r) >>> 0;
      }
    } else if (Array.isArray(pal)) {
      const count = Math.min(256, pal.length);
      for (let i = 0; i < count; i++) this._palette[i] = parsePaletteEntry(pal[i]);
    }
  }
  renderFrame(frame) {
    if (!frame || !this._ctx) return;
    const isStr = typeof frame === 'string';
    const rawW = Math.floor(Number((!isStr && frame.w) || this._canvas.width) || 160);
    const rawH = Math.floor(Number((!isStr && frame.h) || this._canvas.height) || 144);
    const w = Math.max(1, Math.min(2048, rawW));
    const h = Math.max(1, Math.min(2048, rawH));
    this._ensureSize(w, h);
    if (!isStr && frame.palette && (frame.paletteRev === undefined || frame.paletteRev !== this._paletteRev)) {
      this._paletteRev = frame.paletteRev ?? (this._paletteRev + 1);
      this._applyPalette(frame.palette);
    }
    const b64 = isStr ? frame : frame.pixels;
    if (!b64 || typeof b64 !== 'string') return;
    const pixelCount = w * h;
    const needRgba = pixelCount * 4;
    if (this._scratch.length < needRgba) this._scratch = new Uint8Array(needRgba);
    const written = decodeBase64IntoBuf(b64, this._scratch);
    const fmt = !isStr && frame.format ? String(frame.format).toLowerCase() : (written >= needRgba ? 'rgba' : 'p8');
    if (fmt === 'rgba') {
      this._imgData.data.set(this._scratch.subarray(0, Math.min(written, needRgba, this._imgData.data.length)));
    } else {
      const pal = this._palette;
      const dst = this._u32;
      const src = this._scratch;
      const n = Math.min(pixelCount, written);
      for (let i = 0; i < n; i++) dst[i] = pal[src[i]];
    }
    this._ctx.putImageData(this._imgData, 0, 0);
    this._fpsFrames++;
    const now = performance.now();
    if (now - this._fpsStart >= 500) {
      const fps = Math.round((this._fpsFrames * 1000) / (now - this._fpsStart));
      this._fpsFrames = 0;
      this._fpsStart = now;
      this.dispatchEvent(new CustomEvent('pixelcanvas-fps', { detail: { fps }, bubbles: true, composed: true }));
    }
  }
}

/**
 * Grab-to-pan scrollable & zoomable viewport (`<softn-panview>`).
 */
class SoftNPanViewElement extends HTMLElement {
  static get observedAttributes() {
    return ['data-width', 'data-height', 'data-scale', 'data-centered', 'data-recenter-key', 'data-draggable', 'data-background', 'data-label'];
  }
  constructor() {
    super();
    this._root = this.attachShadow({ mode: 'closed' });
    this._style = document.createElement('style');
    this._style.textContent = ':host{display:block;position:relative;overflow:auto;overscroll-behavior:contain;box-sizing:border-box}.sizer{position:relative}.world{position:absolute;top:0;left:0;transform-origin:top left;image-rendering:pixelated}';
    this._sizer = document.createElement('div');
    this._sizer.className = 'sizer';
    this._world = document.createElement('div');
    this._world.className = 'world';
    this._slot = document.createElement('slot');
    this._world.appendChild(this._slot);
    this._sizer.appendChild(this._world);
    this._root.append(this._style, this._sizer);
    this._centred = false;
    this._prevScale = 1;
    this._lastRecenter = null;
    this._drag = null;
    this._ro = null;

    this.addEventListener('pointerdown', (e) => {
      if (this.getAttribute('data-draggable') === 'false' || e.pointerType !== 'mouse' || e.button !== 0) return;
      this._drag = { id: e.pointerId, x: e.clientX, y: e.clientY, left: this.scrollLeft, top: this.scrollTop, moving: false };
    });
    this.addEventListener('pointermove', (e) => {
      const d = this._drag;
      if (!d || d.id !== e.pointerId) return;
      if ((e.buttons & 1) === 0) { this._endDrag(); return; }
      if (!d.moving) {
        if (Math.hypot(e.clientX - d.x, e.clientY - d.y) < 4) return;
        d.moving = true;
        try { this.setPointerCapture(e.pointerId); } catch {}
        this.style.cursor = 'grabbing';
        this.style.userSelect = 'none';
      }
      this.scrollLeft = d.left - (e.clientX - d.x);
      this.scrollTop = d.top - (e.clientY - d.y);
    });
    const stop = () => this._endDrag();
    this.addEventListener('pointerup', stop);
    this.addEventListener('pointercancel', stop);
    this.addEventListener('lostpointercapture', stop);
  }
  _endDrag() {
    const d = this._drag;
    this._drag = null;
    this.style.cursor = this.getAttribute('data-draggable') === 'false' ? '' : 'grab';
    this.style.userSelect = '';
    if (d) { try { if (this.hasPointerCapture(d.id)) this.releasePointerCapture(d.id); } catch {} }
  }
  connectedCallback() {
    this.setAttribute('tabindex', '0');
    this.setAttribute('role', 'region');
    this._sync();
    if (typeof ResizeObserver !== 'undefined' && !this._ro) {
      this._ro = new ResizeObserver(() => this._centre());
      this._ro.observe(this);
    }
  }
  disconnectedCallback() {
    this._ro?.disconnect();
    this._ro = null;
  }
  attributeChangedCallback() {
    this._sync();
  }
  _sync() {
    const w = Math.max(0, Number(this.getAttribute('data-width')) || 0);
    const h = Math.max(0, Number(this.getAttribute('data-height')) || 0);
    const scale = Math.max(0.1, Number(this.getAttribute('data-scale')) || 1);
    const bg = this.getAttribute('data-background');
    const lbl = this.getAttribute('data-label');
    if (lbl) this.setAttribute('aria-label', lbl);
    // Sanitize data-background strictly against CSS hex escapes, url()/image-set()/expression() exfiltration!
    if (bg && !bg.includes('\\') && !/(?:url|image-set|image|cross-fade|src|expression)\s*\(|[;{}]/i.test(bg)) {
      this.style.background = bg;
    }
    if (!this._drag?.moving) this.style.cursor = this.getAttribute('data-draggable') === 'false' ? '' : 'grab';
    this._sizer.style.width = `${w * scale}px`;
    this._sizer.style.height = `${h * scale}px`;
    this._world.style.width = `${w}px`;
    this._world.style.height = `${h}px`;
    this._world.style.transform = `scale(${scale})`;
    const rk = this.getAttribute('data-recenter-key');
    if (rk !== this._lastRecenter) {
      this._lastRecenter = rk;
      this._centred = false;
    }
    if (this._centred && this._prevScale !== scale && this.clientWidth > 0) {
      const ratio = scale / this._prevScale;
      this.scrollLeft = (this.scrollLeft + this.clientWidth / 2) * ratio - this.clientWidth / 2;
      this.scrollTop = (this.scrollTop + this.clientHeight / 2) * ratio - this.clientHeight / 2;
    }
    this._prevScale = scale;
    queueMicrotask(() => this._centre());
  }
  _centre() {
    if (this._centred || this.getAttribute('data-centered') === 'false') return;
    const w = Math.max(0, Number(this.getAttribute('data-width')) || 0);
    const h = Math.max(0, Number(this.getAttribute('data-height')) || 0);
    const scale = Math.max(0.1, Number(this.getAttribute('data-scale')) || 1);
    if (this.clientWidth === 0 || this.clientHeight === 0 || w === 0 || h === 0) return;
    this.scrollLeft = (w * scale - this.clientWidth) / 2;
    this.scrollTop = (h * scale - this.clientHeight) / 2;
    this._centred = true;
  }
}

/**
 * Sandboxed host file picker & dropzone (`<softn-filechooser>`).
 * Registers chosen `File` objects in the container's file registry and emits `{ files: FileInfo[] }`.
 */
class SoftNFileChooserElement extends HTMLElement {
  static get observedAttributes() {
    return ['data-accept', 'data-multiple', 'data-directory', 'data-label', 'data-variant', 'data-disabled'];
  }
  constructor() {
    super();
    this._root = this.attachShadow({ mode: 'closed' });
    this._files = [];
  }
  connectedCallback() {
    this._render();
  }
  attributeChangedCallback() {
    this._render();
  }
  _emitFiles(fileList) {
    const arr = Array.from(fileList || []);
    const infos = arr.map((f) => {
      const ref = typeof this._softnRegisterFile === 'function' ? this._softnRegisterFile(f) : `file-${Date.now()}`;
      return { name: f.name, size: f.size, type: f.type || 'application/octet-stream', ref };
    });
    this._files = infos;
    this.dispatchEvent(new CustomEvent('filechooser-select', { detail: { files: infos }, bubbles: true, composed: true }));
    this._render();
  }
  _render() {
    const accept = this.getAttribute('data-accept') || '';
    const multiple = this.getAttribute('data-multiple') === 'true';
    const directory = this.getAttribute('data-directory') === 'true';
    const label = this.getAttribute('data-label') || 'Choose File';
    const variant = this.getAttribute('data-variant') || 'button';
    const disabled = this.getAttribute('data-disabled') === 'true';

    this._root.replaceChildren();
    const style = document.createElement('style');
    style.textContent = `
      :host { display: inline-flex; flex-direction: column; gap: 6px; font-family: inherit; }
      input { display: none; }
      .btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; padding: 7px 13px; border-radius: 7px; border: 1px solid rgba(148,163,184,0.35); background: rgba(148,163,184,0.14); color: inherit; font: 600 12px/1.3 inherit; cursor: pointer; }
      .btn:hover:not(:disabled) { background: rgba(148,163,184,0.24); }
      .btn:disabled { opacity: 0.45; cursor: not-allowed; }
      .drop { border: 1.5px dashed rgba(148,163,184,0.45); border-radius: 10px; padding: 14px 16px; text-align: center; cursor: pointer; font-size: 12px; color: inherit; background: rgba(148,163,184,0.06); }
      .drop.over { border-color: #6366f1; background: rgba(99,102,241,0.12); }
      .meta { font-size: 11px; opacity: 0.72; }
    `;
    const input = document.createElement('input');
    input.type = 'file';
    if (accept) input.accept = accept;
    if (multiple) input.multiple = true;
    // Never allow `webkitdirectory` (capability scope forbids folder browsing)
    const openPicker = async () => {
      if (disabled) return;
      if (typeof this._softnRequestCap !== 'function') {
        this.dispatchEvent(new CustomEvent('filechooser-error', { detail: { error: 'Files capability denied' }, bubbles: true, composed: true }));
        return;
      }
      let ok = false;
      try { ok = Boolean(await this._softnRequestCap('files')); } catch { return; }
      if (!ok) return;
      input.click();
    };
    input.addEventListener('change', () => {
      if (input.files && input.files.length > 0) this._emitFiles(input.files);
      input.value = '';
    });

    if (variant === 'dropzone') {
      const dz = document.createElement('div');
      dz.className = 'drop';
      dz.setAttribute('role', 'button');
      dz.tabIndex = disabled ? -1 : 0;
      dz.setAttribute('aria-disabled', disabled ? 'true' : 'false');
      dz.textContent = label;
      dz.addEventListener('click', () => { void openPicker(); });
      dz.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          void openPicker();
        }
      });
      dz.addEventListener('dragover', (e) => { e.preventDefault(); if (!disabled) dz.classList.add('over'); });
      dz.addEventListener('dragleave', () => dz.classList.remove('over'));
      dz.addEventListener('drop', async (e) => {
        e.preventDefault();
        dz.classList.remove('over');
        // Snapshot File objects synchronously before any `await` (browsers clear dataTransfer.files after drop returns!)
        const dropped = Array.from(e.dataTransfer?.files || []);
        if (disabled || !dropped.length) return;
        if (typeof this._softnRequestCap !== 'function') {
          this.dispatchEvent(new CustomEvent('filechooser-error', { detail: { error: 'Files capability denied' }, bubbles: true, composed: true }));
          return;
        }
        let ok = false;
        try { ok = Boolean(await this._softnRequestCap('files')); } catch { return; }
        if (!ok) return;
        this._emitFiles(dropped);
      });
      this._root.append(style, input, dz);
    } else {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'btn';
      btn.disabled = disabled;
      btn.textContent = label;
      btn.addEventListener('click', () => { void openPicker(); });
      this._root.append(style, input, btn);
    }
    if (this._files.length > 0) {
      const meta = document.createElement('div');
      meta.className = 'meta';
      meta.textContent = this._files.map((f) => f.name).join(', ');
      this._root.appendChild(meta);
    }
  }
}

function encodeMonoWavDataUrl(chunks, sampleRate) {
  let total = 0;
  for (const c of chunks) total += c.length;
  const buf = new ArrayBuffer(44 + total * 2);
  const dv = new DataView(buf);
  const writeStr = (off, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(off + i, s.charCodeAt(i)); };
  writeStr(0, 'RIFF');
  dv.setUint32(4, 36 + total * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  dv.setUint32(16, 16, true);
  dv.setUint16(20, 1, true);
  dv.setUint16(22, 1, true);
  dv.setUint32(24, sampleRate, true);
  dv.setUint32(28, sampleRate * 2, true);
  dv.setUint16(32, 2, true);
  dv.setUint16(34, 16, true);
  writeStr(36, 'data');
  dv.setUint32(40, total * 2, true);
  let off = 44;
  for (const c of chunks) {
    for (let i = 0; i < c.length; i++) {
      const s = Math.max(-1, Math.min(1, c[i]));
      dv.setInt16(off, s < 0 ? s * 32768 : s * 32767, true);
      off += 2;
    }
  }
  const u8 = new Uint8Array(buf);
  let bin = '';
  for (let i = 0; i < u8.length; i += 8192) {
    bin += String.fromCharCode(...u8.subarray(i, i + 8192));
  }
  return { dataUrl: 'data:audio/wav;base64,' + btoa(bin), sampleCount: total, duration: total / sampleRate };
}

/**
 * Sandboxed Microphone capture & level meter (`<softn-microphone>`).
 * Supports `clip` (16-bit WAV capture), `live` (sample window stream), and `level` modes.
 */
class SoftNMicrophoneElement extends HTMLElement {
  static get observedAttributes() {
    return ['data-mode', 'data-active', 'data-sample-rate', 'data-frame-size', 'data-processing', 'data-show-controls', 'data-show-meter', 'data-max-seconds'];
  }
  constructor() {
    super();
    this._root = this.attachShadow({ mode: 'closed' });
    this._recording = false;
    this._starting = false;
    this._captureGen = 0;
    this._disposed = false;
    this._stream = null;
    this._ctx = null;
    this._proc = null;
    this._chunks = [];
    this._level = 0;
  }
  connectedCallback() {
    this._disposed = false;
    this._render();
  }
  disconnectedCallback() {
    this._disposed = true;
    this._stopCapture(false);
  }
  attributeChangedCallback(name, oldVal, newVal) {
    if (name === 'data-active' && oldVal !== newVal) {
      if (newVal === 'true' || newVal === '1') {
        if (this.isConnected && !this._recording && !this._starting) void this._startCapture();
      } else if (this._recording || this._starting) {
        this._stopCapture(true);
      }
    }
    this._render();
  }
  async _startCapture() {
    if (this._recording || this._starting || this._disposed) return;
    this._starting = true;
    const gen = ++this._captureGen;
    const AudioCtx = globalThis.AudioContext || globalThis.webkitAudioContext;
    const rate = Number(this.getAttribute('data-sample-rate')) || 48000;
    // Fail closed when no container capability gate is attached
    if (typeof this._softnRequestCap !== 'function') {
      this._starting = false;
      this.dispatchEvent(new CustomEvent('mic-error', { detail: { error: 'Microphone capability denied' }, bubbles: true, composed: true }));
      return;
    }
    // Construct AudioContext synchronously inside user gesture for iOS Safari audio unlock
    let preCtx = null;
    if (AudioCtx) {
      try { preCtx = new AudioCtx({ sampleRate: rate }); } catch { try { preCtx = new AudioCtx(); } catch {} }
    }
    try {
      let allowed = false;
      try {
        allowed = Boolean(await this._softnRequestCap('mic'));
      } catch {
        try { preCtx?.close()?.catch?.(() => {}); } catch { /* ignore AudioContext close failure */ }
        this.dispatchEvent(new CustomEvent('mic-error', { detail: { error: 'Microphone capability denied' }, bubbles: true, composed: true }));
        return;
      }
      if (!allowed || gen !== this._captureGen || this._disposed || !this.isConnected) {
        try { preCtx?.close()?.catch?.(() => {}); } catch { /* ignore AudioContext close failure */ }
        if (!allowed) {
          this.dispatchEvent(new CustomEvent('mic-error', { detail: { error: 'Microphone capability denied' }, bubbles: true, composed: true }));
        }
        return;
      }
      if (!navigator.mediaDevices?.getUserMedia) {
        try { preCtx?.close()?.catch?.(() => {}); } catch { /* ignore AudioContext close failure */ }
        this.dispatchEvent(new CustomEvent('mic-error', { detail: { error: 'Microphone unavailable in this browser' }, bubbles: true, composed: true }));
        return;
      }
      const processing = this.getAttribute('data-processing') !== 'false';
      const mode = this.getAttribute('data-mode') || 'clip';
      const rawMaxSec = Number(this.getAttribute('data-max-seconds'));
      const maxSec = Number.isFinite(rawMaxSec) && rawMaxSec > 0 ? Math.min(300, Math.max(1, rawMaxSec)) : 60;
      const MAX_CLIP_SAMPLES = 8 * 1024 * 1024; // 32 MiB of Float32Array PCM samples
      let stream = null;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: processing, noiseSuppression: processing, autoGainControl: processing },
        });
        if (gen !== this._captureGen || this._disposed || !this.isConnected) {
          for (const tr of stream.getTracks()) tr.stop();
          try { preCtx?.close()?.catch?.(() => {}); } catch { /* ignore AudioContext close failure */ }
          return;
        }
        this._stream = stream;
        this._ctx = preCtx || (() => { try { return new AudioCtx({ sampleRate: rate }); } catch { return new AudioCtx(); } })();
        preCtx = null;
        if (this._ctx.state === 'suspended') {
          try { await this._ctx.resume(); } catch {}
        }
        if (gen !== this._captureGen || this._disposed || !this.isConnected) {
          this._stopCapture(false);
          return;
        }
        const src = this._ctx.createMediaStreamSource(this._stream);
        const proc = this._ctx.createScriptProcessor(2048, 1, 1);
        this._chunks = [];
        let totalSamples = 0;
        const maxClipSamples = Math.min(MAX_CLIP_SAMPLES, Math.ceil(this._ctx.sampleRate * maxSec));
        proc.onaudioprocess = (ev) => {
          if (!this._recording) return;
          const input = ev.inputBuffer.getChannelData(0);
          let sum = 0, peak = 0;
          for (let i = 0; i < input.length; i++) {
            const a = Math.abs(input[i]);
            sum += input[i] * input[i];
            if (a > peak) peak = a;
          }
          this._level = Math.sqrt(sum / input.length);
          this._updateMeter();
          this.dispatchEvent(new CustomEvent('mic-level', { detail: { level: this._level, peak, clipping: peak >= 0.99 }, bubbles: true, composed: true }));
          if (!this._recording || !this._ctx) return;
          if (mode === 'live') {
            this.dispatchEvent(new CustomEvent('mic-samples', { detail: { samples: Array.from(input), sampleRate: this._ctx.sampleRate, timestamp: performance.now() }, bubbles: true, composed: true }));
          } else if (mode === 'clip') {
            this._chunks.push(new Float32Array(input));
            totalSamples += input.length;
            if (totalSamples >= maxClipSamples) this._stopCapture(true);
          }
        };
        src.connect(proc);
        proc.connect(this._ctx.destination);
        this._proc = proc;
        this._recording = true;
        this.dispatchEvent(new CustomEvent('mic-start', { detail: {}, bubbles: true, composed: true }));
        this._render();
      } catch (err) {
        if (stream) {
          for (const tr of stream.getTracks()) tr.stop();
        }
        if (preCtx) {
          try { preCtx.close()?.catch?.(() => {}); } catch {}
          preCtx = null;
        }
        this._stopCapture(false);
        this.dispatchEvent(new CustomEvent('mic-error', { detail: { error: String(err?.message || err?.name || err) }, bubbles: true, composed: true }));
      }
    } finally {
      this._starting = false;
    }
  }
  _stopCapture(emitClip) {
    this._captureGen++;
    if (!this._recording && !this._stream) return;
    const wasRec = this._recording;
    this._recording = false;
    const rate = this._ctx?.sampleRate || 48000;
    try { this._proc?.disconnect(); } catch {}
    try { this._ctx?.close()?.catch?.(() => {}); } catch {}
    if (this._stream) {
      for (const tr of this._stream.getTracks()) tr.stop();
    }
    this._proc = null;
    this._ctx = null;
    this._stream = null;
    this._level = 0;
    if (wasRec) {
      this.dispatchEvent(new CustomEvent('mic-stop', { detail: {}, bubbles: true, composed: true }));
      if (emitClip && (this.getAttribute('data-mode') || 'clip') === 'clip' && this._chunks.length > 0) {
        const wav = encodeMonoWavDataUrl(this._chunks, rate);
        this.dispatchEvent(new CustomEvent('mic-capture', { detail: { ...wav, sampleRate: rate, mimeType: 'audio/wav' }, bubbles: true, composed: true }));
      }
      this._chunks = [];
      this._render();
    }
  }
  _updateMeter() {
    const bar = this._root.querySelector('.bar');
    if (bar) bar.style.width = `${Math.min(100, Math.round(this._level * 300))}%`;
  }
  _render() {
    const showControls = this.getAttribute('data-show-controls') !== 'false';
    const showMeter = this.getAttribute('data-show-meter') !== 'false';
    this._root.replaceChildren();
    const style = document.createElement('style');
    style.textContent = `
      :host { display: flex; flex-direction: column; gap: 8px; width: 100%; font-family: inherit; }
      .row { display: flex; align-items: center; gap: 10px; }
      button { padding: 7px 14px; border-radius: 7px; border: 1px solid rgba(148,163,184,0.35); background: ${this._recording ? '#dc2626' : 'rgba(148,163,184,0.16)'}; color: ${this._recording ? '#fff' : 'inherit'}; font: 600 12px/1.3 inherit; cursor: pointer; }
      .meter { flex: 1; height: 10px; border-radius: 999px; background: rgba(148,163,184,0.2); overflow: hidden; }
      .bar { height: 100%; width: ${Math.min(100, Math.round(this._level * 300))}%; background: linear-gradient(90deg, #10b981, #f59e0b); transition: width 60ms linear; }
    `;
    const row = document.createElement('div');
    row.className = 'row';
    if (showControls) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.textContent = this._recording ? 'Stop listening' : 'Start microphone';
      btn.addEventListener('click', () => {
        if (this._recording) this._stopCapture(true);
        else void this._startCapture();
      });
      row.appendChild(btn);
    }
    if (showMeter) {
      const meter = document.createElement('div');
      meter.className = 'meter';
      const bar = document.createElement('div');
      bar.className = 'bar';
      meter.appendChild(bar);
      row.appendChild(meter);
    }
    const slot = document.createElement('slot');
    this._root.append(style, row, slot);
  }
}


export function defineSoftnTileMap() { if (typeof customElements !== 'undefined' && !customElements.get('softn-tilemap')) customElements.define('softn-tilemap', SoftNTileMapElement); }
export function defineSoftnScene3D(runtimeUrl) {
  if (typeof runtimeUrl === 'string' && runtimeUrl) scene3dRuntimeUrl = runtimeUrl;
  if (typeof customElements !== 'undefined' && !customElements.get('softn-scene3d')) {
    customElements.define('softn-scene3d', SoftNScene3DElement);
  }
}
export function defineSoftnPixelCanvas() { if (typeof customElements !== 'undefined' && !customElements.get('softn-pixelcanvas')) customElements.define('softn-pixelcanvas', SoftNPixelCanvasElement); }
export function defineSoftnPanView() { if (typeof customElements !== 'undefined' && !customElements.get('softn-panview')) customElements.define('softn-panview', SoftNPanViewElement); }
export function defineSoftnFileChooser() { if (typeof customElements !== 'undefined' && !customElements.get('softn-filechooser')) customElements.define('softn-filechooser', SoftNFileChooserElement); }
export function defineSoftnMicrophone() { if (typeof customElements !== 'undefined' && !customElements.get('softn-microphone')) customElements.define('softn-microphone', SoftNMicrophoneElement); }
