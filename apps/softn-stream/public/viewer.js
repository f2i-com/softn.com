import { bindInput } from './input.js';

const get = selector => document.querySelector(selector);
const main = get('main');
const surface = get('#screen');
const canvas = get('canvas');
const ctx = canvas.getContext('2d', {alpha:false});
const video = get('video');
const status = get('#connection');
const overlay = get('#overlay');
const retry = get('#retry');
const end = get('#end');
const keyboard = get('#keyboard');
const full = get('#full');
const lifetime = new AbortController();
// A same-origin dialog can opt into one set of stream controls.
const dialog = window.frameElement?.closest('dialog > iframe[data-softn-dialog]')?.parentElement;
if (dialog) {
  window.frameElement.dataset.streaming = '';
  const open = get('#open');
  open.href = location.href;
  open.hidden = false;
  end.textContent = 'Close demo';
  end.title = 'Close and reset this session';
}
const url = new URL('/demo/stream', location.href);
url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
url.searchParams.set('w', main.clientWidth);
url.searchParams.set('h', main.clientHeight);
const view = new URLSearchParams(location.search).get('view');
if (view) url.searchParams.set('view', view);
const socket = new WebSocket(url);
socket.binaryType = 'blob';
let pc, timeout, nextFrame, decoding = false, playing = false, closed = false;

function fit() {
  const scale = Math.min(main.clientWidth / canvas.width, main.clientHeight / canvas.height);
  surface.style.width = canvas.width * scale + 'px';
  surface.style.height = canvas.height * scale + 'px';
}
new ResizeObserver(fit).observe(main);

function send(msg) {
  if (socket.readyState !== WebSocket.OPEN || closed) return false;
  socket.send(JSON.stringify(msg));
  return true;
}
function display(rtc) {
  playing = rtc;
  canvas.hidden = rtc;
  video.hidden = !rtc;
  overlay.hidden = true;
  status.className = 'live';
  status.textContent = rtc ? 'WebRTC' : 'Live · JPEG';
}
function fallback(notify = true) {
  if (closed) return;
  clearTimeout(timeout);
  if (pc) {
    pc.onconnectionstatechange = null;
    pc.close();
    pc = null;
  }
  video.srcObject = null;
  playing = false;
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
  if (peer.iceGatheringState !== 'complete') await new Promise(resolve => {
    peer.onicegatheringstatechange = () => { if (peer.iceGatheringState === 'complete') resolve(); };
    setTimeout(resolve, 2500);
  });
  if (pc === peer) send({type:'answer',sdp:peer.localDescription.sdp});
}

socket.onmessage = async ({data}) => {
  if (closed) return;
  if (typeof data === 'string') {
    const msg = JSON.parse(data);
    if (msg.type === 'start') {
      document.title = msg.title + ' | SoftN Stream';
      get('#title').textContent = dialog ? dialog.getAttribute('aria-label') || msg.title : msg.title;
      get('#home').hidden = !msg.home || top !== self;
      canvas.width = msg.width;
      canvas.height = msg.height;
      fit();
    }
    if (msg.type === 'ready') {
      bindInput(surface, send, lifetime.signal, keyboard);
      get('p').textContent = 'Waiting for the first frame…';
    }
    if (msg.type === 'offer') negotiate(msg.sdp).catch(() => fallback());
    if (msg.type === 'jpeg') fallback(false);
    return;
  }
  if (playing) return;
  nextFrame = data;
  if (decoding) return;
  decoding = true;
  try {
    // If decoding falls behind, skip stale images but keep the newest frame.
    while (nextFrame && !playing && !closed) {
      const frame = nextFrame;
      nextFrame = undefined;
      const image = await createImageBitmap(frame);
      if (!playing && !closed) {
        ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
        display(false);
      }
      image.close();
    }
  } finally { decoding = false; }
};
function finish(code) {
  if (closed) return;
  closed = true;
  lifetime.abort();
  clearTimeout(timeout);
  pc?.close();
  video.srcObject = null;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  socket.close();
  status.textContent = 'Offline';
  status.className = '';
  const messages = {
    1000: ['Session ended', 'Your temporary workspace has closed.'],
    4001: ['Session expired', 'Start again to open a fresh workspace.'],
    4003: ['All sessions are busy', 'Please try again in a moment.'],
    4010: ['App unavailable', 'The app could not run in this sandbox.'],
    4011: ['Video unavailable', 'A WebRTC connection could not be established.'],
  };
  const [heading, detail] = messages[code] || ['Connection closed', 'Check the streaming host and try again.'];
  get('h1').textContent = heading;
  get('p').textContent = detail;
  get('.loader').hidden = true;
  keyboard.disabled = true;
  end.disabled = !dialog;
  overlay.hidden = retry.hidden = false;
  retry.focus();
}
socket.onclose = event => finish(event.code);
end.onclick = () => {
  finish(1000);
  dialog?.close();
};
retry.onclick = () => location.reload();
full.hidden = !document.fullscreenEnabled;
full.onclick = () => {
  const action = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen();
  action.catch(() => {});
};
window.addEventListener('pagehide', () => finish(1000));
window.addEventListener('pageshow', e => { if (e.persisted) location.reload(); });
