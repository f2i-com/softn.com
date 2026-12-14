const GAMES = [
  {
    id: 'starfield',
    title: 'Starfield Shooter',
    file: 'games/starfield_shooter.swf',
    category: 'arcade',
    tag: 'Arcade · AVM1',
    cover: 'starfield-shooter',
    size: '10.4 KB',
    desc: 'Intercept meteors. Build an 8× combo.',
    controls: 'Click or press Space to join. Drag or use ← → to line up your shots. Your ship fires automatically.',
  },
  {
    id: 'brick',
    title: 'Brick Breaker',
    file: 'games/brick_breaker.swf',
    category: 'arcade',
    tag: 'Arcade · AVM1',
    cover: 'brick-breaker',
    size: '8.6 KB',
    desc: 'Break crystal walls at sunset.',
    controls: 'Click or press Space to join. Drag or use ← → to aim the paddle. Chain hits for bonus points.',
  },
  {
    id: 'clock',
    title: 'Vector Clock',
    file: 'games/vector_clock.swf',
    category: 'interactive',
    tag: 'Vector · SWF',
    cover: 'vector-clock',
    size: '8.4 KB',
    desc: 'Watch the alpine sky speed up.',
    controls: 'Tap Toggle Turbo or press Space to switch between live UTC and 24× speed.',
  },
  {
    id: 'particles',
    title: 'Starweave',
    file: 'games/as3_particles.swf',
    category: 'interactive',
    tag: 'AVM2 · AS3',
    cover: 'as3-particles',
    size: '15.0 KB',
    desc: 'Draw a spiral of stars.',
    controls: 'Click or tap for a burst. Drag to guide the stars.',
  },
];

const STORAGE_KEY = 'softn.flash-arcade.state.v1';

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return {
        plays:
          parsed && parsed.plays && typeof parsed.plays === 'object' && !Array.isArray(parsed.plays)
            ? parsed.plays
            : { starfield: 1 },
        favs: Array.isArray(parsed && parsed.favs) ? parsed.favs : [],
      };
    }
  } catch {
    // ignore storage errors in restricted contexts
  }
  return { plays: { starfield: 1 }, favs: [] };
}

function saveState(next) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // ignore quota errors
  }
}

const persisted = loadState();
let mode = 'single';
let filter = 'all';
let query = '';
let activeId = 'starfield';
let embedStyle = 'embed'; // matches initial static <embed>; toggles between 'embed' (<embed src>) and 'object' (<object><param name="movie">)
let dualA = 'starfield';
let dualB = 'brick';

const gameListEl = document.getElementById('game-list');
const emptyMsgEl = document.getElementById('empty-msg');
const playsStatEl = document.getElementById('plays-stat');
const modeSingleBtn = document.getElementById('mode-single');
const modeDualBtn = document.getElementById('mode-dual');
const workspaceEl = document.querySelector('.workspace');
const toolbarEl = document.querySelector('.toolbar');
const singleViewEl = document.getElementById('single-view');
const dualViewEl = document.getElementById('dual-view');
const singleSlotEl = document.getElementById('single-slot');
const dualSlotAEl = document.getElementById('dual-slot-a');
const dualSlotBEl = document.getElementById('dual-slot-b');
const selectAEl = document.getElementById('select-a');
const selectBEl = document.getElementById('select-b');
const activeTagEl = document.getElementById('active-tag');
const activeTitleEl = document.getElementById('active-title');
const activePathEl = document.getElementById('active-path');
const activeControlsEl = document.getElementById('active-controls');
const activeWorkerEl = document.getElementById('active-worker');
const btnEmbedStyle = document.getElementById('btn-embed-style');
const btnFav = document.getElementById('btn-fav');
const btnReload = document.getElementById('btn-reload');
const searchInput = document.getElementById('search-input');

function gameById(id) {
  return GAMES.find((g) => g.id === id) || GAMES[0];
}

function totalLaunches() {
  return Object.values(persisted.plays).reduce((sum, n) => sum + (Number(n) || 0), 0);
}

