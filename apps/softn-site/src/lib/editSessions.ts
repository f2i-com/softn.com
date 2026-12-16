import type { HostTool } from '@softn/runtime-shell/webmcp';

import { AccessError, type Access, type Authority, type Scope } from '@softn/runtime-shell/agentAccess';
export * from '@softn/runtime-shell/agentAccess';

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
