import { bindInput } from './input.js';
import { admit, startPolling } from './poll.js';

const get = selector => document.querySelector(selector);
const main = get('main');
const surface = get('#screen');
const canvas = get('canvas');
const ctx = canvas.getContext('2d', {alpha:false});
const video = get('video');
const status = get('#connection');
const overlay = get('#overlay');
const detail = get('#session-detail');
const retry = get('#retry');
const end = get('#end');
const keyboard = get('#keyboard');
const full = get('#full');
const controls = get('#controls');
const reveal = get('#reveal');
const lifetime = new AbortController();
const secure = location.protocol === 'https:';
const requestedView = new URLSearchParams(location.search).get('view');
const view = requestedView && /^[a-zA-Z0-9_-]{1,48}$/.test(requestedView) ? requestedView : '';
let socket, pollInput, deadline, pc, timeout, finishIce, nextFrame;
let decoding = false, playing = false, closed = false, ready = false, hasFrame = false;
let requested, viewport, resizeTimer, hideTimer, expanded = false, frameEpoch = 0;
// A same-origin dialog can opt into one set of stream controls.
const dialog = window.frameElement?.closest('dialog > iframe[data-softn-dialog]')?.parentElement;
if (dialog) {
  window.frameElement.dataset.streaming = '';
  const open = get('#open');
  const fresh = new URL('/demo/', location.href);
  if (view) fresh.searchParams.set('view', view);
  open.href = fresh.href;
  open.hidden = secure;
  end.textContent = 'Close demo';
  end.title = 'Close and reset this session';
}

function waitForConnection(ms) {
  clearTimeout(deadline);
  deadline = setTimeout(() => finish('timeout'), ms);
}

async function connect() {
  let transport;
  if (secure) {
    detail.textContent = 'Checking for an available session…';
    waitForConnection(15000);
    transport = await admit(lifetime.signal, finish);
    if (closed) return;
    detail.textContent = 'Connecting to your workspace…';
  }
  const url = new URL('/demo/stream', location.href);
  requested = dimensions();
  url.searchParams.set('w', requested.w);
  url.searchParams.set('h', requested.h);
  if (view) url.searchParams.set('view', view);
  waitForConnection(15000);
  const connected = () => {
    waitForConnection(70000);
    detail.textContent = 'Opening the app in a temporary workspace…';
  };
  const onmessage = event => receive(event).catch(() => finish('unavailable'));
  if (transport === 'https') {
    pollInput = startPolling(url.search, { signal: lifetime.signal, connected, receive: onmessage, finish });
    return;
  }
  url.protocol = secure ? 'wss:' : 'ws:';
  socket = new WebSocket(url);
  socket.binaryType = 'blob';
  socket.onopen = connected;
  socket.onmessage = onmessage;
  socket.onerror = () => finish('unavailable');
  socket.onclose = event => finish(event.code);
}

function dimensions() {
  return { w: main.clientWidth, h: main.clientHeight };
}
function fit() {
  const { w, h } = dimensions();
  const scale = Math.min(w / canvas.width, h / canvas.height);
  const width = canvas.width * scale, height = canvas.height * scale;
  // Snap subpixel gaps from the guest's even dimensions. Input uses this box.
  surface.style.width = (w - width <= 2 ? w : width) + 'px';
  surface.style.height = (h - height <= 2 ? h : height) + 'px';
}
function resized() {
  fit();
  clearTimeout(resizeTimer);
  if (!secure || !ready || closed) return;
  const { w, h } = dimensions();
  if (!w || !h || (w === requested.w && h === requested.h)) return;
  resizeTimer = setTimeout(() => {
    // Ignore keyboard height changes, but still respond to device rotation.
    if (w === requested.w && h < requested.h && document.activeElement?.matches('.stream-keyboard-input')) return;
    if (send({ type:'resize', w, h })) requested = { w, h };
  }, 180);
}
const resize = new ResizeObserver(resized);
resize.observe(main);
document.addEventListener('focusout', event => {
  if (event.target.matches('.stream-keyboard-input')) resized();
}, { signal: lifetime.signal });

