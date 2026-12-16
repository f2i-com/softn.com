import { describe, expect, it } from 'vitest';
import { createBundle } from '../src/builder';
import { openBundleArchive } from '../src/zip';
import { validateBundleBytes } from '../src/validation';
import {
  agentJson, inspectAgent, readAgentSnapshot, toolSchema, validAgentRequest, validateAgentArgs,
  type AgentAction, type AgentManifest,
} from '../src/agent';

const declaration: AgentManifest = {
  version: 1, scopes: ['observe', 'act'], actions: ['demo.set'], fields: ['progress'], mode: 'app',
};

const action: AgentAction = {
  id: 'demo.set', label: 'Set progress', enabled: true, effect: 'local',
  inputSchema: {
    type: 'object', properties: { value: { type: 'integer', minimum: 0, maximum: 100 } },
    required: ['value'], additionalProperties: false,
  },
};

describe('manifest.agent', () => {
  it('round trips the optional declaration through both packer forms', async () => {
    for (const input of [{ agent: declaration }, { manifest: { agent: declaration } },
      { agent: { ...declaration, backend: 'temporary' as const } }]) {
      const bundle = await createBundle({ name: 'Example', ...input }).addText('index.html', '<body></body>').build();
      expect(validateBundleBytes(bundle.bytes).valid).toBe(true);
      const archive = openBundleArchive(bundle.bytes);
      const parsed = JSON.parse(new TextDecoder().decode(archive.read('manifest.json')!));
      expect(inspectAgent(parsed.agent)).toEqual({ agent: input.agent ?? declaration });
      archive.release();
    }
    expect(inspectAgent(undefined)).toEqual({});
  });

  it('warns when opening a future declaration but rejects it during strict packaging', async () => {
    const builder = createBundle({ name: 'Future', manifest: { agent: { version: 2 } } }).addText('index.html', '');
    await expect(builder.build()).rejects.toThrow('manifest.agent version');
    const built = await builder.build({ strict: false });
    expect(built.inspection.problem).toBeNull();
    expect(built.inspection.report).toContainEqual(expect.objectContaining({ level: 'warn', text: expect.stringContaining('manifest.agent') }));
    expect(validateBundleBytes(built.bytes).valid).toBe(false);
  });

  it('fails closed for malformed scopes, duplicate IDs and ambient capability claims', () => {
    for (const fields of [
      { scopes: ['publish'] }, { scopes: ['act'] }, { scopes: ['observe', 'observe'] }, { mode: 'global' },
      { backend: true }, { backend: 'hosted' }, { backend: 'persistent' }, { backend: { mode: 'api' } },
      { actions: ['a', 'a'] }, { actions: ['constructor'] }, { actions: ['a()'] }, { fields: ['__proto__'] },
      { actions: Array.from({ length: 101 }, (_, i) => 'a' + i) }, { authorized: true }, { version: 0 },
    ]) {
      expect(inspectAgent({ ...declaration, ...fields })).toEqual({ reason: expect.any(String) });
    }
  });
});

describe('bounded JSON wire data', () => {
  it('sorts recursively and measures UTF-8 bytes including escapes and punctuation', () => {
    const payload = { z: [{ yes: true, no: null }, '\n😄'], a: 10 };
    const expected = '{"a":10,"z":[{"no":null,"yes":true},"\\n😄"]}';
    const bytes = new TextEncoder().encode(expected).length;
    expect(agentJson(payload, bytes)).toBe(expected);
    expect(() => agentJson(payload, bytes - 1)).toThrow();
    expect(() => agentJson(Array(8).fill('😄'.repeat(1024)))).toThrow();
  });

  it('rejects non-JSON data and depth bombs without invoking guest accessors', () => {
    let invoked = false;
    const getter = { get value() { invoked = true; return 'bad'; } };
    const cycle: unknown[] = [];
    cycle.push(cycle);
    for (const value of [
      getter, cycle, BigInt(4), Infinity, NaN, undefined, new Date(), new Map(),
      { toJSON() { invoked = true; } }, JSON.parse('{"__proto__":1}'), { x: { constructor: 1 } },
      Object.create({ a: 1 }), new Array(2), Object.assign([], { x: true }), { [Symbol('x')]: 1 },
      [[[[[[[[[1]]]]]]]]], 'x'.repeat(4097),
    ]) expect(() => agentJson(value)).toThrow();
    expect(invoked).toBe(false);
  });

  it('drops private fields, redacts nested credentials, bounds nearby entities and detaches copies', () => {
    const value = {
      state: {
        publicData: { api_key: 'never share', deep: [{ text: 'Bearer private' }], token: 'never share' },
        bank: 'never share', nearby: Array.from({ length: 67 }, (_, i) => ({ id: 'entity' + i })),
      },
      actions: [action],
    };
    const result = readAgentSnapshot(value, ['publicData', 'nearby']);
    expect(result.state).toMatchObject({
      publicData: { api_key: '[redacted]', deep: [{ text: '[redacted]' }], token: '[redacted]' },
      nearbyTruncated: true,
    });
    expect(result.state.nearby).toHaveLength(64);
    expect(result.state).not.toHaveProperty('bank');
    expect(value.state.nearby).toHaveLength(67);
    expect(value.state.publicData.api_key).toBe('never share');
    expect(() => readAgentSnapshot({ state: { data: Array(20).fill('x'.repeat(4000)) }, actions: [] })).toThrow();
  });

  it('rejects invalid publications, malicious metadata and schemas outside the closed subset', () => {
    const read = (changes: object) => readAgentSnapshot({ state: {}, actions: [{ ...action, ...changes }] });
    for (const change of [
      { id: 'a.' + 'x'.repeat(100) }, { enabled: 'yes' }, { label: '<script>ok()</script>' },
      { disabledReason: 'line\nbreak' }, { effect: 'publish' }, { handler: 'eval()' },
    ]) expect(() => read(change)).toThrow();
    for (const change of [
      { additionalProperties: true }, { required: ['x'] }, { required: ['value', 'value'] }, { $ref: 'https://example.org' },
      { properties: { value: { type: 'string', pattern: '.+' } } }, { properties: { value: { type: 'array' } } },
      { properties: { value: { type: 'number', minimum: 5, maximum: 4 } } },
    ]) expect(() => read({ inputSchema: { ...action.inputSchema, ...change } })).toThrow();
    expect(() => readAgentSnapshot({ state: {}, actions: [action, action] })).toThrow();
    expect(() => readAgentSnapshot({ state: {}, actions: [], status: 'launch' })).toThrow();
    expect(() => readAgentSnapshot({ state: {}, actions: [], stack: 'path' })).toThrow();
  });

  it('checks labels, reasons and tool enum values before registration without rewriting valid choices', () => {
    const choice = (value: string, bounds: object = {}) => ({
      ...action, inputSchema: { ...action.inputSchema, properties: { value: { type: 'string', enum: [value], ...bounds } } },
    });
    const read = (entry: object) => readAgentSnapshot({ state: {}, actions: [entry] });
    for (const text of [
      '<span>untrusted</span>', 'bad\nline', 'hidden\u202evalue', 'bad\u2028line', ' ', 'x'.repeat(161),
      'Bearer private', 'API_KEY=private', 'Authorization: Basic secret', '-----BEGIN RSA PRIVATE KEY-----',
    ]) {
      expect(() => read({ ...action, label: text })).toThrow();
      expect(() => read({ ...action, disabledReason: text })).toThrow();
      expect(() => read(choice(text))).toThrow();
    }
    for (const bounds of [{ minLength: null }, { maxLength: null }]) {
      expect(() => read(choice('valid', bounds))).toThrow();
    }
    const safe = choice('Café 🌊', { minLength: 6, maxLength: 6 });
    expect(read(safe).actions[0]).toEqual(safe);
  });
});

