import { EventEmitter } from 'node:events';
import { randomBytes } from 'node:crypto';

// A gateway that terminates WebSocket upgrades can still forward ordinary
// same-origin HTTPS POSTs. Retain only one waiting response and the latest
// picture. Text messages are host-generated startup and readiness metadata.
class Channel extends EventEmitter {
  readyState = 1;
  // VP8 delta frames depend on every preceding packet. Backpressure is
  // applied before encoding so we only discard stale *source* captures.
  get bufferedAmount() { return this.packet ? Infinity : 0; }
  packet = null;
  vp8 = false;
  messages = [];
  image = null;
  waiting = null;
  receiving = false;

  constructor(client) {
    super();
    this.client = client;
    this.refresh();
  }

  refresh() {
    clearTimeout(this.lease);
    this.lease = setTimeout(() => this.close(4001), 20_000);
  }

  ping() { this.emit('pong'); } // The polling lease detects lost viewers.
  terminate() { this.close(1000); }
  close(code = 1000) {
    if (this.readyState !== 1) return;
    this.readyState = 3;
    this.closeCode = code;
    clearTimeout(this.lease);
    if (this.waiting) {
      this.waiting.setHeader('X-SoftN-Close', String(code));
      this.respond(410);
    }
    this.image = this.packet = null;
    this.messages.length = 0;
    this.emit('close', code);
  }

  resetFrames() { this.packet = this.image = null; }

  sendVideo(data, key) {
    if (this.readyState !== 1 || !this.vp8) return;
    this.image = null;
    this.packet = { data, key };
    this.flush();
  }

  send(data) {
    if (this.readyState !== 1) return;
    if (Buffer.isBuffer(data)) this.image = data;
    else this.messages.push(data);
    this.flush();
  }

  respond(status, body) {
    const res = this.waiting;
    clearTimeout(this.heartbeat);
    this.waiting = null;
    res.writeHead(status).end(body);
  }

  flush() {
    if (!this.waiting) return;
    const message = this.messages.shift();
    if (message !== undefined) {
      this.waiting.setHeader('Content-Type', 'application/json');
      this.respond(200, message);
    } else if (this.packet) {
      this.waiting.setHeader('Content-Type', 'video/vp8');
      this.waiting.setHeader('X-SoftN-Frame', this.packet.key ? 'key' : 'delta');
      this.respond(200, this.packet.data);
      this.packet = null;
      this.emit('drain');
    } else if (this.image) {
      this.waiting.setHeader('Content-Type', 'image/jpeg');
      this.respond(200, this.image);
      this.image = null;
    }
  }

  frame(res) {
    if (this.waiting) return res.writeHead(409).end();
    this.refresh();
    this.waiting = res;
    this.heartbeat = setTimeout(() => this.respond(204), 5000);
    res.once('close', () => {
      if (this.waiting === res) {
        clearTimeout(this.heartbeat);
        this.waiting = null;
      }
    });
    this.flush();
  }

  async input(req, res) {
    if (this.receiving) return res.writeHead(409).end();
    const length = Number(req.headers['content-length']);
    if (!Number.isInteger(length) || length < 1 || length > 8192 ||
        req.headers['content-type']?.split(';')[0] !== 'application/json') {
      return res.writeHead(400).end();
    }
    this.receiving = true;
    try {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const events = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (!Array.isArray(events) || !events.length || events.length > 16) return res.writeHead(400).end();
      if (events.some(event => !event || typeof event.type !== 'string' || Array.isArray(event))) {
        return res.writeHead(400).end();
      }
      const messages = events.map(event => Buffer.from(JSON.stringify(event)));
      if (messages.some(msg => msg.length > 1500)) return res.writeHead(400).end();
      for (const msg of messages) {
        if (this.readyState !== 1) return res.writeHead(410, { 'X-SoftN-Close': String(this.closeCode) }).end();
        this.emit('message', msg, false);
      }
      res.writeHead(204).end();
    } catch { res.writeHead(400).end(); }
    finally { this.receiving = false; }
  }
}

export function createPolling(admission, start) {
  const channels = new Map();
  // Why a session ended, for the viewer that was not waiting for a frame just then. Its next
  // request comes within one round trip, and what is kept is a code for each session of 20 seconds.
  const ended = new Map();
  function remember(key, { client, closeCode }) {
    channels.delete(key);
    ended.set(key, { client, closeCode });
    setTimeout(() => ended.delete(key), 20_000).unref();
  }
  function handle(req, res, client, url) {
    if (url.pathname === '/demo/connect') {
      if (!admission.consume(client, req.headers.cookie)) return res.writeHead(403).end();
      const channel = new Channel(client);
      channel.vp8 = req.headers['x-softn-codec'] === 'vp8';
      const key = randomBytes(32).toString('base64url');
      channels.set(key, channel);
      channel.once('close', () => remember(key, channel));
      if (!start(channel, client, url)) return res.writeHead(503).end();
      res.setHeader('X-SoftN-Channel', key);
      return res.writeHead(204).end();
    }
    const key = req.headers['x-softn-channel'];
    const channel = channels.get(key);
    if (!channel || channel.client !== client) {
      const last = ended.get(key);
      if (last?.client === client) res.setHeader('X-SoftN-Close', String(last.closeCode));
      return res.writeHead(410).end();
    }
    if (url.pathname === '/demo/frame') return channel.frame(res);
    if (url.pathname === '/demo/input') return channel.input(req, res);
    if (url.pathname === '/demo/jpeg') {
      if (channel.vp8) {
        channel.vp8 = false;
        channel.packet = null;
        channel.emit('jpeg');
      }
      return res.writeHead(204).end();
    }
    if (url.pathname === '/demo/end') {
      channel.close();
      return res.writeHead(204).end();
    }
    res.writeHead(404).end();
  }
  return {
    handle,
    close() { for (const channel of channels.values()) channel.terminate(); },
  };
}
