function post(path, { signal, channel, body, codec, keepalive = false }) {
  const headers = { 'X-SoftN-Viewer': '1' };
  if (codec) headers['X-SoftN-Codec'] = codec;
  if (channel) headers['X-SoftN-Channel'] = channel;
  if (body) headers['Content-Type'] = 'application/json';
  return fetch('/demo/' + path, {
    method: 'POST', mode: 'same-origin', credentials: 'same-origin',
    cache: 'no-store', redirect: 'error', headers, body, signal, keepalive,
  });
}

function closeCode(response) {
  if (response.status === 429 || response.status === 503) return 4003;
  if (response.status === 403) return 'refused';
  if (response.status === 410) {
    const code = Number(response.headers.get('X-SoftN-Close'));
    return code === 4010 || code === 4002 ? code : 4001;
  }
  return 'unavailable';
}

function pause(ms, signal) {
  return new Promise(resolve => {
    const timer = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => { clearTimeout(timer); resolve(); }, { once: true });
  });
}

export async function admit(signal, finish) {
  // A page that is loaded again asks for its session while the host is still closing the last one.
  // The host then says to come back in a second; one that is told to wait longer is really busy.
  const until = performance.now() + 8000;
  for (;;) {
    // The browser handles the single-use cookie. It never enters the URL or JS.
    const response = await post('session', { signal });
    if (signal.aborted) return;
    if (response.status === 204) return response.headers.get('X-SoftN-Transport') === 'https' ? 'https' : 'wss';
    const code = closeCode(response);
    const wait = Math.max(1, parseFloat(response.headers.get('Retry-After'))) * 1000;
    if (code !== 4003 || !(wait <= 2000) || performance.now() + wait > until) return finish(code);
    await pause(wait, signal);
    if (signal.aborted) return;
  }
}

export function startPolling(query, { signal, connected, receive, finish }) {
  const encoder = new TextEncoder();
  const queue = [];
  let channel, sending = false, decoder, timestamp = 0;

  function dropDecoder() {
    if (decoder && decoder.state !== 'closed') decoder.close();
    decoder = undefined;
  }

  function requestJPEG() {
    if (!signal.aborted && channel) {
      post('jpeg', { signal, channel }).then(r => { if (!r.ok) failed(); }).catch(failed);
    }
  }

  function downgrade() {
    if (!decoder) return;
    dropDecoder();
    requestJPEG();
  }

  async function negotiate() {
    try {
      const config = { codec: 'vp8', optimizeForLatency: true };
      if (!globalThis.VideoDecoder || !globalThis.EncodedVideoChunk ||
          !(await globalThis.VideoDecoder.isConfigSupported(config)).supported || signal.aborted) return;
      decoder = new globalThis.VideoDecoder({
        output(frame) {
          if (!decoder || signal.aborted) frame.close();
          else receive({ data: frame });
        },
        error: downgrade,
      });
      decoder.configure(config);
      return 'vp8';
    } catch { dropDecoder(); }
  }

  async function decode(response) {
    const data = await response.arrayBuffer();
    if (!decoder || signal.aborted) return;
    const type = response.headers.get('X-SoftN-Frame');
    if (decoder.decodeQueueSize > 4 || !['key', 'delta'].includes(type)) return downgrade();
    try {
      decoder.decode(new globalThis.EncodedVideoChunk({ type, timestamp: ++timestamp * 50000, data }));
    } catch { downgrade(); }
  }

  function close() {
    dropDecoder();
    queue.length = 0;
    // Keep this final request independent of the aborted frame/input requests.
    if (channel) post('end', { channel, keepalive: true }).catch(() => {});
    channel = undefined;
  }
  signal.addEventListener('abort', close, { once: true });

  function failed() {
    if (!signal.aborted) finish('unavailable');
  }
  async function frames() {
    const codec = await negotiate();
    if (signal.aborted) return;
    const connection = await post('connect' + query, { signal, codec });
    if (connection.status !== 204) return finish(closeCode(connection));
    channel = connection.headers.get('X-SoftN-Channel');
    if (signal.aborted) return close();
    if (!channel) return failed();
    // A decoder error may have arrived while the connect POST was in flight.
    if (codec && !decoder) requestJPEG();
    connected();
    while (!signal.aborted) {
      const response = await post('frame', { signal, channel });
      if (signal.aborted) return;
      if (response.status === 204) continue;
      if (response.status !== 200) return finish(closeCode(response));
      const type = response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
      let data;
      if (type === 'video/vp8') {
        await decode(response);
        continue;
      }
      if (type === 'image/jpeg') {
        dropDecoder();
        data = await response.blob();
      }
      else if (type === 'application/json') data = await response.text();
      else return failed();
      if (!signal.aborted) receive({ data });
    }
  }

  // One ordered input batch can be in flight alongside the long frame poll.
  async function flush() {
    while (queue.length && !signal.aborted) {
      const batch = [];
      let bytes = 2; // Array brackets
      while (queue.length && batch.length < 16) {
        const extra = queue[0].size + (batch.length ? 1 : 0);
        if (bytes + extra > 8192) break;
        bytes += extra;
        batch.push(queue.shift().json);
      }
      const body = '[' + batch.join(',') + ']';
      const response = await post('input', { signal, channel, body });
      if (!signal.aborted && response.status !== 204) return finish(closeCode(response));
    }
    sending = false;
  }

  frames().catch(failed);
  return function send(message) {
    if (!channel || signal.aborted) return false;
    let wheel = message.type === 'wheel' ? message : null;
    const waiting = queue.at(-1)?.wheel;
    if (wheel && waiting) {
      // On a slow connection a scroll waits here. Sent as one it is as long, up to what one may be.
      const dx = waiting.dx + wheel.dx, dy = waiting.dy + wheel.dy;
      if (Math.abs(dx) <= 1200 && Math.abs(dy) <= 1200) {
        queue.pop();
        message = wheel = { ...wheel, dx, dy };
      }
    }
    const json = JSON.stringify(message);
    const size = encoder.encode(json).length;
    if (size > 1500) return false;
    const move = message.action === 'move' ? message.type : null;
    if (move && queue.at(-1)?.move === move) queue.pop();
    if (queue.length >= 64) {
      if (move) return false;
      // Never silently lose a button release or deliver half a gesture.
      const stale = queue.findIndex(item => item.move);
      if (stale < 0) {
        failed();
        return false;
      }
      queue.splice(stale, 1);
    }
    queue.push({ json, size, move, wheel });
    // A pointer transition flushes its final motion synchronously. Send them
    // together so the button need not wait an extra network round trip.
    if (!sending) {
      sending = true;
      queueMicrotask(() => flush().catch(failed));
    }
    return true;
  };
}
