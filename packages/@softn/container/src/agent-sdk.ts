/** Types for code running inside a SoftN guest. No runtime imports needed. */
import type { AgentSchema, AgentInput, AgentStatus } from '@softn/bundle-format/agent';

export interface GuestAction {
  label: string;
  effect?: 'local' | 'game';
  inputSchema?: AgentSchema;
  enabled?(): boolean;
  /** Side-effect-free precondition evaluated immediately before a handler. */
  canRun?(args: Record<string, unknown>): boolean;
  disabledReason?: string;
  run(args: Record<string, unknown>, signal: AbortSignal): unknown;
}

export interface GuestRegistration {
  observe(): Record<string, unknown>;
  actions: Record<string, GuestAction | GuestAction['run']>;
  status?(): AgentStatus;
  canAdvance?(): boolean;
  advance?(command: {ticks: number; inputs?: AgentInput[]}, signal: AbortSignal):
    Promise<{ticksApplied: number; status?: AgentStatus}>;
  reset?(command: {seed?: number}, signal: AbortSignal): unknown;
}

export interface GuestAgent {
  readonly mode: 'app' | 'headless';
  readonly digest: string;
  readonly seed?: number;
  readonly run: number;
  register(registration: GuestRegistration): () => void;
  /** Bind existing .ui agentAction handlers or HTML data-softn-action buttons and ranges. */
  bind(registration: Pick<GuestRegistration, 'observe'> & {actions: Record<string, Omit<GuestAction, 'run'>>}): void;
  publish(): void;
  fail(code: string, feature?: string): void;
}
