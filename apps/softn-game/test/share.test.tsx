// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { makeNode } from '@softn/game';
import { OpenIn } from '../src/OpenIn';
import { projectFromBundle } from '../src/restore';
import { scene, stubBrowser } from './editorHarness';

const stage = vi.hoisted(() => vi.fn());
// On the site every tool has the same origin. In development each has a port of its own.
const together = vi.hoisted(() => vi.fn(() => true));
vi.mock('@softn/bundle-format/handoff', async load => ({ ...await load<object>(), stageBundleHandoff: stage, sameOriginTarget: together }));

let root: Root, host: HTMLElement;
beforeEach(() => {
  stubBrowser();
  vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: () => 'blob:picture', revokeObjectURL() {} }));
  stage.mockReset().mockResolvedValue({ id: 'c'.repeat(32) });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); vi.unstubAllGlobals(); });
const game = scene('Harbour', [makeNode('box', 'crate')]);
const button = (name: string) => [...host.querySelectorAll('button')].find(b => b.textContent!.trim().startsWith(name))!;
async function choose(name: string, picture: () => Promise<Uint8Array | undefined>, download = () => {}) {
  await act(async () => root.render(<OpenIn project={game} download={download} picture={picture}/>));
  await act(async () => button('Share').click());
  await act(async () => button(name).click());
  // React renders what happened when an act ends, so wait in several.
  for (let i = 0; i < 100 && !host.querySelector('.transfer-content :is(a, [role=alert])'); i++) {
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
  }
}

it('hands the game, its name and its picture to the publish page', async () => {
  const cover = new Uint8Array([1, 2, 3]);
  await choose('Publish to SoftN', async () => cover);
  const [bytes, name, source, target, , extra] = stage.mock.calls[0];
  expect([name, source, target, extra]).toEqual(['Harbour', 'game', 'publish', { picture: cover }]);
  expect(projectFromBundle(bytes).nodes).toEqual(game.nodes);
  expect(host.querySelector('a.play')!.getAttribute('href')).toMatch(/\/publish\?from=handoff&handoff=c{32}$/);
  expect(host.querySelector('dialog img')!.getAttribute('src')).toBe('blob:picture');
});

it('publishes without a picture when there is none to take, and takes none for the other tools', async () => {
  await choose('Publish to SoftN', async () => { throw new Error('no 3D view'); });
  expect(stage.mock.calls[0][5]).toEqual({ picture: undefined });
  expect(host.querySelector('dialog img')).toBeNull();
  await act(async () => host.querySelector<HTMLButtonElement>('dialog button')!.click());
  const picture = vi.fn(async () => undefined);
  await choose('Play in Runtime', picture);
  expect(picture).not.toHaveBeenCalled();
  expect(stage.mock.calls[1][3]).toBe('runtime');
});

it('says so when the tools do not share an origin, and stages nothing', async () => {
  together.mockReturnValueOnce(false);
  await choose('Continue in Builder', async () => undefined);
  expect(host.querySelector('[role=alert]')!.textContent).toContain('Download the .softn file and open it in Builder');
  expect(stage).not.toHaveBeenCalled();
});

it('offers the file when the browser keeps nothing', async () => {
  stage.mockResolvedValue(undefined);
  const download = vi.fn();
  await choose('Publish to SoftN', async () => undefined, download);
  expect(host.querySelector('[role=alert]')!.textContent).toContain('Browser storage is unavailable or full');
  await act(async () => [...host.querySelectorAll('dialog button')].find(b => b.textContent === 'Download .softn')!.dispatchEvent(new MouseEvent('click', { bubbles: true })));
  expect(download).toHaveBeenCalledOnce();
});
