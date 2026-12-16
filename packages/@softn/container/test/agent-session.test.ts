import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AgentRejection, createAgentSession, type AgentAction, type AgentManifest, type AgentSession,
  type AgentSessionOptions, type AgentSnapshot,
} from '../src/agent-session';

const action: AgentAction = {
  id: 'demo.primary', label: 'Primary', enabled: true, effect: 'local',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
};
const manifest: AgentManifest = {
  version: 1, scopes: ['observe', 'act', 'simulate', 'reset'], actions: [action.id], fields: ['clicks', 'tick', 'runId'],
};
function snapshot(clicks = 0): AgentSnapshot {
  return { state: { clicks, hidden: 'not public' }, actions: [action] };
}
function fixture(overrides: Partial<AgentSessionOptions> = {}) {
  const execute = vi.fn<AgentSessionOptions['execute']>(async () => snapshot(1));
  const dispose = vi.fn();
  const session = createAgentSession({
    appId: 'example', bundleVersion: '1', digest: 'sha256', mode: 'app', agent: manifest, isolated: true,
    granted: manifest.scopes, initial: snapshot(), execute, dispose, ...overrides,
  });
  return { execute, dispose, session };
}
function request(session: AgentSession, requestId = 'r1', expectedRevision = session.revision) {
  return { mount: session.mount, requestId, expectedRevision, action: action.id, args: {} };
}
afterEach(() => vi.useRealTimers());

