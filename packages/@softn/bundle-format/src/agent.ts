/**
 * SoftN Agent Bridge v1. Data and validation shared by packers and hosts.
 * The host owns authorisation, sessions, and transport. No guest code runs here.
 */
export const AGENT_LIMITS = Object.freeze({
  requestBytes: 16 * 1024, observationBytes: 64 * 1024, depth: 8, actions: 100, nearby: 64,
  pending: 8, requestsPerSecond: 10, mutations: 1024, ticks: 600, deadlineMs: 5000,
  setupMs: 30000, diagnostics: 100,
});

const scopes = ['observe', 'act', 'simulate', 'reset'] as const;
const inputs = ['forward', 'backward', 'left', 'right', 'jump'] as const;
const statuses = ['preparing', 'ready', 'advancing', 'loading', 'paused', 'failed', 'disposed'] as const;

export type AgentScope = typeof scopes[number];
export type AgentInput = typeof inputs[number];
export type AgentStatus = typeof statuses[number];
export type AgentMutation = 'perform' | 'advance' | 'reset';
export type AgentOperation = 'describe' | 'observe' | 'listActions' | AgentMutation;
export type AgentErrorCode =
  | 'INVALID_INPUT' | 'UNKNOWN_ACTION' | 'NOT_AVAILABLE' | 'OUT_OF_RANGE' | 'DENIED'
  | 'REVOKED' | 'WRONG_MOUNT' | 'BUSY' | 'NOT_READY' | 'CANCELLED' | 'INTERNAL'
  | 'ID_CONFLICT' | 'STALE_REVISION' | 'OUTCOME_UNKNOWN' | 'UNSUPPORTED_FEATURE'
  | 'SESSION_LIMIT';

export interface AgentManifest {
  version: 1;
  scopes: AgentScope[];
  actions: string[];
  /** Top-level public state fields. Defaults to the initial publication's keys. */
  fields?: string[];
  mode?: 'app' | 'headless';
  /** Start the archive's own JS/TS API with a fresh, disposable database. */
  backend?: 'temporary';
}

/** The supported subset of JSON Schema deliberately excludes references, regexes and code. */
export type AgentProperty =
  | { type: 'number' | 'integer'; minimum?: number; maximum?: number }
  | { type: 'boolean' }
  | { type: 'string'; minLength?: number; maxLength?: number; enum?: string[] };

export interface AgentSchema {
  type: 'object';
  properties: Record<string, AgentProperty>;
  required?: string[];
  additionalProperties: false;
}

export interface AgentAction {
  id: string;
  label: string;
  effect: 'local' | 'game';
  enabled: boolean;
  disabledReason?: string;
  inputSchema: AgentSchema;
}

export interface AgentSnapshot {
  state: Record<string, unknown>;
  actions: AgentAction[];
  status?: AgentStatus;
  ticksApplied?: number;
}

export interface AgentCommand {
  action?: string;
  args?: Record<string, unknown>;
  ticks?: number;
  inputs?: AgentInput[];
  seed?: number;
}

export interface AgentRequest extends AgentCommand {
  mount: string;
  requestId: string;
  expectedRevision: number;
}

export interface AgentResult {
  ok: boolean;
  mount: string;
  revision: number;
  requestId?: string;
  status?: AgentStatus;
  code?: AgentErrorCode;
  correlationId?: string;
  sessionId?: string;
  protocolVersion?: 1;
  appId?: string;
  bundleVersion?: string;
  digest?: string;
  mode?: string;
  scopes?: AgentScope[];
  fields?: string[];
  operations?: AgentOperation[];
  limits?: typeof AGENT_LIMITS;
  state?: Record<string, unknown>;
  actions?: string[];
  catalog?: AgentAction[];
  ticksApplied?: number;
  tick?: number;
  runId?: number;
}

