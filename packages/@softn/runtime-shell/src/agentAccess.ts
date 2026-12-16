export const permissions = {
  read: 'Inspect apps and files',
  draft: 'Edit temporary drafts',
  create: 'Create new app drafts',
  publish: 'Publish versions',
  listing: 'Change listings and artwork',
  unpublish: 'Unpublish and restore apps',
};
export type Scope = keyof typeof permissions;
export type StudioPurpose = 'studio' | 'studio-game' | 'studio-app';
export interface ProjectInfo { id:string; name:string; mode:StudioPurpose; latest:string }
export interface Pairing {
  id: string; code: string; client: string; expires: number; granted?: boolean;
  purpose?: StudioPurpose | 'checkpoint'; mode?: StudioPurpose;
}
export interface Proposal {
  operation: string; slug: string; version: number; digest: string; diff: string; warnings?: string[]; thumbnail?: string;
}
export interface EditSession {
  purpose?: Pairing['purpose']; project?: ProjectInfo;
  id: string; client: string; transport: 'webmcp' | 'mcp'; expires: number; idleExpires: number; autonomous: boolean;
  oauthClientId?: string; apps: '*' | string[]; scopes: Scope[]; pending: Proposal[];
  activity: { time: number; name: string; slug?: string | null; version?: number; status: string }[];
}
export interface Dashboard {
  projects?: ProjectInfo[];
  requests: Pairing[]; sessions: EditSession[]; apps: { slug: string; name: string; hidden: boolean }[];
  recent?: (Pick<EditSession, 'id' | 'client' | 'transport' | 'activity'> & {ended: number})[];
}
interface Tool { name: string; description: string; inputSchema: Record<string, unknown> & {properties?: object} }
export interface Access { session: EditSession; tools: Tool[] }
export interface Authority {
  signal: AbortSignal;
  expires: number;
  post<T>(verb: string, body?: object, signal?: AbortSignal): Promise<T>;
  download?(id: string, digest: string): Promise<Blob>;
}

export class AccessError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

// Credentials exist only inside the authentication and request closures.
// No cookie, URL parameter, tool argument or saved React state carries one.
function request(verb: string, body: object, signal: AbortSignal | undefined,
  headers: Record<string, string> = {}, keepalive = false): Promise<Response> {
  const timeout = AbortSignal.timeout(30_000);
  return fetch('/api/admin/agent/' + verb, {
    method: 'POST', mode: 'same-origin', credentials: 'omit', redirect: 'error',
    cache: 'no-store', referrerPolicy: 'no-referrer', keepalive,
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    ...(verb === 'studio' && body instanceof FormData
      ? { headers, body }
      : { headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) }),
  });
}

async function post<T>(verb: string, body: object, signal: AbortSignal | undefined,
  headers: Record<string, string> = {}, keepalive = false): Promise<T> {
  const response = await request(verb, body, signal, headers, keepalive);
  const data = await response.json().catch(() => null);
  if (!response.ok || data?.ok !== true) {
    const message = !response.ok && response.status === 404 && ['pair','login'].includes(verb)
      ? 'Agent editing is disabled on this directory.'
      : verb === 'login' ? 'Could not sign in. Check the password and try again.'
      : typeof data?.error === 'string' ? data.error.slice(0, 300) : 'The directory could not complete this request.';
    throw new AccessError(response.status, message);
  }
  return data;
}

function authority(owner: boolean, token: string, expires: number, signal: AbortSignal): Authority {
  if (!token || typeof token !== 'string' || !Number.isSafeInteger(expires)) {
    throw new AccessError(401, 'A session could not be opened.');
  }
  const header = owner ? 'X-SoftN-Owner' : 'X-SoftN-Session';
  const end = () => {
    void post(owner ? 'logout' : 'stop', {}, undefined, { [header]: token }, true).catch(() => {});
    token = '';
  };
  if (signal.aborted) end();
  else signal.addEventListener('abort', end, { once: true });
  return {
    signal, expires,
    download: owner ? async (id, digest) => {
      signal.throwIfAborted();
      const response = await request('download', {id, digest}, signal, { [header]: token });
      if (!response.ok || response.headers.get('Content-Type')?.split(';')[0] !== 'application/octet-stream') {
        throw new AccessError(response.status, 'The exact draft could not be downloaded. Refresh the proposal and try again.');
      }
      return response.blob();
    } : undefined,
    post(verb, body = {}, abort) {
      signal.throwIfAborted();
      return post(verb, body, abort ? AbortSignal.any([signal, abort]) : signal, { [header]: token });
    },
  };
}

export async function login(password: string, signal: AbortSignal) {
  const { token, expires } = await post<{ token: string; expires: number }>('login', { password }, signal);
  return authority(true, token, expires, signal);
}

function base64url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export async function pair(signal: AbortSignal, show: (pending: Pairing) => void, purpose?: Pairing['purpose'], mode?: StudioPurpose) {
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const proof = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const pending = await post<Pairing>('pair', { challenge: base64url(new Uint8Array(proof)), purpose, mode }, signal);
  if (pending.purpose !== purpose || pending.mode !== mode) {
    throw new AccessError(409, 'This directory does not support the requested Studio session.');
  }
  show(pending);
  while (Date.now() < pending.expires * 1000) {
    await new Promise<void>(resolve => {
      const done = () => { clearTimeout(timer); signal.removeEventListener('abort', done); resolve(); };
      const timer = window.setTimeout(done, 2000);
      signal.addEventListener('abort', done, { once: true });
    });
    signal.throwIfAborted();
    if (Date.now() >= pending.expires * 1000) break;
    const claim = await post<{ waiting: true } | (Access & { token: string; categories?: string[] })>('claim', { id: pending.id, verifier }, signal);
    if ('waiting' in claim && claim.waiting) continue;
    if ('token' in claim) {
      const session = claim.session;
      const invalidScopes = purpose === 'checkpoint' ?
        !mode || session.project?.mode !== mode || session.scopes.length !== 0 || claim.tools.length !== 0 :
        session.scopes.length !== 2 || !session.scopes.includes('create') || !session.scopes.includes('publish');
      if (session.purpose !== purpose || (purpose && (session.autonomous !== false ||
          (purpose === 'studio-app' && (!Array.isArray(claim.categories) || !claim.categories.length ||
            claim.categories.some(id => typeof id !== 'string' || id.length > 80))) ||
          !Array.isArray(session.apps) || session.apps.length !== 0 || invalidScopes))) {
        void post('stop', {}, undefined, { 'X-SoftN-Session': claim.token }, true).catch(() => {});
        throw new AccessError(403, 'Expected a restricted Game Studio grant. Pair again.');
      }
      return {
        connection: authority(false, claim.token, session.expires, signal),
        access: { session, tools: claim.tools },
        categories: purpose === 'studio-app' ? claim.categories : undefined,
      };
    }
  }
  throw new AccessError(410, 'This pairing code expired. Request a new one.');
}
