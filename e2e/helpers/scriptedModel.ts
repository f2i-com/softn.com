import { expect, test, type Page } from '@playwright/test';

/** One turn of the model: what it says, and the tool it calls. */
export type ModelTurn = readonly [tool: string, input: object, says?: string];

/**
 * A model that follows a script, served as LM Studio would serve one. Agent does the rest
 * itself: its tools edit the project and its previews run under ZIPP. `results` fills with
 * what the tools answered.
 */
export async function connectScriptedModel(page: Page, turns: readonly ModelTurn[]): Promise<string[]> {
  const endpoint = 'http://127.0.0.1:18001';
  const model = 'game-test';
  let turn = 0;
  const results: string[] = [];
  await page.route(endpoint + '/**', async route => {
    const request = route.request();
    const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS' };
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (request.url().endsWith('/models')) return route.fulfill({ headers, json: { data: [{ id: model }] } });
    const body = request.postDataJSON();
    const latest = body.messages.at(-1);
    if (latest.role === 'tool') results.push(latest.content);
    const call = turns[turn++];
    if (!call) return route.fulfill({ status: 400, headers, json: { error: 'Unexpected extra model turn' } });
    const tool = { index: 0, id: 'call_' + turn, type: 'function', function: { name: call[0], arguments: JSON.stringify(call[1]) } };
    const chunks = [
      { index: 0, delta: { role: 'assistant', content: call[2] ?? 'Next: ' + call[0] + '.' }, finish_reason: null },
      { index: 0, delta: { tool_calls: [tool] }, finish_reason: null },
      { index: 0, delta: {}, finish_reason: 'tool_calls' },
    ];
    await route.fulfill({ headers, contentType: 'text/event-stream',
      body: chunks.map(choice => 'data: ' + JSON.stringify({ choices: [choice] }) + '\n\n').join('') + 'data: [DONE]\n\n' });
  });

  const click = (name: string) => page.getByRole('button', { name, exact: true }).first().click();
  await page.goto('/studio/');
  test.skip(!await page.evaluate(() => typeof OffscreenCanvas !== 'undefined' &&
    Boolean(new OffscreenCanvas(1, 1).getContext('webgl2'))), 'Requires 3D acceleration');
  await click('Connect');
  await page.getByText('Local model', { exact: true }).first().click();
  await page.getByText('LM Studio', { exact: true }).first().click();
  await page.getByLabel('Server address', { exact: true }).fill(endpoint);
  await page.getByRole('dialog').getByRole('button', { name: 'Connect', exact: true }).click();
  await page.getByText(model, { exact: true }).first().click();
  await click('Save and use');
  await expect(page.locator('.softn-make-note')).toContainText(model);
  return results;
}