function check(condition: unknown): asserts condition {
  if (!condition) throw new TypeError('Invalid agent data');
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function closed(value: unknown, keys: string[]): value is Record<string, unknown> {
  return record(value) && Object.keys(value).every(k => keys.includes(k));
}

const unsafe = new Set(['__proto__', 'prototype', 'constructor']);
const idPattern = /^[A-Za-z][A-Za-z0-9_.-]{0,95}$/;
const requestPattern = /^[A-Za-z0-9_.:-]{1,96}$/;
function id(value: unknown): value is string {
  return typeof value === 'string' && idPattern.test(value) && !unsafe.has(value);
}

/**
 * Canonicalise as we validate. Measure UTF-8 as we go, including punctuation.
 * Object entries are own enumerable data properties. Never call toJSON or a getter.
 */
export function agentJson(value: unknown, limit: number = AGENT_LIMITS.requestBytes): string {
  const encoder = new TextEncoder();
  const path = new Set<object>();
  let remaining = limit;
  function spend(bytes: number) {
    remaining -= bytes;
    check(remaining >= 0);
  }
  function primitive(v: unknown) {
    const json = JSON.stringify(v);
    spend(encoder.encode(json).length);
    return json;
  }
  function walk(v: unknown, depth: number): string {
    check(depth <= AGENT_LIMITS.depth);
    if (v === null || typeof v === 'boolean' || Number.isFinite(v)) return primitive(v);
    if (typeof v === 'string') {
      check(v.length <= 4096);
      return primitive(v);
    }
    check(typeof v === 'object' && !path.has(v));
    const array = Array.isArray(v);
    const proto = Object.getPrototypeOf(v);
    check(array ? proto === Array.prototype : proto === Object.prototype || proto === null);
    check(!Object.getOwnPropertySymbols(v).length);
    const keys = Object.getOwnPropertyNames(v);
    if (array) check(keys.pop() === 'length' && keys.length === v.length);
    else keys.sort();
    check(keys.length <= 2048);
    spend(2 + Math.max(0, keys.length - 1) + (array ? 0 : keys.length));
    path.add(v);
    const children = keys.map((key, i) => {
      check(!unsafe.has(key) && key.length <= 128 && (!array || key === String(i)));
      const desc = Object.getOwnPropertyDescriptor(v, key);
      check(desc?.enumerable && 'value' in desc);
      return (array ? '' : primitive(key) + ':') + walk(desc.value, depth + 1);
    });
    path.delete(v);
    return array ? '[' + children.join(',') + ']' : '{' + children.join(',') + '}';
  }
  return walk(value, 0);
}

function unique(value: unknown, max: number): value is unknown[] {
  return Array.isArray(value) && value.length <= max && new Set(value).size === value.length;
}

/** Invalid or unknown declarations disable the bridge without disabling the application. */
export function inspectAgent(value: unknown): { agent?: AgentManifest; reason?: string } {
  if (value === undefined) return {};
  try {
    const v: unknown = JSON.parse(agentJson(value));
    check(record(v));
    if (v.version !== 1) return { reason: 'Unsupported manifest.agent version. Agent access is disabled.' };
    check(closed(v, ['version', 'scopes', 'actions', 'fields', 'mode', 'backend']));
    check(v.backend === undefined || v.backend === 'temporary');
    check(unique(v.scopes, scopes.length) && v.scopes.includes('observe') &&
      v.scopes.every(s => scopes.includes(s as AgentScope)));
    check(unique(v.actions, AGENT_LIMITS.actions) && v.actions.every(id));
    if (v.fields !== undefined) check(unique(v.fields, 100) && v.fields.every(id));
    check(v.mode === undefined || v.mode === 'app' || v.mode === 'headless');
    return { agent: v as unknown as AgentManifest };
  } catch {
    return { reason: 'Invalid manifest.agent declaration. Agent access is disabled.' };
  }
}

function inRange(v: unknown, min: number, max: number): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= max;
}

