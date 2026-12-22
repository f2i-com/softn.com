/**
 * A file somebody sent, opened in the Builder, calls nobody.
 *
 * Opening a .softn file to look at it draws its first page on the canvas,
 * before a word is asked. The page is the file's own: its rules, its styles,
 * its shapes and its components' settings each have a way to name an address,
 * and one that is loaded tells whoever sent the file that it was opened, when
 * and from where. The canvas draws what is in the file and says what it left
 * out, so a listener that is really there must hear nothing at all: not as it
 * is opened, not with an element selected, and not in the Download window.
 *
 * The same addresses in a plain page are loaded first. Without that, a
 * listener that hears nothing would prove nothing.
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test, type Page } from '@playwright/test';
import { strToU8, zipSync } from 'fflate';
import { BUILDER_OPEN, openBuilderDownload } from '../helpers/editors';

let listener: http.Server;
let at = '';
const heard: string[] = [];

test.beforeAll(async () => {
  listener = http.createServer((request, response) => {
    heard.push(request.url ?? '');
    response.writeHead(200, { 'content-type': 'image/svg+xml', 'access-control-allow-origin': '*' });
    response.end('<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"><rect width="9" height="9"/></svg>');
  });
  await new Promise<void>((resolve) => listener.listen(0, '127.0.0.1', resolve));
  at = `127.0.0.1:${(listener.address() as AddressInfo).port}`;
});
test.afterAll(async () => { await new Promise((resolve) => listener.close(resolve)); });
test.beforeEach(() => { heard.length = 0; });

/** Each way to write a value that is loaded, with the letters of `url` escaped or not, and the functions that take an address as text. */
const values = (what: string): string[] => [
  `url(http://${at}/${what}-plain)`,
  `u\\72l(http://${at}/${what}-escaped)`,
  `\\75\\72\\6c(//${at}/${what}-no-scheme)`,
  `image-set('http://${at}/${what}-set' 1x)`,
  `-webkit-image-set(url(http://${at}/${what}-old-set) 1x)`,
  `var(--none, u\\72l(http://${at}/${what}-fallback))`,
];

/** An HTML page: rules, styles on elements, shapes, and the elements that load by an attribute. */
function pageOfTheFile(): { css: string; body: string } {
  const css = [
    `@import "http://${at}/import";`,
    `@font-face { font-family: theirs; src: u\\72l(http://${at}/font); }`,
    `:root { --bare: "http://${at}/bare"; --whole: u\\72l(http://${at}/whole); }`,
    '.font { font-family: theirs; }',
    '.bare { background: image-set(var(--bare) 1x); }',
    '.whole { background: var(--whole); }',
    // A block the canvas answers for its own width must not leave a function behind where it was.
    `.spliced { background: u@media (max-width: 1px) {}rl(http://${at}/spliced); }`,
  ];
  const body = ['<p class="font">a</p>', '<p class="bare">a</p>', '<p class="whole">a</p>', '<p class="spliced">a</p>'];
  for (const property of ['background-image', 'border-image', 'list-style-image', 'cursor', 'mask-image', 'filter', 'clip-path', 'content']) {
    values(`rule-${property}`).forEach((value, i) => {
      css.push(`.r-${property}-${i}, .r-${property}-${i}::before { ${property}: ${value}; }`);
      body.push(`<p class="r-${property}-${i}">a</p>`);
    });
    values(`style-${property}`).forEach((value) => body.push(`<p style="${property}: ${value}">a</p>`));
  }
  for (const attribute of ['fill', 'stroke', 'filter', 'mask', 'clip-path', 'marker-end', 'cursor']) {
    values(`shape-${attribute}`).forEach((value) => body.push(`<svg width="20" height="20"><path ${attribute}="${value}" d="M0 0L9 9 5 5" /></svg>`));
  }
  body.push(
    `<svg width="20" height="20"><image href="http://${at}/svg-image" width="9" height="9" /><use href="http://${at}/svg-use#a" /></svg>`,
    `<img src="http://${at}/img" srcset="//${at}/srcset 1x" />`,
    `<picture><source srcset="http://${at}/picture" /><img src="/\\${at}/backslash" /></picture>`,
    `<video poster="http://${at}/poster" src="http://${at}/video" autoplay></video>`,
    `<audio src="http://${at}/audio" preload="auto" controls></audio>`,
    `<iframe src="http://${at}/iframe"></iframe>`,
    `<object data="http://${at}/object"></object>`,
    `<input type="image" src="http://${at}/input" />`,
    `<table background="http://${at}/table"><tr><td>a</td></tr></table>`,
  );
  return { css: css.join('\n'), body: body.join('\n') };
}

