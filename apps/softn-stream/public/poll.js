function post(path, { signal, channel, body, keepalive = false }) {
  const headers = { 'X-SoftN-Viewer': '1' };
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

export async function admit(signal, finish) {
  // The browser handles the single-use cookie. It never enters the URL or JS.
  const response = await post('session', { signal });
  if (signal.aborted) return;
  if (response.status !== 204) return finish(closeCode(response));
  return response.headers.get('X-SoftN-Transport') === 'https' ? 'https' : 'wss';
}

export function startPolling(query, { signal, connected, receive, finish }) {
  const encoder = new TextEncoder();
  const queue = [];
  let channel, sending = false;

  function close() {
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
    const connection = await post('connect' + query, { signal });
    if (connection.status !== 204) return finish(closeCode(connection));
    channel = connection.headers.get('X-SoftN-Channel');
    if (signal.aborted) return close();
    if (!channel) return failed();
    connected();
    while (!signal.aborted) {
      const response = await post('frame', { signal, channel });
      if (signal.aborted) return;
      if (response.status === 204) continue;
      if (response.status !== 200) return finish(closeCode(response));
      const type = response.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
      let data;
      if (type === 'image/jpeg') data = await response.blob();
      else if (type === 'application/json') data = await response.text();
      else return failed();
      if (!signal.aborted) receive({ data });
    }
  }

  // One ordered input batch can be in flight alongside the long frame poll.
  async function flush() {
    sending = true;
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
    queue.push({ json, size, move });
    if (!sending) flush().catch(failed);
    return true;
  };
}
