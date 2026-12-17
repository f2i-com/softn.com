/** The admitted Narrator guest runs in an opaque iframe. Its same-origin Studio
 * editor belongs to the trusted parent, which paints it over this exact slot. */
type Layout = {
  left: number; top: number; width: number; height: number;
  clipLeft: number; clipTop: number; clipRight: number; clipBottom: number;
};

function parentElement(element: Element) {
  const root = element.getRootNode();
  return element.parentElement ?? (root instanceof ShadowRoot ? root.host : null);
}

function measure(slot: HTMLElement | null): Layout | null {
  if (!slot?.isConnected) return null;
  const rect = slot.getBoundingClientRect();
  if (!rect.width || !rect.height || getComputedStyle(slot).visibility !== 'visible') return null;
  let left = Math.max(0, rect.left), top = Math.max(0, rect.top);
  let right = Math.min(innerWidth, rect.right), bottom = Math.min(innerHeight, rect.bottom);
  for (let el = parentElement(slot); el; el = parentElement(el)) {
    const css = getComputedStyle(el);
    if (el.hasAttribute('inert') || css.opacity === '0') return null;
    if (css.overflowX === 'visible' && css.overflowY === 'visible') continue;
    const bounds = el.getBoundingClientRect();
    if (css.overflowX !== 'visible') {
      left = Math.max(left, bounds.left + el.clientLeft);
      right = Math.min(right, bounds.left + el.clientLeft + el.clientWidth);
    }
    if (css.overflowY !== 'visible') {
      top = Math.max(top, bounds.top + el.clientTop);
      bottom = Math.min(bottom, bounds.top + el.clientTop + el.clientHeight);
    }
  }
  if (right <= left || bottom <= top) return null;
  return {
    left: rect.left, top: rect.top, width: rect.width, height: rect.height,
    clipLeft: left - rect.left, clipTop: top - rect.top,
    clipRight: rect.right - right, clipBottom: rect.bottom - bottom,
  };
}

function trackSlot<T>(root: ShadowRoot, selector: string, read: (slot: HTMLElement | null) => T,
  publish: (value: T, slot: HTMLElement | null) => Promise<unknown>, publishInitial = false) {
  const find = () => root.querySelector<HTMLElement>(selector);
  let lastSlot = find();
  const initial = read(lastSlot);
  let last = publishInitial && lastSlot ? '' : JSON.stringify(initial), frame = 0, sending = false, disposed = false;
  let observed: Element[] = [];
  const resized = new ResizeObserver(schedule);
  function schedule() {
    if (!disposed && !frame) frame = requestAnimationFrame(update);
  }
  function update() {
    frame = 0;
    if (disposed) return;
    const slot = find();
    const ancestors: Element[] = [];
    for (let el: Element | null = slot; el; el = parentElement(el)) ancestors.push(el);
    if (ancestors.length !== observed.length || ancestors.some((el, i) => el !== observed[i])) {
      resized.disconnect();
      for (const el of ancestors) resized.observe(el);
      observed = ancestors;
    }
    if (sending) return;
    const value = read(slot);
    const key = JSON.stringify(value);
    if (slot === lastSlot && key === last) return;
    lastSlot = slot;
    last = key;
    sending = true;
    // While the parent processes a resize, collapse further changes to the
    // most recent rectangle. A closed project owns no layout updates.
    void publish(value, slot).catch(() => {}).finally(() => { sending = false; schedule(); });
  }
  const mutations = new MutationObserver(records => {
    // Animating the default orb changes inline styles. With no slot to track
    // we need only notice a slot entering the DOM or acquiring its ID.
    if (observed.length || records.some(r => r.type === 'childList' || r.attributeName === 'id')) schedule();
  });
  function start() {
    if (disposed) return;
    mutations.observe(root, { subtree: true, childList: true, attributes: true });
    root.addEventListener('scroll', schedule, true);
    window.addEventListener('scroll', schedule, true);
    window.addEventListener('resize', schedule);
    schedule();
  }
  function dispose() {
    disposed = true;
    if (frame) cancelAnimationFrame(frame);
    resized.disconnect();
    mutations.disconnect();
    root.removeEventListener('scroll', schedule, true);
    window.removeEventListener('scroll', schedule, true);
    window.removeEventListener('resize', schedule);
  }
  return { initial, start, dispose };
}

export function trackStudioSlot(root: ShadowRoot, projectId: string, publish: (layout: Layout | null) => Promise<unknown>) {
  return trackSlot(root, '#narrator-studio-slot',
    slot => slot?.dataset.projectId === projectId && slot.dataset.studioObscured !== 'true' ? measure(slot) : null, publish);
}

export function trackCompanionSlot(root: ShadowRoot, publish: (input: Record<string, unknown>) => Promise<unknown>) {
  function read(slot: HTMLElement | null) {
    const companion = slot?.dataset.companion;
    if (!slot || (companion !== 'aria' && companion !== 'nova' && companion !== 'custom') || slot.dataset.companionObscured === 'true') return null;
    const layout = measure(slot);
    if (!layout) return null;
    const state = { layout, companion, mode: slot.dataset.mode || 'idle', compact: slot.dataset.compact === 'true' };
    if (companion !== 'custom') return state;
    // Send only the portrait, never the full bot export or both kinds of custom character.
    const { avatar, seed } = slot.dataset;
    if (avatar) return !seed && avatar.length <= 8192 ? { ...state, avatar } : null;
    return seed && seed.length === 36 ? { ...state, seed } : null;
  }
  return trackSlot(root, '#narrator-companion-slot', read, async (state, slot) => {
    const ready = await publish(state ?? { layout: null }).catch(() => false);
    if (!slot?.isConnected) return;
    if (ready === true && state && slot.dataset.companion === state.companion) slot.dataset.companionReady = 'true';
    else delete slot.dataset.companionReady;
  }, true);
}