function send(msg) {
  if (pollInput) return pollInput(msg);
  if (closed || socket?.readyState !== WebSocket.OPEN) return false;
  socket.send(JSON.stringify(msg));
  return true;
}
function display(rtc) {
  playing = rtc;
  hasFrame = true;
  if (!ready || (!surface.hidden && canvas.hidden === rtc)) return;
  clearTimeout(deadline);
  canvas.hidden = rtc;
  video.hidden = !rtc;
  surface.hidden = false;
  if (expanded && document.activeElement === full) surface.focus({ preventScroll:true });
  keyboard.disabled = false;
  overlay.hidden = true;
  status.className = 'live';
  status.textContent = secure ? 'Live' : rtc ? 'WebRTC' : 'Live · JPEG';
}
function stopVideo() {
  clearTimeout(timeout);
  finishIce?.();
  if (pc) {
    pc.onconnectionstatechange = null;
    pc.ontrack = null;
    pc.close();
    pc = null;
  }
  video.srcObject?.getTracks().forEach(track => track.stop());
  video.srcObject = null;
  playing = false;
}
function fallback(notify = true) {
  if (closed) return;
  stopVideo();
  if (notify) send({type:'fallback'});
}
async function negotiate(sdp) {
  const peer = pc = new RTCPeerConnection({iceServers:[]});
  timeout = setTimeout(fallback, 9000);
  peer.onconnectionstatechange = () => {
    if (['failed','disconnected'].includes(peer.connectionState)) fallback();
  };
  peer.ontrack = e => {
    video.srcObject = new MediaStream([e.track]);
    // Do not switch from the live JPEG preview until a decoded frame is available.
    video.play().then(() => {
      if (pc !== peer || closed) return;
      clearTimeout(timeout);
      display(true);
      send({type:'playing'});
    }).catch(() => { if (pc === peer) fallback(); });
  };
  await peer.setRemoteDescription({type:'offer',sdp});
  await peer.setLocalDescription(await peer.createAnswer());
  if (pc !== peer) return;
  if (peer.iceGatheringState !== 'complete') await new Promise(resolve => {
    finishIce = () => {
      clearTimeout(timer);
      peer.onicegatheringstatechange = null;
      finishIce = null;
      resolve();
    };
    const timer = setTimeout(finishIce, 2500);
    peer.onicegatheringstatechange = () => { if (peer.iceGatheringState === 'complete') finishIce(); };
  });
  if (pc === peer) send({type:'answer',sdp:peer.localDescription.sdp});
}

function paint(image) {
  if (playing || closed || !viewport) return;
  const { width, height } = viewport;
  // The old viewport can still have a frame in flight. Compare aspect ratios
  // so a downsampled frame remains valid.
  const w = image.displayWidth ?? image.width, h = image.displayHeight ?? image.height;
  if (secure && Math.abs(w * height - h * width) > 2 * Math.max(width, height)) return;
  if (canvas.width !== width || canvas.height !== height) {
    // Changing the backing store clears it. Redraw in this same paint.
    canvas.width = width;
    canvas.height = height;
    fit();
    surface.classList.remove('resizing');
  }
  ctx.drawImage(image, 0, 0, width, height);
  display(false);
}

async function receive({data}) {
  if (typeof globalThis.VideoFrame !== 'undefined' && data instanceof globalThis.VideoFrame) {
    frameEpoch++;
    nextFrame = undefined;
    try { paint(data); }
    finally { data.close(); }
    return;
  }
  if (closed) return;
  if (typeof data === 'string') {
    const msg = JSON.parse(data);
    if (msg.type === 'start') {
      document.title = msg.title + ' | SoftN Stream';
      get('#title').textContent = dialog ? dialog.getAttribute('aria-label') || msg.title : msg.title;
      get('#home').hidden = !msg.home || top !== self;
      viewport = msg;
      canvas.width = msg.width;
      canvas.height = msg.height;
      fit();
    }
    if (msg.type === 'ready' && !ready) {
      ready = true;
      bindInput(surface, send, lifetime.signal, keyboard);
      resized();
      if (hasFrame) display(playing);
      else detail.textContent = 'Waiting for the first frame…';
    }
    if (secure && msg.type === 'resize') {
      frameEpoch++;
      viewport = msg;
      nextFrame = undefined;
      surface.classList.toggle('resizing', canvas.width !== msg.width || canvas.height !== msg.height);
    }
    // Only the local host negotiates a peer connection.
    if (!secure && msg.type === 'offer' && !pc) negotiate(msg.sdp).catch(() => fallback());
    if (!secure && msg.type === 'jpeg') fallback(false);
    return;
  }
  if (playing) return;
  nextFrame = data;
  if (decoding) return;
  decoding = true;
  try {
    // If decoding falls behind, skip stale images but keep the newest frame.
    while (nextFrame && !playing && !closed) {
      const frame = nextFrame, epoch = frameEpoch;
      nextFrame = undefined;
      const image = await createImageBitmap(frame);
      try {
        if (epoch === frameEpoch) paint(image);
      } finally { image.close(); }
    }
  } finally { decoding = false; }
}