function validProperty(p: unknown): boolean {
  if (!record(p)) return false;
  if (p.type === 'boolean') return closed(p, ['type']);
  if (p.type === 'number' || p.type === 'integer') {
    return closed(p, ['type', 'minimum', 'maximum']) &&
      (p.minimum === undefined || Number.isFinite(p.minimum)) &&
      (p.maximum === undefined || Number.isFinite(p.maximum)) &&
      (p.minimum === undefined || p.maximum === undefined || Number(p.minimum) <= Number(p.maximum));
  }
  if (p.type !== 'string' || !closed(p, ['type', 'minLength', 'maxLength', 'enum'])) return false;
  const min = p.minLength === undefined ? 0 : p.minLength;
  const max = p.maxLength === undefined ? 4096 : p.maxLength;
  return inRange(min, 0, 4096) && inRange(max, min, 4096) &&
    (p.enum === undefined || (unique(p.enum, 64) && p.enum.length > 0 &&
      p.enum.every(s => shortLabel(s) && [...s].length >= min && [...s].length <= max)));
}

function validSchema(schema: unknown): schema is AgentSchema {
  if (!closed(schema, ['type', 'properties', 'required', 'additionalProperties']) ||
      schema.type !== 'object' || schema.additionalProperties !== false) return false;
  const props = schema.properties;
  return record(props) && Object.keys(props).length <= 32 &&
    Object.entries(props).every(([key, p]) => id(key) && validProperty(p)) &&
    (schema.required === undefined || (unique(schema.required, 32) &&
      schema.required.every(k => id(k) && Object.prototype.hasOwnProperty.call(props, k))));
}

/** Evaluate an already validated, closed action schema on every invocation. */
export function validateAgentArgs(schema: AgentSchema, args: Record<string, unknown>): AgentErrorCode | undefined {
  if (schema.required?.some(k => !Object.prototype.hasOwnProperty.call(args, k))) return 'INVALID_INPUT';
  for (const [key, value] of Object.entries(args)) {
    if (!Object.prototype.hasOwnProperty.call(schema.properties, key)) return 'INVALID_INPUT';
    const p = schema.properties[key];
    if (p.type === 'boolean') {
      if (typeof value !== 'boolean') return 'INVALID_INPUT';
    } else if (p.type === 'string') {
      if (typeof value !== 'string' || (p.enum && !p.enum.includes(value))) return 'INVALID_INPUT';
      const length = [...value].length;
      if (length < (p.minLength ?? 0) || length > (p.maxLength ?? 4096)) return 'OUT_OF_RANGE';
    } else {
      if (typeof value !== 'number' || !Number.isFinite(value) ||
          (p.type === 'integer' && !Number.isSafeInteger(value))) return 'INVALID_INPUT';
      if (value < (p.minimum ?? -Infinity) || value > (p.maximum ?? Infinity)) return 'OUT_OF_RANGE';
    }
  }
}

const credential = /\bbearer\s+\S+|-----BEGIN [^\r\n]*PRIVATE KEY-----|\b(?:password|passwd|secret|credential|token|authorization|cookie|(?:api|private|access|session)[ _-]?key)\s*[:=]\s*\S+/i;

/** Enum values are also shown in the host and copied into browser tool schemas.
 * Reject unsafe metadata instead of changing a value the guest expects to receive. */
function shortLabel(text: unknown): text is string {
  return typeof text === 'string' && text.trim().length > 0 && text.length <= 160 &&
    !/[<>\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(text) && !credential.test(text);
}

const sensitive = /password|passwd|secret|credential|token|authorization|cookie|apikey|privatekey|accesskey|sessionkey|bearer/i;
function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redact);
  if (record(value)) {
    for (const key of Object.keys(value)) {
      value[key] = sensitive.test(key.replace(/[^a-z]/gi, '')) ? '[redacted]' : redact(value[key]);
    }
  }
  if (typeof value === 'string' && credential.test(value)) return '[redacted]';
  return value;
}

