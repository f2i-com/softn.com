import type { HostTool } from '@softn/runtime-shell/webmcp';

export const permissions = {
  read: 'Inspect apps and files',
  draft: 'Edit temporary drafts',
  create: 'Create new app drafts',
  publish: 'Publish versions',
  listing: 'Change listings and artwork',
  unpublish: 'Unpublish and restore apps',
};
export type Scope = keyof typeof permissions;
export interface Pairing { id: string; code: string; client: string; expires: number; granted?: boolean }
export interface Proposal {
  operation: string; slug: string; version: number; digest: string; diff: string; warnings?: string[]; thumbnail?: string;
}
export interface EditSession {
  id: string; client: string; transport: 'webmcp' | 'mcp'; expires: number; idleExpires: number; autonomous: boolean;
  oauthClientId?: string; apps: '*' | string[]; scopes: Scope[]; pending: Proposal[];
  activity: { time: number; name: string; slug?: string | null; version?: number; status: string }[];
}
export interface Dashboard {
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
    headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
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
export async function pair(signal: AbortSignal, show: (pending: Pairing) => void) {
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
  const proof = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const pending = await post<Pairing>('pair', { challenge: base64url(new Uint8Array(proof)) }, signal);
  show(pending);
  while (Date.now() < pending.expires * 1000) {
    await new Promise<void>(resolve => {
      const done = () => { clearTimeout(timer); signal.removeEventListener('abort', done); resolve(); };
      const timer = window.setTimeout(done, 2000);
      signal.addEventListener('abort', done, { once: true });
    });
    signal.throwIfAborted();
    if (Date.now() >= pending.expires * 1000) break;
    const claim = await post<{ waiting: true } | (Access & { token: string })>('claim', { id: pending.id, verifier }, signal);
    if ('waiting' in claim && claim.waiting) continue;
    if ('token' in claim) return {
      connection: authority(false, claim.token, claim.session.expires, signal),
      access: { session: claim.session, tools: claim.tools },
    };
  }
  throw new AccessError(410, 'This pairing code expired. Request a new one.');
}

const operationScopes: Record<string, Scope> = {
  list_apps: 'read', list_files: 'read', read_file: 'read', review_changes: 'draft',
  edit_files: 'draft', create_app: 'create', publish_version: 'publish',
  update_listing: 'listing', set_thumbnail: 'listing', unpublish_app: 'unpublish', restore_app: 'unpublish',
};

// WebMCP and the manual form share this admission check. Draft file strings
// may be larger than normal app observations. PHP enforces each tool schema.
function toolArguments(value: unknown): value is Record<string, unknown> {
  let room = 262144, entries = 1024;
  function data(node: unknown, depth: number): boolean {
    if (--entries < 0 || depth > 4) return false;
    if (typeof node === 'string') return (room -= node.length) >= 0;
    if (!node || typeof node !== 'object') return typeof node === 'boolean' || Number.isFinite(node);
    const array = Array.isArray(node);
    const proto = Object.getPrototypeOf(node);
    if (array ? proto !== Array.prototype : proto !== null && proto !== Object.prototype) return false;
    const keys = Reflect.ownKeys(node);
    if (array && (keys.pop() !== 'length' || keys.length !== node.length)) return false;
    return keys.length <= 64 && keys.every((key, i) => {
      if (typeof key !== 'string' || (array ? key !== String(i) : !/^[A-Za-z][A-Za-z0-9]{0,47}$/.test(key))) return false;
      const prop = Object.getOwnPropertyDescriptor(node, key);
      return Boolean(prop?.enumerable && 'value' in prop && data(prop.value, depth + 1));
    });
  }
  return !!value && typeof value === 'object' && !Array.isArray(value) && data(value, 0);
}

export type Receipt = { code?: string; requestId?: string; [key: string]: unknown };
export function editingTools(connection: Authority, { tools, session }: Access,
  report: (operation: string, result?: Receipt) => void): HostTool[] {
  let busy = false;
  return tools.filter(t => Object.hasOwn(operationScopes, t.name) && session.scopes.includes(operationScopes[t.name]))
    .map(({name, description, inputSchema}) => {
      const readOnly = operationScopes[name] === 'read' || name === 'review_changes';
      return {
        name: 'softn_' + name, description, readOnly,
        inputSchema: { ...inputSchema, properties: {
          ...(inputSchema.properties ?? {}),
          requestId: { type: 'string', pattern: '^[A-Za-z0-9_.:-]{1,128}$',
            description: 'Reuse only when retrying an identical request after a lost response.' },
        } },
        async execute(input, abort) {
          if (connection.signal.aborted || Date.now() >= session.expires * 1000) return { code: 'REVOKED' };
          if (document.hidden || window.top !== window) return { code: 'INACTIVE' };
          if (abort?.aborted) return { code: 'CANCELLED' };
          if (busy) return { code: 'BUSY' };
          if (!toolArguments(input)) return { code: 'INVALID_INPUT' };
          const { requestId = crypto.randomUUID(), ...args } = input;
          if (typeof requestId !== 'string' || !/^[a-zA-Z0-9._:-]{1,128}$/.test(requestId)) return { code: 'INVALID_REQUEST_ID' };
          if (Object.keys(args).some(key => !Object.hasOwn(inputSchema.properties ?? {}, key))) return { code: 'INVALID_INPUT' };
          busy = true;
          report(name);
          let receipt: Receipt;
          try {
            const { result } = await connection.post<{result: object}>('call', { name, arguments: args, requestId }, abort);
            receipt = { ok: true, ...result, requestId };
          } catch (err) {
            receipt = err instanceof AccessError
              ? { ok: false, code: 'REQUEST_FAILED', error: err.message, requestId }
              : { ok: false, code: readOnly ? 'REQUEST_INTERRUPTED' : 'OUTCOME_UNKNOWN', requestId };
          } finally {
            busy = false;
          }
          if (connection.signal.aborted) return { code: 'REVOKED' };
          report(name, receipt);
          return receipt;
        },
      };
    });
}
