/**
 * The page around an app's body (src/page-canvas.ts): the body's background is the whole
 * page's, and the margins around the body are not added to its full height.
 *
 * jsdom lays nothing out, so the body's place is given here; e2e/tests/web-container.spec.ts
 * has a real page.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { followPage, type PageCanvas } from '../src/page-canvas';
import { PAGE_BASE_CSS } from '../src/ui-css';

let box: HTMLElement, html: HTMLElement, body: HTMLElement, head: HTMLElement;
let follower: PageCanvas | null = null;
const frame = () => new Promise<void>((resolve) => setTimeout(resolve, 40));

beforeEach(() => {
  vi.stubGlobal('requestAnimationFrame', (run: () => void) => setTimeout(run, 0) as unknown as number);
  vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id));
  [box, html, body, head] = Array.from({ length: 4 }, () => document.createElement('div'));
  // As softn-app.ts makes them: no style of the app's reaches the box.
  box.style.cssText = 'all:initial!important;';
  html.append(head, body);
  box.append(html);
  document.body.append(box);
});
afterEach(() => {
  follower?.dispose();
  follower = null;
  box.remove();
  vi.unstubAllGlobals();
});
const follow = async () => {
  follower = followPage(box, html, body, [head]);
  await frame();
};
const painted = () => box.style.getPropertyValue('background-color');

describe("the page's background", () => {
  it("is the body's, and stays the body's when that changes", async () => {
    body.style.backgroundColor = 'rgb(20, 60, 50)';
    await follow();
    expect(painted()).toBe('rgb(20, 60, 50)');
    expect(box.style.getPropertyPriority('background-color')).toBe('important');
    body.style.backgroundColor = 'rgb(1, 2, 3)';
    await frame();
    expect(painted()).toBe('rgb(1, 2, 3)');
  });

  it('follows a stylesheet that arrives later, and a class on html', async () => {
    await follow();
    body.id = 'the-body';
    html.id = 'the-html';
    const sheet = document.createElement('style');
    sheet.textContent = '#the-body { background-color: rgb(9, 9, 9) } #the-html.light #the-body { background-color: rgb(250, 250, 250) }';
    head.append(sheet);
    await frame();
    expect(painted()).toBe('rgb(9, 9, 9)');
    html.className = 'light';
    await frame();
    expect(painted()).toBe('rgb(250, 250, 250)');
  });

  it("is left to html where html has one of its own, and to the host where neither has one", async () => {
    body.style.backgroundColor = 'rgb(1, 2, 3)';
    html.style.backgroundColor = 'rgb(40, 40, 40)';
    await follow();
    expect(painted()).not.toBe('rgb(1, 2, 3)');
    html.style.backgroundColor = '';
    await frame();
    expect(painted()).toBe('rgb(1, 2, 3)');
    body.style.backgroundColor = '';
    await frame();
    expect(painted()).not.toBe('rgb(1, 2, 3)');
  });

  it('is not laid on twice where the body lets some of the page through', async () => {
    body.style.backgroundColor = 'rgba(200, 0, 0, 0.5)';
    await follow();
    expect(painted()).not.toContain('200');
  });

  it('goes with the page', async () => {
    body.style.backgroundColor = 'rgb(1, 2, 3)';
    await follow();
    follower!.dispose();
    expect(painted()).not.toBe('rgb(1, 2, 3)');
  });
});

describe("the body's full height", () => {
  const fill = () => html.style.getPropertyValue('--softn-page-fill');

  it('leaves room for the margins above and below it', async () => {
    Object.defineProperty(body, 'offsetTop', { value: 80 });
    body.style.marginBottom = '10px';
    await follow();
    expect(fill()).toBe('calc(100% - 90px)');
    expect(PAGE_BASE_CSS).toContain('min-height: var(--softn-page-fill, 100%)');
  });

  it("leaves room for a last child's margin where the browser shows it below the body, and for nothing else there", async () => {
    let page = 616;
    Object.defineProperty(html, 'scrollHeight', { get: () => page });
    Object.defineProperty(body, 'offsetHeight', { value: 600 });
    body.innerHTML = '<section><p style="margin-bottom: 16px">last</p></section>';
    await follow();
    expect(fill()).toBe('calc(100% - 16px)');
    // Something the app placed 400 px below its body is no margin.
    page = 1000;
    body.className = 'open';
    await frame();
    expect(fill()).toBe('');
  });

  it('is the whole page without margins, or for a body the app has placed itself', async () => {
    await follow();
    expect(fill()).toBe('');
    Object.defineProperty(body, 'offsetTop', { value: 80 });
    body.style.position = 'absolute';
    await frame();
    expect(fill()).toBe('');
  });
});