function recordLaunch(id) {
  persisted.plays[id] = (Number(persisted.plays[id]) || 0) + 1;
  saveState(persisted);
  updateStats();
}

function updateStats() {
  const n = totalLaunches();
  playsStatEl.textContent = n === 1 ? '1 launch' : n + ' launches';
}

function mountSwfInto(container, game, tagKind) {
  container.textContent = '';
  if (tagKind === 'embed') {
    const emb = document.createElement('embed');
    emb.setAttribute('src', game.file);
    emb.setAttribute('type', 'application/x-shockwave-flash');
    emb.setAttribute('width', '100%');
    emb.setAttribute('height', '100%');
    emb.style.cssText = 'width:100%;height:100%;display:block;';
    container.appendChild(emb);
    return;
  }
  const obj = document.createElement('object');
  obj.setAttribute('type', 'application/x-shockwave-flash');
  obj.setAttribute('width', '100%');
  obj.setAttribute('height', '100%');
  obj.style.cssText = 'width:100%;height:100%;display:block;';
  const param = document.createElement('param');
  param.setAttribute('name', 'movie');
  param.setAttribute('value', game.file);
  obj.appendChild(param);
  container.appendChild(obj);
}

function updateSingleHeader() {
  const game = gameById(activeId);
  const isFav = persisted.favs.includes(game.id);
  activeTagEl.textContent = game.tag;
  activeTagEl.className = 'badge ' + (game.category === 'arcade' ? 'badge-mint' : 'badge-coral');
  activeTitleEl.textContent = game.title;
  activePathEl.textContent = game.file;
  activeControlsEl.textContent = game.controls;
  activeWorkerEl.textContent = 'Dedicated Worker · via <' + embedStyle + '>';
  btnEmbedStyle.textContent = embedStyle === 'object' ? 'Tag: <object>' : 'Tag: <embed>';
  btnFav.setAttribute('aria-pressed', isFav ? 'true' : 'false');
  btnFav.textContent = isFav ? '★ Favourited' : '☆ Favourite';
}

function renderList() {
  const q = query.trim().toLowerCase();
  const visible = GAMES.filter((g) => {
    if (filter === 'arcade' && g.category !== 'arcade') return false;
    if (filter === 'interactive' && g.category !== 'interactive') return false;
    if (filter === 'favs' && !persisted.favs.includes(g.id)) return false;
    if (q && !g.title.toLowerCase().includes(q) && !g.desc.toLowerCase().includes(q) && !g.tag.toLowerCase().includes(q)) {
      return false;
    }
    return true;
  });

  gameListEl.textContent = '';
  emptyMsgEl.hidden = visible.length > 0;

  for (const g of visible) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'game-card' + (mode === 'single' && g.id === activeId ? ' is-selected' : '');
    btn.dataset.gameId = g.id;

    const top = document.createElement('div');
    top.className = 'game-card-top';
    const title = document.createElement('span');
    title.className = 'game-card-title';
    title.textContent = g.title;
    top.appendChild(title);
    if (persisted.favs.includes(g.id)) {
      const star = document.createElement('span');
      star.className = 'game-card-fav';
      star.textContent = '★';
      star.title = 'Favourited';
      top.appendChild(star);
    }

    const desc = document.createElement('p');
    desc.className = 'game-card-desc';
    desc.textContent = g.desc;

    const meta = document.createElement('div');
    meta.className = 'game-card-meta';
    const left = document.createElement('span');
    left.textContent = g.tag + ' · ' + g.size;
    const right = document.createElement('span');
    const plays = Number(persisted.plays[g.id]) || 0;
    right.textContent = plays > 0 ? plays + '×' : 'ready';
    meta.append(left, right);

    const cover = document.createElement('img');
    cover.alt = '';
    cover.src = 'art/' + g.cover + '.svg';
    cover.className = 'game-cover';
    btn.setAttribute('aria-pressed', String(mode === 'dual' ? dualA === g.id : activeId === g.id));
    btn.append(cover, top, desc, meta);
    btn.addEventListener('click', () => {
      if (mode === 'dual') {
        if (g.id === dualA) return;
        dualA = g.id;
        selectAEl.value = dualA;
        mountSwfInto(dualSlotAEl, g, 'embed');
        recordLaunch(g.id);
        renderList();
        return;
      }
      if (g.id !== activeId) selectSingleGame(g.id);
    });
    gameListEl.appendChild(btn);
  }
}