describe('tool inputs', () => {
  it('uses closed host schemas without guest labels and checks every value at dispatch', () => {
    for (const op of ['observe', 'listActions', 'describe'] as const) {
      expect(toolSchema(op)).toEqual({ type: 'object', properties: {}, required: [], additionalProperties: false });
    }
    const schema = toolSchema('perform', [action]);
    expect(schema).toMatchObject({ oneOf: [{ properties: { action: { const: action.id }, args: action.inputSchema } }] });
    expect(JSON.stringify(schema)).not.toContain(action.label);
    expect(validateAgentArgs(action.inputSchema, { value: 75 })).toBeUndefined();
    expect(validateAgentArgs(action.inputSchema, { value: 75, bad: 1 })).toBe('INVALID_INPUT');
    expect(validateAgentArgs(action.inputSchema, { value: 75.1 })).toBe('INVALID_INPUT');
    expect(validateAgentArgs(action.inputSchema, { value: 101 })).toBe('OUT_OF_RANGE');
    expect(validateAgentArgs(action.inputSchema, {})).toBe('INVALID_INPUT');
    const strings = {
      ...action.inputSchema,
      properties: { value: { type: 'string' as const, enum: ['😄', 'long'], maxLength: 1 }, enabled: { type: 'boolean' as const } },
    };
    expect(validateAgentArgs(strings, { value: '😄' })).toBeUndefined();
    expect(validateAgentArgs(strings, { value: 'long' })).toBe('OUT_OF_RANGE');
    expect(validateAgentArgs(strings, { value: 'x' })).toBe('INVALID_INPUT');
    expect(validateAgentArgs(strings, { value: '😄', enabled: 0 })).toBe('INVALID_INPUT');
  });

  it('requires the correct envelope, valid seed, tick count and compatible held inputs', () => {
    const base = { mount: 'm1', requestId: 'r1', expectedRevision: 0 };
    for (const ticks of [0, 601, -1, 2.1, Infinity, NaN, '2']) expect(validAgentRequest('advance', { ...base, ticks })).toBe(false);
    for (const inputs of [['forward', 'backward'], ['left', 'right'], ['jump', 'jump'], ['bad'], null]) {
      expect(validAgentRequest('advance', { ...base, ticks: 60, inputs })).toBe(false);
    }
    expect(validAgentRequest('advance', { ...base, ticks: 600, inputs: ['forward', 'jump'] })).toBe(true);
    expect(validAgentRequest('advance', { ...base, ticks: 1, action: 'jump' })).toBe(false);
    expect(validAgentRequest('perform', { ...base, action: action.id, args: { value: 75 } })).toBe(true);
    expect(validAgentRequest('perform', { ...base, action: action.id })).toBe(false);
    expect(validAgentRequest('reset', { ...base, seed: 42 })).toBe(true);
    expect(validAgentRequest('reset', { ...base, seed: 2 ** 32 })).toBe(false);
    expect(validAgentRequest('reset', { ...base, expectedRevision: -1 })).toBe(false);
    expect(validAgentRequest('reset', { requestId: 'r1' })).toBe(false);
  });
});
