/**
 * Opening the two editors on the demo, for the specs added after the gate.
 *
 * The hand-off specs each carry their own copy of this; these are the same
 * steps, kept once for the specs that only need an editor up and are not
 * about the hand-off. Both editors read `?open=` once, fetch the bundle from
 * /demos/ on the same origin, and take the parameter out of the address, so
 * the settled URL is the bare editor URL — what every "the editor stayed
 * put" assertion compares against.
 */
import { expect, type Locator, type Page } from '@playwright/test';
import { DEMO } from './demo';

/** Open the demo in Builder and wait until the toolbar carries its name. */
export async function openBuilderWithDemo(page: Page): Promise<string> {
  await page.goto(`/builder/?open=${DEMO.url}`);
  await expect(page).toHaveURL(/\/builder\/$/, { timeout: 60_000 });
  await expect(page.getByTitle(DEMO.name, { exact: true })).toBeVisible({ timeout: 60_000 });
  return page.url();
}

/** Builder's button for the app's file: in the toolbar, the name of the dialog it opens, and that dialog's own button. */
export const BUILDER_DOWNLOAD = 'Download .softn';

/** The dialog, opened from the toolbar. */
export async function openBuilderDownload(page: Page): Promise<Locator> {
  await page.getByRole('toolbar', { name: 'Project', exact: true }).getByRole('button', { name: BUILDER_DOWNLOAD, exact: true }).click();
  const dialog = page.getByRole('dialog', { name: BUILDER_DOWNLOAD, exact: true });
  await expect(dialog).toBeVisible();
  return dialog;
}

/** Builder's button that downloads the file, with its dialog opened. */
export async function builderDownload(page: Page): Promise<Locator> {
  return (await openBuilderDownload(page)).getByRole('button', { name: BUILDER_DOWNLOAD, exact: true });
}

/** The app the New dialog offers for each framework. */
const STARTER_CARDS = { 'Vanilla JS': /^Trail Pack/, React: /^Ratio Bar/, Vue: /^Swatchbook/ };

/** What opens a file in Builder: a row on the start screen, a button once a project is open. */
export const BUILDER_OPEN = /^Open($| a file)/;

/** The window that makes a new app: from Builder's start screen, or New once a project is open. */
export async function openCreateDialog(page: Page): Promise<void> {
  await page.getByRole('button', { name: /^(More choices|New)$/ }).click();
}

/** New in the Builder, and the small counting app of one framework: in `app.js`, or in the component file named. */
export async function createSmallApp(page: Page, framework: keyof typeof STARTER_CARDS, file = 'app.js'): Promise<void> {
  await openCreateDialog(page);
  const dialog = page.getByRole('dialog', { name: 'Create a new app', exact: true });
  await dialog.getByRole('button', { name: STARTER_CARDS[framework] }).click();
  await dialog.getByRole('group', { name: 'Start with', exact: true }).getByRole('radio', { name: new RegExp('^A small app.* ' + file.replace('.', '\\.') + '$') }).check();
  await dialog.getByRole('button', { name: 'Create app', exact: true }).click();
}

/**
 * Open the demo in Studio's desktop layout and wait until Run is enabled,
 * which is when the import has committed and the validator has passed it.
 */
export async function openStudioWithDemo(page: Page): Promise<string> {
  await page.goto(`/studio/?open=${DEMO.url}`);
  const run = page.getByRole('button', { name: 'Run', exact: true });
  await expect(run).toBeVisible({ timeout: 60_000 });
  await expect(run).toBeEnabled({ timeout: 30_000 });
  await expect(page).toHaveURL(/\/studio\/$/);
  return page.url();
}

/**
 * Open the demo in Studio's phone layout. There is no Run button on a phone;
 * the project's name in the compact header and the project-actions menu
 * trigger are what say the editor is up.
 */
export async function openMobileStudioWithDemo(page: Page): Promise<string> {
  await page.goto(`/studio/?open=${DEMO.url}`);
  await expect(page.getByRole('button', { name: 'Project actions' })).toBeVisible({ timeout: 60_000 });
  await expect(page.getByText(DEMO.name, { exact: true }).first()).toBeVisible({ timeout: 60_000 });
  await expect(page).toHaveURL(/\/studio\/$/);
  return page.url();
}