function disconnect() {
  if (closed) return;
  closed = true;
  lifetime.abort();
  pollInput = undefined;
  clearTimeout(deadline);
  clearTimeout(resizeTimer);
  clearTimeout(hideTimer);
  if (expanded) exitView();
  full.disabled = true;
  resize.disconnect();
  nextFrame = undefined;
  if (socket) {
    socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null;
    socket.close();
  }
  stopVideo();
  surface.hidden = true;
  keyboard.disabled = true;
  ctx?.clearRect(0, 0, canvas.width, canvas.height);
}

function finish(code) {
  if (closed) return;
  disconnect();
  status.textContent = code === 4003 ? 'Busy' : 'Offline';
  status.className = code === 4003 ? 'busy' : '';
  const messages = {
    1000: ['Session ended', 'Your temporary workspace has closed.'],
    4001: ['Session expired', 'Start again to open a fresh workspace.'],
    4003: ['All sessions are busy', 'Please try again in a moment.'],
    4010: ['App unavailable', 'The app could not run in this sandbox.'],
    4011: ['Video unavailable', 'The video connection could not be established.'],
    refused: ['Session request refused', 'Return to the demo page and try again.'],
    timeout: ['Connection timed out', 'The session took too long to start. Please try again.'],
    unavailable: ['Unable to connect', 'Check your connection and try again.'],
  };
  const [heading, message] = messages[code] || ['Connection closed', 'Check your connection and try again.'];
  get('#session-title').textContent = heading;
  detail.textContent = message;
  get('.loader').hidden = true;
  end.disabled = !dialog;
  retry.textContent = code === 1000 || code === 4001 ? 'Start a new session' : 'Try again';
  overlay.hidden = retry.hidden = false;
  retry.focus();
}
end.onclick = () => {
  if (!dialog) return finish(1000);
  disconnect();
  dialog.close();
};
retry.onclick = () => {
  retry.disabled = true;
  location.reload();
};
function showControls() {
  clearTimeout(hideTimer);
  controls.classList.remove('tucked');
  reveal.hidden = true;
  if (!expanded || closed) return;
  hideTimer = setTimeout(() => {
    if (controls.querySelector(':focus-visible, input:focus')) return;
    controls.classList.add('tucked');
    reveal.hidden = false;
  }, 2500);
}
function setView(active) {
  expanded = active;
  document.body.classList.toggle('expanded', active);
  const native = active ? document.fullscreenElement : document.fullscreenEnabled;
  const label = active ? (native ? 'Exit fullscreen' : 'Exit expanded view')
    : (native ? 'Enter fullscreen' : 'Expand viewer');
  full.setAttribute('aria-pressed', String(active));
  full.setAttribute('aria-label', label);
  full.title = active ? label + ' (Esc)' : label;
  if (active && !surface.hidden) surface.focus({ preventScroll:true });
  showControls();
}
function exitView() {
  if (document.fullscreenElement) document.exitFullscreen().catch(showControls);
  else setView(false);
}
full.onclick = async () => {
  if (expanded) return exitView();
  if (document.fullscreenEnabled) {
    try {
      await document.documentElement.requestFullscreen();
      return;
    } catch { /* The embedding page or browser may block fullscreen. */ }
  }
  if (!closed) setView(true);
};
setView(false);
document.addEventListener('fullscreenchange', () => {
  setView(Boolean(document.fullscreenElement));
  if (closed && expanded) exitView();
});
document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || !expanded) return;
  event.preventDefault();
  event.stopPropagation();
  exitView();
}, true);
reveal.onclick = event => {
  showControls();
  if (!event.detail) full.focus({ preventScroll:true });
};
for (const event of ['focusout', 'pointermove', 'pointerleave']) {
  controls.addEventListener(event, () => { if (expanded && reveal.hidden) showControls(); });
}
dialog?.addEventListener('close', disconnect, { signal: lifetime.signal });
window.addEventListener('pagehide', disconnect, { once: true });
window.addEventListener('pageshow', e => { if (e.persisted) location.reload(); });
connect().catch(() => finish('unavailable'));