/** SoftN's own components, each setting that takes a colour, a picture or a style. */
function componentsOfTheFile(): string {
  const out: string[] = [];
  values('component').forEach((value, i) => {
    const text = JSON.stringify(value.replace('component', `component-${i}`));
    out.push(
      `<Avatar src={${text}} name="A" />`,
      `<Badge color={${text}}>a</Badge>`,
      `<Card style={{ "background": ${text}, "--theirs": ${text} }}>a</Card>`,
      `<Progress value={4} color={${text}} />`,
      `<Divider color={${text}} />`,
      `<Icon name="check" color={${text}} />`,
      `<Timeline items={[{ "title": "a", "color": ${text}, "icon": ${text} }]} />`,
      `<SmartStats stats={[{ "label": "a", "value": 1, "color": ${text} }]} />`,
    );
  });
  out.push(
    `<Avatar src="http://${at}/avatar" name="A" />`,
    `<Image src="http://${at}/image" alt="a" />`,
    `<Image src="//${at}/image-no-scheme" alt="a" />`,
    // Each is an address of another place to a browser, which reads a backslash as a slash and lets some be missing.
    `<Image src="/\\${at}/image-backslash" alt="a" />`,
    `<Image src="http:\\\\${at}\\image-backslashes" alt="a" />`,
    `<Image src="HTTP:/${at}/image-one-slash" alt="a" />`,
    `<SmartCards data={[{ "id": 1, "title": "a", "image": "http://${at}/card" }]} title="title" image="image" />`,
  );
  return out.join('\n');
}

const file = (name: string, ui: string) => ({
  name: `${name}.softn`,
  mimeType: 'application/zip',
  buffer: Buffer.from(zipSync({
    'manifest.json': strToU8(JSON.stringify({ name, version: '1.0.0', main: 'ui/main.ui', files: { ui: ['ui/main.ui'], logic: [] } })),
    'ui/main.ui': strToU8(ui),
  })),
});

async function openInBuilder(page: Page, sent: ReturnType<typeof file>): Promise<void> {
  await page.goto('/builder/');
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: BUILDER_OPEN }).click();
  await (await chooser).setFiles(sent);
  await expect(page.getByTitle(sent.name.replace('.softn', ''), { exact: true })).toBeVisible();
}

test('the listener hears the same page where nothing holds it back', async ({ page }) => {
  const { css, body } = pageOfTheFile();
  await page.setContent(`<!DOCTYPE html><style>${css}</style>${body}`);
  await expect.poll(() => heard.length).toBeGreaterThan(40);
  // The escaped letters are the browser's to read: a check for the letters alone lets them by.
  expect(heard.some((url) => url.endsWith('-escaped'))).toBe(true);
});

for (const kind of ['a page of its own rules and shapes', 'SoftN’s own components'] as const) {
  test(`a file with ${kind} calls nobody from the Builder`, async ({ page }) => {
    const asked: string[] = [];
    page.on('request', (request) => { if (request.url().includes(at)) asked.push(request.url()); });
    const own = pageOfTheFile();
    const ui = kind === 'SoftN’s own components' ? `<App>\n${componentsOfTheFile()}\n</App>` : `<App>\n${own.body}\n</App>\n<style>\n${own.css}\n</style>`;
    await openInBuilder(page, file('Theirs', ui));
    const drawn = page.locator('[data-canvas-element-id]');
    // It is drawn, not left out whole: an empty canvas would hear nothing too.
    await expect.poll(() => drawn.count(), { timeout: 30_000 }).toBeGreaterThan(30);
    await page.waitForTimeout(1_500);
    expect([...heard, ...asked], 'as it is opened').toEqual([]);

    // Its settings beside it, and the window its file is downloaded from.
    const parts = kind === 'SoftN’s own components' ? drawn : page.locator('[data-html-region] p, [data-html-region] path');
    for (const part of [0.1, 0.5, 0.9]) {
      await parts.nth(Math.floor((await parts.count()) * part)).dispatchEvent('click');
      await expect(page.getByText('Nothing selected', { exact: true })).toHaveCount(0);
      await page.waitForTimeout(300);
    }
    await openBuilderDownload(page);
    await page.waitForTimeout(700);
    expect([...heard, ...asked], 'with an element selected, and in the Download window').toEqual([]);
  });
}