/** Copy out the validated publication. No references into the guest or its transport survive. */
export function readAgentSnapshot(value: unknown, fields?: readonly string[]): AgentSnapshot {
  const v: unknown = JSON.parse(agentJson(value, AGENT_LIMITS.observationBytes));
  check(closed(v, ['state', 'actions', 'status', 'ticksApplied']) && record(v.state));
  check(v.status === undefined || statuses.includes(v.status as AgentStatus));
  check(v.ticksApplied === undefined || inRange(v.ticksApplied, 0, AGENT_LIMITS.ticks));
  const ids = new Set<string>();
  check(Array.isArray(v.actions) && v.actions.length <= AGENT_LIMITS.actions);
  for (const action of v.actions) {
    check(closed(action, ['id', 'label', 'effect', 'enabled', 'disabledReason', 'inputSchema']));
    check(id(action.id) && !ids.has(action.id) && shortLabel(action.label));
    check(action.effect === 'local' || action.effect === 'game');
    check(typeof action.enabled === 'boolean' && validSchema(action.inputSchema));
    if (action.disabledReason !== undefined) check(shortLabel(action.disabledReason));
    ids.add(action.id);
  }
  for (const key of Object.keys(v.state)) {
    if (fields && !fields.includes(key)) delete v.state[key];
    else check(id(key));
  }
  redact(v.state);
  if (Array.isArray(v.state.nearby) && v.state.nearby.length > AGENT_LIMITS.nearby) {
    v.state.nearby.length = AGENT_LIMITS.nearby;
    v.state.nearbyTruncated = true;
  }
  agentJson(v, AGENT_LIMITS.observationBytes);
  return v as unknown as AgentSnapshot;
}

const envelope = ['mount', 'requestId', 'expectedRevision'];

/** Input must already be a detached copy from agentJson. */
export function validAgentRequest(op: AgentMutation, v: unknown): v is AgentRequest {
  if (!record(v) || typeof v.mount !== 'string' || !requestPattern.test(v.mount) ||
      typeof v.requestId !== 'string' || !requestPattern.test(v.requestId) ||
      !inRange(v.expectedRevision, 0, Number.MAX_SAFE_INTEGER)) return false;
  switch (op) {
    case 'perform':
      return closed(v, [...envelope, 'action', 'args']) && id(v.action) && record(v.args);
    case 'advance': {
      if (!closed(v, [...envelope, 'ticks', 'inputs']) || !inRange(v.ticks, 1, AGENT_LIMITS.ticks)) return false;
      const keys = v.inputs === undefined ? [] : v.inputs;
      return unique(keys, inputs.length) && keys.every(k => inputs.includes(k as AgentInput)) &&
        !(keys.includes('left') && keys.includes('right')) &&
        !(keys.includes('forward') && keys.includes('backward'));
    }
    case 'reset':
      return closed(v, [...envelope, 'seed']) && (v.seed === undefined || inRange(v.seed, 0, 0xffffffff));
    default: return false;
  }
}

function objectSchema(properties: Record<string, unknown>, required: string[]) {
  return { type: 'object', properties, required, additionalProperties: false };
}

/** Only host-approved IDs and argument schemas appear in these tools. */
export function toolSchema(op: AgentOperation, actions: AgentAction[] = []): Record<string, unknown> {
  const identifier = { type: 'string', minLength: 1, maxLength: 96, pattern: requestPattern.source };
  const base = {
    mount: identifier, requestId: identifier,
    expectedRevision: { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
  };
  switch (op) {
    case 'perform':
      return {
        ...objectSchema({ ...base, action: { type: 'string', enum: actions.map(a => a.id) }, args: { type: 'object' } },
          [...envelope, 'action', 'args']),
        oneOf: actions.map(a => ({ properties: { action: { const: a.id }, args: a.inputSchema } })),
      };
    case 'reset':
      return objectSchema({ ...base, seed: { type: 'integer', minimum: 0, maximum: 0xffffffff } }, [...envelope]);
    case 'advance':
      return objectSchema({
        ...base, ticks: { type: 'integer', minimum: 1, maximum: AGENT_LIMITS.ticks },
        inputs: { type: 'array', items: { type: 'string', enum: [...inputs] }, maxItems: inputs.length, uniqueItems: true },
      }, [...envelope, 'ticks']);
    default: return objectSchema({}, []);
  }
}
