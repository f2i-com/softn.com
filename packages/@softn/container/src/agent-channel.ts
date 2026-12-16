import type { ContainerManifest, HostToWorkerMsg, SoftNContainerOptions } from './types';

export type AgentSend = (message: Extract<HostToWorkerMsg, {type:'agent-command'|'agent-cancel'}>) => void;

/** Private association, deliberately absent from the custom element and its attributes.
 * Only the isolated mount factory constructs these options. */
export interface AgentChannel {
  mode: 'app' | 'headless';
  digest: string;
  seed?: number;
  nextRun(): number;
  open(manifest: ContainerManifest, digest: string): void;
  report(json: string, send: AgentSend): void;
  stop(): void;
}
export const agentChannels = new WeakMap<SoftNContainerOptions, AgentChannel>();
