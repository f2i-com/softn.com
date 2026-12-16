// @vitest-environment node
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { editingTools, login, pair, type Access } from '../src/lib/editSessions';

const json = (data: object) => Response.json({ok: true, ...data});
const access = (): Access => ({
  session: {id: 'sample', client: 'browser', transport: 'webmcp', expires: Math.floor(Date.now()/1000) + 120,
    idleExpires: Math.floor(Date.now()/1000) + 120, scopes: ['read', 'draft'], autonomous: false,
    apps: ['example'], activity: [], pending: []},
  tools: ['list_apps', 'edit_files', 'update_listing', 'unsupported'].map(name => ({
    name, description: name, inputSchema: {properties: {slug: {}, files: {}}},
  })),
});
const directory = vi.fn<(path: string, init: RequestInit) => Promise<Response>>();
beforeEach(() => {
  vi.stubGlobal('window', globalThis);
  vi.stubGlobal('top', globalThis);
  vi.stubGlobal('document', {hidden: false});
  vi.stubGlobal('fetch', directory);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.resetAllMocks();
});

describe('temporary editing transport', () => {
  it('keeps owner authentication in one closure and signs out on abort', async () => {
    directory.mockResolvedValueOnce(json({token: 'owner-placeholder', expires: 2_000_000_000}))
      .mockResolvedValueOnce(json({sessions: []})).mockResolvedValueOnce(json({}));
    const controller = new AbortController();
    const client = await login('test input', controller.signal);
    await client.post('manage');
    controller.abort();
    expect(directory.mock.calls.map(([url]) => url)).toEqual([
      '/api/admin/agent/login', '/api/admin/agent/manage', '/api/admin/agent/logout',
    ]);
    expect(directory.mock.calls[0][1]).toMatchObject({
      credentials: 'omit', redirect: 'error', cache: 'no-store', mode: 'same-origin',
      method: 'POST', body: JSON.stringify({password: 'test input'}),
    });
    expect(directory.mock.calls[1][1]).toMatchObject({headers: {'X-SoftN-Owner': 'owner-placeholder'}, body: '{}'});
    expect(directory.mock.calls[2][1]).toMatchObject({keepalive: true, headers: {'X-SoftN-Owner': 'owner-placeholder'}});
    expect(JSON.stringify(client)).not.toContain('placeholder');
    expect(() => client.post('manage')).toThrow();
  });

  it('shows the pending code before presenting a fresh PKCE verifier and keeps the resulting grant out of tool outputs', async () => {
    vi.useFakeTimers();
    const pending = {code: '0123ABCD', id: 'test', expires: Date.now()/1000 + 120};
    directory.mockResolvedValueOnce(json(pending))
      .mockResolvedValueOnce(json({waiting: true}))
      .mockResolvedValueOnce(json({token: 'temporary-placeholder', ...access()}))
      .mockResolvedValueOnce(json({result: {apps: []}})).mockResolvedValueOnce(json({}));
    const controller = new AbortController();
    const show = vi.fn();
    const connected = pair(controller.signal, show);
    await vi.waitFor(() => expect(show).toHaveBeenCalledWith(expect.objectContaining(pending)));
    expect(directory).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(4100);
    const grant = await connected;
    const {verifier} = JSON.parse(String(directory.mock.calls[1][1].body));
    expect(verifier).toMatch(/^[a-zA-Z0-9_-]{43}$/);
    expect(JSON.parse(String(directory.mock.calls[0][1].body))).toEqual({
      challenge: createHash('sha256').update(verifier).digest('base64url'),
    });
    expect(grant.connection.download).toBeUndefined();
    expect(JSON.stringify(grant)).not.toContain('temporary-placeholder');
    const [list] = editingTools(grant.connection, grant.access, () => {});
    const result = await list.execute({requestId: 'sample-1'});
    expect(result).toEqual({ok: true, apps: [], requestId: 'sample-1'});
    expect(directory.mock.calls[3][1]).toMatchObject({
      headers: {'X-SoftN-Session': 'temporary-placeholder'},
      body: JSON.stringify({name: 'list_apps', arguments: {}, requestId: 'sample-1'}),
    });
    controller.abort();
    expect(directory.mock.calls[4][0]).toBe('/api/admin/agent/stop');
  });

  it('refuses an older server or a general editing grant when requesting Studio review', async () => {
    vi.useFakeTimers();
    const pending = {code:'0123ABCD', id:'test', expires:Date.now()/1000 + 120};
    const show = vi.fn();
    const {signal} = new AbortController();
    directory.mockResolvedValueOnce(json(pending))
      .mockResolvedValueOnce(json({...pending, purpose:'studio'}))
      .mockResolvedValueOnce(json({token:'other', ...access()}))
      .mockResolvedValueOnce(json({}));
    await expect(pair(signal, show, 'studio')).rejects.toThrow(/does not support/);
    expect(show).not.toHaveBeenCalled();
    const refused = expect(pair(signal, show, 'studio')).rejects.toThrow(/restricted Game Studio grant/);
    await vi.waitFor(() => expect(show).toHaveBeenCalledOnce());
    await vi.advanceTimersByTimeAsync(2100);
    await refused;
    expect(directory.mock.calls[3][0]).toEqual('/api/admin/agent/stop');
    expect(directory.mock.calls[3][1].headers).toEqual({'Content-Type':'application/json', 'X-SoftN-Session':'other'});
  });

  it('filters scopes and refuses hidden, cancelled, oversized, malformed, expired and revoked requests before transport', async () => {
    const post = vi.fn();
    const controller = new AbortController();
    const grant = access();
    const tools = editingTools({signal: controller.signal, post, expires: grant.session.expires}, grant, vi.fn());
    expect(tools.map(t => t.name)).toEqual(['softn_list_apps', 'softn_edit_files']);
    const [, edit] = tools;
    const getter = vi.fn();
    for (const input of [
      null, [], {password: 'no'}, {files: [{text: 'x'.repeat(262145)}]},
      {files: [Object.defineProperty({}, 'text', {get: getter, enumerable: true})]},
    ]) expect(await edit.execute(input)).toMatchObject({code: 'INVALID_INPUT'});
    expect(getter).not.toHaveBeenCalled();
    expect(await edit.execute({requestId: 'bad request'})).toMatchObject({code: 'INVALID_REQUEST_ID'});
    expect(await edit.execute({}, AbortSignal.abort())).toMatchObject({code: 'CANCELLED'});
    vi.stubGlobal('document', {hidden: true});
    expect(await edit.execute({})).toMatchObject({code: 'INACTIVE'});
    vi.stubGlobal('document', {hidden: false});
    grant.session.expires = 0;
    expect(await edit.execute({})).toMatchObject({code: 'REVOKED'});
    grant.session.expires = Date.now()/1000 + 120;
    controller.abort();
    expect(await edit.execute({})).toMatchObject({code: 'REVOKED'});
    expect(post).not.toHaveBeenCalled();
  });

  it('serializes tool calls and never retries an interrupted edit automatically', async () => {
    const post = vi.fn().mockRejectedValueOnce(new Error('sensitive detail'));
    const [list, edit] = editingTools({signal: new AbortController().signal, post, expires: 2_000_000_000}, access(), vi.fn());
    const first = edit.execute({requestId: 'retry-id', files: [{path: 'a.png', base64: 'YWJj'}]});
    expect(await list.execute({})).toMatchObject({code: 'BUSY'});
    expect(await first).toEqual({ok: false, code: 'OUTCOME_UNKNOWN', requestId: 'retry-id'});
    expect(post).toHaveBeenCalledTimes(1);
  });
});
