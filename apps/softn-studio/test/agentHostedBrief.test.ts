/**
 * A host opens Studio with a brief (the bridge's `agentRuns`): Studio puts the
 * request in the chat, runs the agent on it, and tells the host where the
 * agent is while it works. The bridge is replaced by a scripted host; the
 * loop, the tools and the VFS are real.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { HostedAgentProgress, HostedAgentStatus, HostedAIReply, HostedAIRequest } from '@softn/editor-shared/hostedEditor';

const host = vi.hoisted(() => ({
  replies: [] as Array<unknown>,
  version: 1,
  progress: [] as HostedAgentProgress[],
  statuses: [] as Array<{ state: string; step?: string; summary?: string; reason?: string }>,
}));

vi.mock('@softn/editor-shared/hostedEditor', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@softn/editor-shared/hostedEditor')>();
  return {
    ...actual,
    isHostedEditor: () => true,
    hostedAIToolsVersion: () => 1,
    hostedAgentRunsVersion: () => host.version,
    reportHostedAgentProgress: (progress: HostedAgentProgress) => host.progress.push(progress),
    requestHostedAIReply: async (request: HostedAIRequest, _signal?: AbortSignal, progress?: (text: string) => void): Promise<HostedAIReply> => {
      const reply = host.replies.shift();
      if (reply === undefined) throw new Error('The scripted host has no reply left.');
      return actual.readHostedAIReply(typeof reply === 'function' ? await reply(request, progress) : reply);
    },
    reportHostedAgentStatus: (status: HostedAgentStatus) => { host.statuses.push({ ...status }); },
  };
});

const { controlHostedRun, currentAgentProgress, currentAgentStatus, reportAgentStatusToHost, startRunFromBrief } = await import('../src/lib/agent/hostedAgent');
const { useAIStore } = await import('../src/stores/aiStore');
const { useWorkspaceStore } = await import('../src/stores/workspaceStore');
const { assertScriptsPassed, lastRun, resetAgent, seedApp, text } = await import('./helpers/agentHarness');

const FORMLOGIC = { id: 'formlogic', type: 'custom' as const, name: 'FormLogic AI', apiKey: '', modelId: 'host-default' };

beforeEach(() => {
  resetAgent(FORMLOGIC);
  seedApp();
  host.replies = [];
  host.version = 1;
  host.progress = [];
  host.statuses = [];
});
afterEach(() => {
  assertScriptsPassed();
  expect(host.replies).toEqual([]);
});

describe('a run started from the host\'s brief', () => {
  it('stops and continues the same live run from Narrator', async () => {
    host.version = 3;
    host.replies = [{ toolCalls: [{ id: 'ask', name: 'ask_user', arguments: { question: 'Which color?' } }] }];
    await startRunFromBrief({ prompt: 'Choose a color', kind: 'edit' });
    const { runId } = currentAgentProgress()!;
    expect(currentAgentProgress()).toMatchObject({ state: 'waiting', confirm: false });
    expect(() => controlHostedRun(runId, 'confirm')).toThrow();
    expect(() => controlHostedRun('another-run', 'stop')).toThrow();
    expect(controlHostedRun(runId, 'stop')).toEqual({ accepted: true });
    expect(currentAgentProgress()).toMatchObject({ state: 'stopped', canContinue: true });
    host.replies = [{ toolCalls: [{ id: 'finish', name: 'finish', arguments: { summary: 'Completed the color review.' } }] }];
    expect(controlHostedRun(runId, 'continue')).toEqual({ accepted: true });
    await vi.waitFor(() => expect(currentAgentProgress()).toMatchObject({ runId, state: 'finished', canContinue: false }));
    expect(() => controlHostedRun(runId, 'continue')).toThrow();
  });

  it('binds destructive approval to the question shown, including successive deletions in one run', async () => {
    host.version = 3;
    const { useVFSStore } = await import('../src/stores/vfsStore');
    const files = ['a', 'b', 'c', 'd', 'e'].map(name => 'ui/' + name + '.ui');
    for (const path of files) useVFSStore.getState().createFile(path, '<App/>');
    host.replies = [
      { toolCalls: files.map((path, i) => ({ id: 'delete-' + i, name: 'delete_file', arguments: { path } })) },
      { toolCalls: [{ id: 'done', name: 'finish', arguments: { summary: 'Cleaned the project.' } }] },
    ];
    await startRunFromBrief({ prompt: 'Clean the project', kind: 'edit' });
    const first = currentAgentProgress()!;
    expect(first).toMatchObject({ state: 'waiting', confirm: true, question: expect.stringContaining('ui/d.ui') });
    expect(() => controlHostedRun(first.runId, 'confirm')).toThrow();
    controlHostedRun(first.runId, 'decline', first.questionId);
    await vi.waitFor(() => expect(currentAgentProgress()?.question).toContain('ui/e.ui'));
    const second = currentAgentProgress()!;
    expect(() => controlHostedRun(second.runId, 'confirm', first.questionId)).toThrow();
    controlHostedRun(second.runId, 'confirm', second.questionId);
    await vi.waitFor(() => expect(currentAgentProgress()?.state).toBe('finished'));
    expect(useVFSStore.getState().files.has('ui/d.ui')).toBe(true);
    expect(useVFSStore.getState().files.has('ui/e.ui')).toBe(false);
  });

  it('streams the public planner and coder views while the provider is still working', async () => {
    host.version = 2;
    useAIStore.setState({modelProfile: {architect: 'host', builder: 'host', repair: 'host', vision: 'host'}});
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    host.replies = [
      async (request: HostedAIRequest, progress: (text: string) => void) => {
        expect(request.tools?.map(t => t.name)).toEqual(['update_plan']);
        expect(request.messages[0].content).toContain('You are the Planner.');
        progress('Planning the page');
        await gate;
        return {toolCalls: [{id: 'plan', name: 'update_plan', arguments: {items: [{text: 'Write a header', status: 'active'}]}}]};
      },
      (request: HostedAIRequest) => {
        expect(request.messages[0].content).toContain('You are the Coder.');
        expect(request.tools?.some(t => t.name === 'write_file')).toBe(true);
        return {toolCalls: [{id: 'write', name: 'write_file', arguments: {path: 'banner.txt', content: 'Greetings'}}]};
      },
      {toolCalls: [{id: 'done', name: 'finish', arguments: {summary: 'Created the banner'}}]},
    ];
    const stop = reportAgentStatusToHost();
    const completion = startRunFromBrief({prompt: 'Create a banner', kind: 'build'});
    try {
      await vi.waitFor(() => expect(host.progress.some(s => s.state === 'running' && s.role === 'planner' && s.live === 'Planning the page')).toBe(true));
    } finally { release(); await completion; stop(); }
    expect(host.progress.at(-1)).toMatchObject({state: 'finished', role: 'coder', prompt: 'Create a banner', plan: [{text: 'Write a header'}]});
  });

  it('keeps the planner stage when a response omits the plan and rejects premature writes', async () => {
    host.version = 2;
    host.replies = [
      {toolCalls: [{id: 'early', name: 'write_file', arguments: {path: 'early.txt', content: 'before a plan'}}]},
      {text: 'No plan yet', toolCalls: []},
    ];
    await startRunFromBrief({prompt: 'Make a reader', kind: 'build'});
    expect(lastRun().run).toMatchObject({status: 'paused', role: 'planner', plan: [], transactions: []});
    expect(lastRun().run.reason).toContain('did not return a usable plan');
  });
  it('puts the brief in the chat as the person\'s request, opens the chat, and builds what it asks', async () => {
    host.replies = [
      { text: 'Reading the page.', toolCalls: [{ id: 'h1', name: 'read_file', arguments: { path: 'ui/main.ui' } }], stopReason: 'tool_use' },
      { text: '', toolCalls: [{ id: 'h2', name: 'edit_file', arguments: { path: 'ui/main.ui', old_string: '<Heading level={1}>Tasks</Heading>', new_string: '<Heading level={1}>Recipes</Heading>' } }], stopReason: 'tool_use' },
      { text: '', toolCalls: [{ id: 'h3', name: 'finish', arguments: { summary: 'Turned the list into a recipe box.' } }], stopReason: 'tool_use' },
    ];
    const stop = reportAgentStatusToHost();
    const run = startRunFromBrief({ prompt: 'Make this a recipe box.', kind: 'edit' });
    expect(run).not.toBeNull();
    await run;
    stop();

    const requests = useAIStore.getState().messages.filter((m) => m.role === 'user');
    expect(requests.at(-1)?.content).toBe('Make this a recipe box.');
    expect(useWorkspaceStore.getState().leftPanel).toBe('ai');
    expect(lastRun().run.status).toBe('finished');
    expect(lastRun().run.kind).toBe('edit');
    expect(text('ui/main.ui')).toContain('<Heading level={1}>Recipes</Heading>');

    // The host heard the run start, work and finish, with the summary at the end.
    const states = host.statuses.map((s) => s.state);
    expect(states[0]).toBe('idle');
    expect(states).toContain('running');
    // A run starting reads as paused for a moment in between; the host is never told it was.
    expect(states).not.toContain('paused');
    expect(host.statuses.at(-1)).toEqual({ state: 'finished', summary: expect.stringMatching(/Tasks.*Recipes.*ui\/main\.ui/), reason: undefined });
    expect(states.indexOf('running')).toBeLessThan(states.lastIndexOf('finished'));
  });

  it('does not start a second run while one is going', () => {
    useAIStore.getState().setAgentState('building');
    const before = useAIStore.getState().messages.length;
    expect(startRunFromBrief({ prompt: 'Another thing', kind: 'build' })).toBeNull();
    expect(useAIStore.getState().messages).toHaveLength(before);
    useAIStore.getState().setAgentState('idle');
  });
});

describe('the status the host hears', () => {
  it('is idle before any run, and running with the current step while one works', () => {
    expect(currentAgentStatus()).toEqual({ state: 'idle' });
    useAIStore.getState().setAgentState('building');
    useAIStore.getState().setCurrentStep('Checking the app…');
    expect(currentAgentStatus()).toEqual({ state: 'running', step: 'Checking the app…' });
    useAIStore.getState().setAgentState('idle');
    useAIStore.getState().setCurrentStep('');
  });

  it('reads a run the store no longer drives as paused, with its reason', () => {
    useAIStore.getState().addMessage({
      id: 'm-run', role: 'assistant', content: '', timestamp: Date.now(),
      run: { id: 'r1', status: 'running', reason: 'The page reloaded.', plan: [], entries: [], steps: 3, maxSteps: 40, tokens: { input: 0, output: 0 }, tokenBudget: 1000, protocol: 'hosted', transactions: [], startedAt: Date.now() },
    });
    expect(currentAgentStatus()).toEqual({ state: 'paused', summary: undefined, reason: 'The page reloaded.' });
  });
});
