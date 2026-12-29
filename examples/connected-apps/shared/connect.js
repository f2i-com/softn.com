/**
 * Another app's module, read and sent to through SoftN. Copy this file into an app that uses one.
 * What it stands on is in docs/engineering/APP_CONNECTIONS.md.
 */
import { backend } from 'softn:backend';

async function call(action, input) {
  const answer = await backend.call(action, input);
  // `code` says which: 'not-allowed', 'not-there', 'incompatible', 'unreachable' or 'wrong'.
  if (answer && answer.error) throw Object.assign(new Error(answer.error), { code: answer.code });
  return answer;
}

export const connection = (module) => ({
  /** { state: 'allowed', app } or why not, with what still waits to be sent. */
  status: () => call('connectionStatus', { module }),
  /** Has SoftN ask the person. Call it when they press something. */
  ask: () => call('connectionAsk', { module }),
  /** All rows, with the fields the person allowed. */
  async rows() {
    const all = [];
    for (let after = null; ;) {
      const { rows, next } = await call('connectionRead', { module, after });
      all.push(...rows);
      if (next === null) return all;
      after = next;
    }
  },
  /** Kept by SoftN and sent until it arrives. Send the same thing again with the same id, never with a new one. */
  send: (id, data) => call('connectionSend', { module, id, data }),
});
