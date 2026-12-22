import { randomBytes } from 'node:crypto';
import { isIP } from 'node:net';
import { isAbsolute } from 'node:path';

const tokenName = '__Host-softn-join';
const lifetime = 20_000;
const minute = 60_000;

export function publicSettings(origin, socket, transport) {
  if (origin === undefined && socket === undefined) return {};
  if (!origin || !socket || !isAbsolute(socket)) throw Error('Supply --public-origin https://your.site and an absolute --socket together');
  const url = new URL(origin);
  if (url.protocol !== 'https:' || origin !== url.origin) throw Error('Use an exact HTTPS origin without a path or trailing slash');
  if (transport && !['jpeg', 'https'].includes(transport)) throw Error('Public hosting requires JPEG over secure WebSockets or HTTPS polling');
  return { publicOrigin: origin, socket, transport: transport ?? 'jpeg' };
}

// The only transport for a public host is a private socket shared with the
// TLS proxy. It must overwrite these headers from its own connection data.
export function clientAddress(headers) {
  const ip = headers['x-softn-client-ip'];
  if (headers['x-forwarded-proto'] !== 'https' || typeof ip !== 'string' || ip.includes('%') || !isIP(ip)) return null;
  if (isIP(ip) === 4) return ip;
  // Use a /64 for IPv6 admission to group temporary addresses of one client.
  const hex = new URL('http://[' + ip + ']').hostname.slice(1, -1);
  if (/^::ffff:[\da-f]+:[\da-f]+$/.test(hex)) {
    const [hi, lo] = hex.slice(7).split(':').map(value => parseInt(value, 16));
    return [hi >> 8, hi & 255, lo >> 8, lo & 255].join('.');
  }
  const [left, right] = hex.split('::');
  const a = left ? left.split(':') : [];
  const b = right ? right.split(':') : [];
  return [...a, ...Array(8 - a.length - b.length).fill('0'), ...b].slice(0, 4).join(':');
}

// An admission cookie is a short-lived, single-use right to start one session.
// It carries no app credentials and never appears in the WebSocket URL.
export function createAdmission(maxClients, perClient, now = Date.now) {
  const pending = new Map();
  const issued = [];
  const active = new Map();
  let count = 0;
  function full(client) {
    return count >= maxClients || (active.get(client) ?? 0) >= perClient;
  }
  function issue(client, response) {
    const time = now();
    while (issued.length && issued[0].time <= time - minute) issued.shift();
    for (const [token, grant] of pending) if (grant.expires <= time) pending.delete(token);
    const limited = issued.length >= 60 || issued.filter(item => item.client === client).length >= 6;
    if (limited || full(client)) {
      // A place is free again as soon as a session has closed, and on a reload that is the
      // visitor's own. The limits on new sessions last for up to a minute.
      response.setHeader('Retry-After', limited ? '15' : '1');
      response.writeHead(429).end();
      return;
    }
    const token = randomBytes(32).toString('base64url');
    pending.set(token, {client, expires: time + lifetime});
    issued.push({client, time});
    response.setHeader('Set-Cookie', tokenName + '=' + token +
      '; Secure; HttpOnly; Path=/; SameSite=Strict; Max-Age=' + lifetime / 1000);
    response.writeHead(204).end();
  }
  function consume(client, cookie = '') {
    const prefix = tokenName + '=';
    const value = cookie.split(';').map(x => x.trim()).find(x => x.startsWith(prefix))?.slice(prefix.length);
    const grant = pending.get(value);
    if (!grant || grant.client !== client || grant.expires <= now()) return false;
    pending.delete(value);
    return true;
  }
  function begin(client) {
    if (full(client)) return null;
    active.set(client, (active.get(client) ?? 0) + 1);
    count++;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const left = active.get(client) - 1;
      if (left > 0) active.set(client, left);
      else active.delete(client);
      count--;
    };
  }
  return { issue, consume, begin };
}