function selectSingleGame(id) {
  activeId = id;
  const game = gameById(id);
  updateSingleHeader();
  mountSwfInto(singleSlotEl, game, embedStyle);
  recordLaunch(id);
  renderList();
}

function setMode(nextMode) {
  if (mode === nextMode) return;
  mode = nextMode;
  const isDual = mode === 'dual';
  modeSingleBtn.classList.toggle('is-active', !isDual);
  modeSingleBtn.setAttribute('aria-pressed', String(!isDual));
  modeDualBtn.classList.toggle('is-active', isDual);
  modeDualBtn.setAttribute('aria-pressed', String(isDual));
  singleViewEl.hidden = isDual;
  dualViewEl.hidden = !isDual;
  if (workspaceEl) workspaceEl.classList.toggle('is-dual', isDual);
  if (toolbarEl) toolbarEl.hidden = isDual;

  if (isDual) {
    singleSlotEl.textContent = '';
    selectAEl.value = dualA;
    selectBEl.value = dualB;
    mountSwfInto(dualSlotAEl, gameById(dualA), 'embed');
    mountSwfInto(dualSlotBEl, gameById(dualB), 'object');
    recordLaunch(dualA);
    recordLaunch(dualB);
  } else {
    dualSlotAEl.textContent = '';
    dualSlotBEl.textContent = '';
    mountSwfInto(singleSlotEl, gameById(activeId), embedStyle);
    updateSingleHeader();
  }
  renderList();
}

function populateSelect(sel, initial) {
  sel.textContent = '';
  for (const g of GAMES) {
    const opt = document.createElement('option');
    opt.value = g.id;
    opt.textContent = g.title + ' (' + g.size + ')';
    if (g.id === initial) {
      opt.selected = true;
      opt.setAttribute('selected', '');
    }
    sel.appendChild(opt);
  }
  sel.value = initial;
}

populateSelect(selectAEl, dualA);
populateSelect(selectBEl, dualB);

selectAEl.addEventListener('change', () => {
  dualA = selectAEl.value;
  mountSwfInto(dualSlotAEl, gameById(dualA), 'embed');
  recordLaunch(dualA);
  renderList();
});

selectBEl.addEventListener('change', () => {
  dualB = selectBEl.value;
  mountSwfInto(dualSlotBEl, gameById(dualB), 'object');
  recordLaunch(dualB);
  renderList();
});

modeSingleBtn.addEventListener('click', () => setMode('single'));
modeDualBtn.addEventListener('click', () => setMode('dual'));

btnEmbedStyle.addEventListener('click', () => {
  embedStyle = embedStyle === 'object' ? 'embed' : 'object';
  updateSingleHeader();
  mountSwfInto(singleSlotEl, gameById(activeId), embedStyle);
});

btnFav.addEventListener('click', () => {
  const idx = persisted.favs.indexOf(activeId);
  if (idx >= 0) persisted.favs.splice(idx, 1);
  else persisted.favs.push(activeId);
  saveState(persisted);
  updateSingleHeader();
  renderList();
});

btnReload.addEventListener('click', () => {
  mountSwfInto(singleSlotEl, gameById(activeId), embedStyle);
  recordLaunch(activeId);
  renderList();
});

for (const chip of document.querySelectorAll('.filter-chip')) {
  chip.addEventListener('click', () => {
    filter = chip.dataset.filter || 'all';
    for (const c of document.querySelectorAll('.filter-chip')) {
      const on = c === chip;
      c.classList.toggle('is-active', on);
      c.setAttribute('aria-pressed', String(on));
    }
    renderList();
  });
}

searchInput.addEventListener('input', () => {
  query = searchInput.value || '';
  renderList();
});

updateStats();
updateSingleHeader();
renderList();
