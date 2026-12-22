/** @vitest-environment jsdom */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as hosted from '@softn/editor-shared/hostedEditor';
import { AIChat } from '../src/components/ai/AIChat';
import { executeTool } from '../src/lib/agent/executeTool';
import { canReviewPublish } from '../src/lib/agent/publishReview';
import { startAgentRun } from '../src/lib/agent/runAgent';
import { anthropicTools, openAITools, textProtocolGuide } from '../src/lib/agent/tools';
import { useVFSStore, useWorkspaceStore } from '../src/stores';
import { assertScriptsPassed, fakeProvider, lastRun, nodeEnvironment, resetAgent, resultsIn, say, seedApp } from './helpers/agentHarness';

let host: HTMLDivElement;
let root: Root;
const prepare = { name: 'prepare_publish', input: {} };
const finish = { name: 'finish', input: { summary: 'Please review the listing.' } };
const buttons = (name: string) => [...document.querySelectorAll('button')].filter(b => b.textContent?.trim() === name);

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  resetAgent();
  seedApp();
  localStorage.clear();
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  localStorage.clear();
  vi.restoreAllMocks();
  assertScriptsPassed();
  resetAgent();
});

it('checks the live project, then requires a separate review and submit outside the provider conversation', async () => {
  const editKey = 'a'.repeat(40);
  localStorage.setItem('softn.site.editKeys', JSON.stringify({ privateListing: editKey }));
  const provider = fakeProvider('anthropic', [{ calls: [prepare] }, { calls: [finish] }]);
  say('Publish this app to SoftN');
  await act(async () => { await startAgentRun(); });
  expect(lastRun().run.status).toBe('finished');
  expect(provider.count()).toBe(2);
  expect(resultsIn(provider.bodies[1])).toContain('Nothing has been uploaded');
  expect(JSON.stringify(provider.bodies)).not.toContain(editKey);
  expect(JSON.stringify(provider.bodies)).not.toContain('privateListing');
  const api = vi.fn().mockResolvedValueOnce(Response.json({ ok: true, categories: [{ id: 'tools', name: 'Tools' }] }));
  vi.stubGlobal('fetch', api);
  act(() => root.render(<AIChat />));
  expect(buttons('Review publishing')).toHaveLength(1);
  expect(api).not.toHaveBeenCalled();
  await act(async () => buttons('Review publishing')[0].click());
  expect(api.mock.calls.map(([url]) => url)).toEqual(['/api/categories']);
  const dialog = document.querySelector('[role=dialog]')!;
  expect(dialog.textContent).not.toContain(editKey);
  // Nothing in this app points to a category, and none is chosen for it.
  expect(buttons('Publish').at(-1)!.disabled).toBe(true);
  act(() => dialog.querySelector<HTMLInputElement>('fieldset input[value=tools]')!.click());
  expect(buttons('Publish').at(-1)!.disabled).toBe(false);
  api.mockResolvedValueOnce(Response.json({
    ok: true, app: { slug: 'tasks', name: 'Tasks', version: 1, urls: { page: '/app/tasks', run: '/play/tasks' } }, editKey,
  }));
  await act(async () => buttons('Publish').at(-1)!.click());
  expect(api.mock.calls.map(([url]) => url)).toEqual(['/api/categories', '/api/apps']);
  expect(api.mock.calls[1][1].body.get('bundle').size).toBeGreaterThan(0);
  expect(dialog.textContent).toContain('Tasks is live');
  expect(dialog.textContent).not.toContain(editKey);
  expect(JSON.stringify(lastRun())).not.toContain(editKey);
  expect(useWorkspaceStore.getState().consoleOutput.join(' ')).not.toContain(editKey);
  act(() => buttons('Keep editing')[0].click());
  expect(buttons('Review publishing')).toHaveLength(0);
});

it('drops the review after a new revision, project switch or change of run', async () => {
  fakeProvider('anthropic', [{ calls: [prepare, finish] }]);
  say('Submit the current app');
  await act(async () => { await startAgentRun(); });
  const id = lastRun().run.id;
  const files = useVFSStore.getState().files;
  expect(canReviewPublish(id, files)).toBe(true);
  expect(canReviewPublish(id + '2', files)).toBe(false);
  expect(canReviewPublish(id, new Map(files))).toBe(false);
  useWorkspaceStore.setState({ projectId: 'other' });
  expect(canReviewPublish(id, files)).toBe(false);
});

it('rejects credentials, forced submission, hosted editors, stale checks and invalid apps', async () => {
  const ctx = { seen: new Map(), env: nodeEnvironment, blueprint: null, newTransactionId: () => 'unexpected' };
  const call = (input = {}) => executeTool({ ...prepare, id: '1', input }, ctx);
  expect((await call({ slug: 'test', editKey: 'secret', submit: true })).isError).toBe(true);
  const hostedCheck = vi.spyOn(hosted, 'isHostedEditor').mockReturnValue(true);
  expect((await call()).isError).toBe(true);
  hostedCheck.mockRestore();
  const result = call();
  useVFSStore.getState().hydrateFiles([{ path: 'manifest.json', content: '{}' }]);
  expect((await result).isError).toBe(true);
  expect((await call()).isError).toBe(true);
  for (const mode of ['web', 'legacy-ui'] as const) {
    expect(anthropicTools(mode).some(t => t.name === prepare.name)).toBe(true);
    expect(openAITools(mode).some(t => t.function.name === prepare.name)).toBe(true);
    expect(textProtocolGuide(mode)).toContain(prepare.name);
  }
});
