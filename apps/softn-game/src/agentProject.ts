import { inspectAgent, type AgentManifest } from '@softn/bundle-format/agent';
import type { GameProject } from '@softn/game';

export const gameAgent: AgentManifest = {
  version: 1, mode: 'headless', scopes: ['observe', 'act', 'simulate', 'reset'],
  actions: ['game.interact'],
  fields: ['status', 'runId', 'tick', 'scene', 'terminal', 'score', 'player', 'nearby',
    'truncated', 'inventory', 'objectives', 'events', 'replayable', 'publicState'],
};

// The editor only emits this fixed profile. An imported or edited manifest
// with fewer permissions must never be silently expanded on re-export.
export function isGameAgent(value: unknown) {
  const { agent } = inspectAgent(value);
  const matches = (a: string[], b: string[]) => a.length === b.length && a.every(item => b.includes(item));
  return agent?.mode === 'headless' && matches(agent.scopes, gameAgent.scopes) &&
    matches(agent.actions, gameAgent.actions) && matches(agent.fields ?? [], gameAgent.fields!);
}

export function agentBlocker(project: GameProject) {
  if (project.backend) return 'Use a local project without a backend for isolated simulation.';
  if (project.levels?.some(link => link.url)) return 'Embed every linked level to simulate without network access.';
}

// Advisory authoring checks only. All scripts still execute in ZIPP with
// capabilities denied. A static scan cannot certify arbitrary code.
export function replayWarning(code = '') {
  return /\b(?:Math\.random|crypto\.|Date\b|performance\.now|setTimeout|setInterval|requestAnimationFrame|fetch\b|WebSocket|localStorage|indexedDB)/.test(code)
    ? 'This script uses external state, time or randomness. Replay may differ.' : undefined;
}
