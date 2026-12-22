/**
 * Agent's start page, for the specs that need a project of their own there:
 * a file opened from it, or the brief filled in.
 *
 * What the start page offers are finished apps. A spec that edits one handler
 * and watches one number wants less than that, so the small counting apps the
 * editors write new projects from are made here, by the same module, and
 * opened as a person's own file is.
 */
import { fileURLToPath } from 'node:url';
import { expect, type Page } from '@playwright/test';
import { createServer } from 'vite';
import { starterVendorsPlugin } from '../../scripts/build/starter-vendors.mjs';
import { containerBundle } from './bundle';

const SMALL_APPS = {
  'Vanilla JS': { id: 'vanilla', name: 'Trail log', component: 'vanilla' },
  React: { id: 'react', name: 'Practice set', component: 'react-jsx' },
  Vue: { id: 'vue', name: 'Reading log', component: 'vue-sfc' },
} as const;
export type SmallApp = keyof typeof SMALL_APPS;

/** One of them as a .softn: with its code in `app.js`, or in its component file (App.jsx, App.vue). */
export async function smallApp(framework: SmallApp, component = false): Promise<Buffer> {
  // The module's templates and libraries are Vite imports, so Vite reads them.
  const server = await createServer({
    configFile: false, root: fileURLToPath(new URL('../..', import.meta.url)), appType: 'custom', logLevel: 'error',
    plugins: [starterVendorsPlugin()], server: { middlewareMode: true, hmr: false, watch: null }, optimizeDeps: { noDiscovery: true },
  });
  try {
    const { createWebStarter } = await server.ssrLoadModule('/packages/@softn/editor-shared/src/webStarters.ts');
    const files: { path: string; content: string }[] = await createWebStarter(SMALL_APPS[framework][component ? 'component' : 'id']);
    return containerBundle(Object.fromEntries(files.map(({ path, content }) => [path, content])));
  } finally {
    await server.close();
  }
}

/** Open a file from the start page, as a person would, and wait for the editor. */
export async function openFileInAgent(page: Page, name: string, buffer: Buffer): Promise<void> {
  const open = page.getByRole('button', { name: 'Open a file', exact: true });
  await expect(open).toBeVisible({ timeout: 60_000 });
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), open.click()]);
  await chooser.setFiles({ name, mimeType: 'application/zip', buffer });
  await expect(open).toHaveCount(0, { timeout: 60_000 });
}

export async function openSmallAppInAgent(page: Page, framework: SmallApp, component = false): Promise<void> {
  await openFileInAgent(page, SMALL_APPS[framework].name + '.softn', await smallApp(framework, component));
}

/** The brief's folded part: its pages, its data and what it is written in. */
export async function openBriefFold(page: Page): Promise<void> {
  await page.locator('.st-brief-more > summary').click();
  await expect(page.locator('#brief-pages')).toBeVisible();
}
