/**
 * Studio's side of the bridge's `agentRuns` capability: a host (FormLogic)
 * can open a project with a request for the agent, and hears how the agent is
 * doing. The host takes the person to Studio to watch their app being built,
 * and holds its own "review" and "close" while a run writes.
 */

import { hostedAgentRunsVersion, reportHostedAgentProgress, reportHostedAgentStatus, type HostedAgentProgress, type HostedAgentStatus, type HostedBrief, type HostedRunCommand } from '@softn/editor-shared/hostedEditor';
import { useAIStore } from '../../stores/aiStore';
import { useWorkspaceStore } from '../../stores/workspaceStore';
import type { AgentRunRecord, PendingQuestion } from './types';
import { activeAgentRunId, answerAgentQuestion, continueAgentRun, isRunLive, startAgentRun, stopAgentRun } from './runAgent';
import { randomUUID } from '@softn/bundle-format/crypto';

/**
 * Put the host's request in the chat as the person's message and start a run
 * for it, with the chat open so the run shows. Returns the run, or null (and
 * does nothing) while a run is already going.
 */
export function startRunFromBrief(brief: HostedBrief, showChat = true): Promise<void> | null {
  const ai = useAIStore.getState();
  if (ai.agentState === 'building') return null;
  ai.addMessage({
    id: randomUUID(),
    role: 'user',
    content: brief.prompt,
    timestamp: Date.now(),
  });
  const ws = useWorkspaceStore.getState();
  // setLeftPanel toggles a panel that is already open, so it is only called when the chat is not showing.
  if (showChat && (ws.leftPanel !== 'ai' || !ws.leftPanelExpanded)) ws.setLeftPanel('ai');
  return startAgentRun({ kind: brief.kind });
}

/** The newest run in the chat, if there is one. */
function latestRun(): AgentRunRecord | undefined {
  const { messages } = useAIStore.getState();
  for (let i = messages.length - 1; i >= 0; i--) {
    const run = messages[i].run;
    if (run) return run;
  }
  return undefined;
}

const questionIds = new WeakMap<PendingQuestion, string>();
function confirmationId(question?: PendingQuestion): string | undefined {
  if (!question?.confirm) return undefined;
  let id = questionIds.get(question);
  if (!id) { id = randomUUID(); questionIds.set(question, id); }
  return id;
}

/** Acknowledge the actual controller action immediately. Inference continues asynchronously. */
export function controlHostedRun(runId: string, command: HostedRunCommand, questionId?: string): { accepted: true } {
  const run = latestRun();
  if (!run || run.id !== runId || activeAgentRunId() !== runId || !isRunLive(runId)) throw new Error('This Studio run is no longer active.');
  if (command === 'stop' && ['running', 'waiting', 'paused'].includes(run.status)) {
    stopAgentRun(runId);
  } else if (command === 'continue' && ['paused', 'stopped', 'failed'].includes(run.status) && useAIStore.getState().agentState !== 'building') {
    void continueAgentRun(runId);
  } else if ((command === 'confirm' || command === 'decline') && run.status === 'waiting' && run.question?.confirm &&
      questionId === confirmationId(run.question)) {
    void answerAgentQuestion(runId, command === 'confirm');
  } else {
    throw new Error('This run has changed. Check its current status before trying again.');
  }
  return { accepted: true };
}

/** Start from Narrator's composer, acknowledging once Studio has created its run. */
export function startHostedPrompt(brief: HostedBrief): { accepted: true; runId: string } {
  const previous = latestRun();
  if (['running', 'paused', 'waiting'].includes(currentAgentStatus().state)) {
    throw new Error('Send this message to the current run.');
  }
  void startRunFromBrief(brief, false);
  const started = latestRun();
  if (!started || started.id === previous?.id) {
    throw new Error(useAIStore.getState().lastFailure?.message || 'Studio could not start this request.');
  }
  return { accepted: true, runId: started.id };
}

/** Where the agent is, as the host hears it. */
export function currentAgentStatus(): HostedAgentStatus {
  const { agentState, currentStep } = useAIStore.getState();
  const run = latestRun();
  if (agentState === 'building') return { state: 'running', step: currentStep || undefined };
  if (!run) return { state: 'idle' };
  // A run the store no longer drives (the page reloaded under it) is not running here.
  const state = run.status === 'running' ? 'paused' : run.status;
  return {
    state,
    summary: run.status === 'finished' ? run.summary : undefined,
    reason: state === 'paused' || state === 'stopped' || state === 'failed' ? run.reason : undefined,
  };
}

/** A bounded public view. Tool arguments, provider reasoning and transport data stay out of the bridge. */
export function currentAgentProgress(): HostedAgentProgress | null {
  const run = latestRun();
  if (!run) return null;
  const status = currentAgentStatus();
  return {
    ...status, summary: status.summary?.slice(0, 2000), reason: status.reason?.slice(0, 1000),
    runId: run.id, role: run.role ?? (run.kind === 'build' && !run.steps ? 'planner' : 'coder'),
    steps: run.steps, prompt: run.request?.slice(0, 8000),
    plan: run.plan.slice(0, 32).map(p => ({...p, text: p.text.slice(0, 400)})),
    entries: run.entries.slice(-50).map(e => e.kind === 'text'
      ? {id: e.id, kind: e.kind, at: e.at, text: e.text.slice(0, 2000)}
      : {id: e.id, kind: e.kind, at: e.at, text: e.name, status: e.status, subject: e.subject.slice(0, 300),
        changed: e.status === 'ok' && !!e.transactionId && !e.undone,
        result: (e.changeSummary ?? (e.check ? (e.check.ok ? 'Check passed' : e.check.errors.join('\n')) : e.status === 'error' ? e.result : '')).slice(0, 800)}),
    messages: (run.messages ?? []).slice(-32).map(m => ({...m, text: m.text.slice(0, 8000)})),
    live: run.live?.text.slice(-12000), question: run.question?.question.slice(0, 1000),
    confirm: Boolean(run.question?.confirm), questionId: confirmationId(run.question),
    canContinue: isRunLive(run.id) && ['paused', 'stopped', 'failed'].includes(run.status),
  };
}

/**
 * Report the agent's status to the host whenever it changes, until the
 * returned function is called. Step text changes quickly while a run works,
 * so reports are coalesced to one every 250 ms; a run starting or ending is
 * reported at once, and a pause once it has lasted that long.
 */
export function reportAgentStatusToHost(): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let lastState = '';
  let lastProgress = '';
  const send = () => {
    timer = null;
    const status = currentAgentStatus();
    lastState = status.state;
    reportHostedAgentStatus(status);
    if (hostedAgentRunsVersion() >= 2) {
      const progress = currentAgentProgress();
      const key = JSON.stringify(progress);
      if (progress && key !== lastProgress) reportHostedAgentProgress(progress);
      lastProgress = key;
    }
  };
  const unsubscribe = useAIStore.subscribe(() => {
    const state = currentAgentStatus().state;
    // A run starting or resuming shows as running a moment before the store is building, which
    // reads as paused: only a pause that lasts past the coalescing is one to tell the host.
    if (state !== lastState && state !== 'paused') {
      if (timer) clearTimeout(timer);
      send();
      return;
    }
    if (!timer) timer = setTimeout(send, 250);
  });
  send();
  return () => { unsubscribe(); if (timer) clearTimeout(timer); };
}
