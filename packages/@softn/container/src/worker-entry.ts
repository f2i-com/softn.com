/**
 * Dedicated Web Worker Entry (`/runtime/container-worker.js`).
 */

import { ContainerWorkerSession } from './worker-runtime';
import { prepareBindings, prepareParts } from './worker-prepare';
import type { HostToWorkerMsg, WorkerToHostMsg } from './types';

const session = new ContainerWorkerSession((msg: WorkerToHostMsg, transfer?: Transferable[]) => {
  const post = self.postMessage as unknown as (message: unknown, transfer?: Transferable[]) => void;
  if (transfer && transfer.length > 0) post(msg, transfer);
  else post(msg);
});

self.addEventListener('message', (event: MessageEvent<HostToWorkerMsg>) => {
  if (event.data?.type === 'prepare') {
    prepareBindings(event.data.runtimeUrl, event.data.bindings);
    prepareParts(event.data.runtimeUrl, event.data.parts);
    return;
  }
  void Promise.resolve(session.handleMessage(event.data)).catch((err) => {
    const msg = err instanceof Error ? err.message : String(err);
    try {
      (self.postMessage as unknown as (message: WorkerToHostMsg) => void)({
        type: 'error',
        phase: 'runtime',
        fatal: false,
        message: `Unhandled container worker error: ${msg}`,
      });
    } catch {
      // ignore postMessage failure during shutdown
    }
  });
});