describe('trusted agent session', () => {
  it('requires a host-isolated mount, opt-in, authenticated identity, explicit consent and initial readiness', async () => {
    expect(() => fixture({ isolated: false })).toThrow();
    expect(() => fixture({ agent: { ...manifest, scopes: ['act'] } })).toThrow();
    expect(() => fixture({ granted: ['act'] })).toThrow();
    expect(() => fixture({ digest: '' })).toThrow();
    expect(() => fixture({ initial: { ...snapshot(), status: 'loading' } })).toThrow();
    const { session, execute } = fixture({ granted: ['observe'] });
    expect(session.operations).toEqual(['describe', 'observe', 'listActions']);
    expect(await session.dispatch('perform', request(session))).toMatchObject({ ok: false, code: 'DENIED' });
    expect(await session.dispatch('reset')).toMatchObject({ code: 'DENIED' });
    expect(await session.dispatch('observe')).toMatchObject({ ok: true, state: { clicks: 0 }, actions: [] });
    expect(execute).not.toHaveBeenCalled();
  });

  it('binds approval to one mount and intersects scopes, action IDs, fields and registered handlers', async () => {
    const { session } = fixture({
      agent: { ...manifest, actions: ['a', 'z', 'unknown'], scopes: ['observe', 'act'] },
      initial: { ...snapshot(), actions: [{ ...action, id: 'z' }, action, { ...action, id: 'a' }] },
    });
    const other = fixture().session;
    expect(await session.dispatch('describe')).toMatchObject({
      ok: true, protocolVersion: 1, digest: 'sha256', sessionId: session.sessionId, mount: session.mount,
      revision: 0, status: 'ready', scopes: ['observe', 'act'], operations: ['describe', 'observe', 'listActions', 'perform'],
      limits: { requestsPerSecond: 10, mutations: 1024, ticks: 600 },
    });
    expect(await session.dispatch('listActions')).toMatchObject({ catalog: [{ id: 'a' }, { id: 'z' }] });
    const observed = await session.dispatch('observe');
    expect(observed.state).toEqual({ clicks: 0 });
    expect(observed.actions).toEqual(['a', 'z']);
    expect(await session.dispatch('perform', request(other))).toMatchObject({ code: 'WRONG_MOUNT' });
    expect(await session.dispatch('perform', request(session))).toMatchObject({ code: 'UNKNOWN_ACTION' });
    expect(await session.dispatch('perform', { ...request(session), action: 'unknown' })).toMatchObject({ code: 'UNKNOWN_ACTION' });
    expect(await session.dispatch('advance', {})).toMatchObject({ code: 'DENIED' });
  });

  it('fixes the implicit field list at approval and freezes changed argument schemas', async () => {
    const { session, dispose } = fixture({
      agent: { version: 1, actions: [action.id], scopes: manifest.scopes },
      initial: { state: { clicks: 0 }, actions: [action] },
    });
    session.publish(snapshot(1));
    const observed = await session.dispatch('observe');
    expect(observed.state).toEqual({ clicks: 1 });
    session.publish({ ...snapshot(), actions: [{ ...action, inputSchema: { ...action.inputSchema, properties: { value: { type: 'string' } } } }] });
    expect(session.status).toBe('failed');
    expect(dispose).toHaveBeenCalledOnce();
    expect(await session.dispatch('perform', request(session))).toMatchObject({ code: 'OUTCOME_UNKNOWN' });
  });

  it('rejects malformed input, extra keys and non-empty reads before any effects', async () => {
    const { session, execute } = fixture();
    const req = request(session);
    for (const value of [{}, { ...req, bad: true }, { ...req, args: { value: 1 } }, { ...req, args: { z: NaN } }]) {
      expect(await session.dispatch('perform', value)).toMatchObject({ code: 'INVALID_INPUT' });
    }
    expect(await session.dispatch('observe', req)).toMatchObject({ code: 'INVALID_INPUT' });
    expect(execute).not.toHaveBeenCalled();
  });

  it('coalesces concurrent duplicates and returns an immutable original receipt before checking revision', async () => {
    const { session, execute } = fixture();
    const req = request(session);
    const first = session.dispatch('perform', req);
    const second = session.dispatch('perform', { args: {}, action: req.action, expectedRevision: 0, mount: req.mount, requestId: req.requestId });
    const conflict = session.dispatch('perform', { ...req, action: 'other' });
    const result = await first;
    expect(result).toMatchObject({ ok: true, requestId: 'r1', revision: 1, state: { clicks: 1 } });
    expect(await second).toEqual(result);
    expect(await conflict).toMatchObject({ code: 'ID_CONFLICT' });
    result.state!.clicks = 100;
    session.publish(snapshot(2));
    expect(await session.dispatch('perform', req)).toMatchObject({ ok: true, revision: 1, state: { clicks: 1 } });
    expect(await session.dispatch('perform', { ...req, expectedRevision: 2 })).toMatchObject({ code: 'ID_CONFLICT' });
    expect(execute).toHaveBeenCalledExactlyOnceWith('perform', { action: action.id, args: {} }, expect.any(AbortSignal));
  });

  it('rechecks eligibility and revision at dequeue after human input and serializes observations', async () => {
    const { session, execute } = fixture();
    const old = session.dispatch('perform', request(session));
    const disabled = { ...snapshot(2), actions: [{ ...action, enabled: false, disabledReason: 'Hidden' }] };
    session.publish(disabled);
    session.publish(disabled);
    expect(await old).toMatchObject({ code: 'STALE_REVISION', revision: 1 });
    expect(await session.dispatch('perform', request(session, 'r2'))).toMatchObject({ code: 'NOT_AVAILABLE' });
    expect(execute).not.toHaveBeenCalled();
    session.publish(snapshot(2));
    execute.mockImplementationOnce(async () => {
      session.publish(snapshot(3));
      session.publish(snapshot(4));
      return snapshot(4);
    });
    const a = session.dispatch('perform', request(session, 'a'));
    const b = session.dispatch('perform', request(session, 'b'));
    const latest = session.dispatch('observe');
    expect(await a).toMatchObject({ ok: true, revision: 3, state: { clicks: 4 } });
    expect(await b).toMatchObject({ code: 'STALE_REVISION', revision: 3 });
    expect(await latest).toMatchObject({ ok: true, revision: 3, state: { clicks: 4 } });
    expect(execute).toHaveBeenCalledOnce();
  });

  it('isolates approved failures from unknown effects, redacts diagnostics and disposes once', async () => {
    const { session, execute, dispose } = fixture();
    execute.mockRejectedValueOnce(new AgentRejection('NOT_AVAILABLE'));
    const denial = await session.dispatch('perform', request(session, 'secret-request'));
    expect(denial).toMatchObject({ code: 'NOT_AVAILABLE', revision: 0 });
    expect(session.status).toBe('ready');
    execute.mockRejectedValueOnce(new Error('private path'));
    const unknown = await session.dispatch('perform', request(session));
    expect(unknown).toMatchObject({ code: 'OUTCOME_UNKNOWN', status: 'failed' });
    expect(JSON.stringify(unknown)).not.toContain('private path');
    session.resume();
    expect(await session.dispatch('perform', request(session, 'again'))).toMatchObject({ code: 'OUTCOME_UNKNOWN' });
    expect(execute).toHaveBeenCalledTimes(2);
    expect(dispose).toHaveBeenCalledOnce();
    expect(session.diagnostics()).toHaveLength(3);
    expect(JSON.stringify(session.diagnostics())).not.toMatch(/private|secret|demo\.primary|clicks/);
    session.dispose();
    session.dispose();
    expect(session.diagnostics()).toEqual([]);
    expect(dispose).toHaveBeenCalledOnce();
  });

  it('records cancelled partial ticks, aborts queued writes on pause, then permits a monotonic reset', async () => {
    const { session, execute } = fixture();
    execute.mockImplementationOnce((_op, _input, signal) => new Promise(resolve => {
      signal.addEventListener('abort', () => resolve({ state: { tick: 30, runId: 1 }, ticksApplied: 30, actions: [action] }));
    }));
    const first = session.dispatch('advance', {
      mount: session.mount, expectedRevision: 0, requestId: 'walk', inputs: ['forward'], ticks: 60,
    });
    const queued = session.dispatch('perform', request(session));
    await Promise.resolve();
    session.pause();
    expect(await first).toMatchObject({ code: 'CANCELLED', status: 'paused', ticksApplied: 30, revision: 1, tick: 30, runId: 1 });
    session.resume();
    expect(await queued).toMatchObject({ code: 'CANCELLED' });
    expect(await session.dispatch('reset', { mount: session.mount, requestId: 'again', expectedRevision: 1, seed: 42 }))
      .toMatchObject({ ok: true, revision: 2 });
    expect(execute).toHaveBeenLastCalledWith('reset', { seed: 42 }, expect.any(AbortSignal));
  });

  it('prevents old or pending callbacks from reaching another mount after immediate revocation', async () => {
    const { session, execute, dispose } = fixture();
    execute.mockImplementationOnce(() => new Promise(() => {}));
    const work = session.dispatch('perform', request(session));
    const pending = session.dispatch('observe');
    await Promise.resolve();
    session.dispose();
    expect(dispose).toHaveBeenCalledOnce();
    expect(execute.mock.calls[0][2].aborted).toBe(true);
    const next = fixture().session;
    session.publish(snapshot(123));
    session.resume();
    for (const r of await Promise.all([work, pending, session.dispatch('describe')])) {
      expect(r.code).toBe('REVOKED');
      expect(r.state).toBeUndefined();
    }
    expect(session.actions).toEqual([]);
    expect(session.operations).toEqual([]);
    expect(await next.dispatch('perform', request(session))).toMatchObject({ code: 'WRONG_MOUNT' });
    expect(await next.dispatch('observe')).toMatchObject({ state: { clicks: 0 } });
  });

  it('terminates an unresponsive worker and never assumes rollback after a deadline', async () => {
    vi.useFakeTimers();
    const { session, execute, dispose } = fixture();
    execute.mockImplementationOnce(() => new Promise(() => {}));
    const work = session.dispatch('perform', request(session));
    await vi.advanceTimersByTimeAsync(5000);
    expect(await work).toMatchObject({ code: 'OUTCOME_UNKNOWN' });
    expect(dispose).toHaveBeenCalledOnce();
    expect(execute.mock.calls[0][2].aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('preserves uncertainty when terminating a timed out transport also revokes the grant', async () => {
    vi.useFakeTimers();
    const { session, execute, dispose } = fixture();
    dispose.mockImplementationOnce(() => session.dispose());
    execute.mockImplementationOnce(() => new Promise(() => {}));
    const work = session.dispatch('perform', request(session));
    await vi.advanceTimersByTimeAsync(5000);
    expect(await work).toMatchObject({ code: 'OUTCOME_UNKNOWN' });
    expect(await session.dispatch('describe')).toMatchObject({ code: 'REVOKED' });
    expect(dispose).toHaveBeenCalledOnce();
  });

  it('allows a headless reset its full worker setup deadline', async () => {
    vi.useFakeTimers();
    const { session, execute, dispose } = fixture({ mode: 'headless' });
    execute.mockImplementationOnce(() => new Promise(resolve => setTimeout(() => resolve(snapshot()), 8000)));
    const work = session.dispatch('reset', { mount: session.mount, expectedRevision: 0, requestId: 'reset' });
    await vi.advanceTimersByTimeAsync(8000);
    expect(await work).toMatchObject({ ok: true, revision: 1 });
    expect(dispose).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('bounds pending mutations and requests without applying queued writes on cancellation', async () => {
    vi.useFakeTimers();
    const { session, execute } = fixture();
    const controller = new AbortController();
    const queued = Array.from({ length: 8 }, (_, i) => session.dispatch('perform', request(session, String(i)), controller.signal));
    const ninth = session.dispatch('perform', request(session, '9'));
    controller.abort();
    expect(await ninth).toMatchObject({ code: 'BUSY' });
    for (const r of await Promise.all(queued)) expect(r.code).toBe('CANCELLED');
    expect(execute).not.toHaveBeenCalled();
    expect((await session.dispatch('observe')).ok).toBe(true);
    expect((await session.dispatch('describe')).code).toBe('BUSY');
    await vi.advanceTimersByTimeAsync(1000);
    expect((await session.dispatch('observe')).ok).toBe(true);
  });

  it('requires a new session after 1024 mutations, retains prior receipts and bounds local diagnostics', async () => {
    vi.useFakeTimers();
    const { session, execute } = fixture();
    for (let i = 0; i < 1024; i++) {
      vi.advanceTimersByTime(101);
      const result = await session.dispatch('perform', request(session, String(i)));
      expect(result.revision).toBe(i + 1);
    }
    vi.advanceTimersByTime(1000);
    expect((await session.dispatch('perform', request(session, 'new'))).code).toBe('SESSION_LIMIT');
    expect(await session.dispatch('perform', request(session, '0', 0))).toMatchObject({ ok: true, revision: 1 });
    expect(execute).toHaveBeenCalledTimes(1024);
    expect(session.diagnostics()).toHaveLength(100);
  });
});
