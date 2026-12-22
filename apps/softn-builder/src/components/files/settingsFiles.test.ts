// @vitest-environment jsdom
/**
 * manifest.json and permission.json are listed in the Builder as they are in
 * Agent: in one closed group after the app's own files, by the same name.
 *
 * The Builder did not list them at all, so the same app had eight files in one
 * editor and six in the other. It writes them itself, so they are to read, and
 * what is shown is what a download has.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { strFromU8, unzipSync } from 'fflate';
import { useProjectStore } from '../../stores/projectStore';
import { buildProjectBundle } from '../../utils/buildProjectBundle';
import { startBlankProject } from '../../utils/newProject';
import { SettingsFile } from '../editor/SettingsFile';
import { FileNavigator } from './FileNavigator';

vi.mock('../editor/CodeEditor', () => ({
  CodeEditor: (props: { value: string; readOnly?: boolean }) => React.createElement('pre', { 'data-read-only': props.readOnly }, props.value),
}));

let host: HTMLDivElement;
let root: Root;

const group = () => [...host.querySelectorAll<HTMLButtonElement>('button[aria-expanded]')].find((button) => button.textContent === 'Settings files')!;
const listed = () => [...host.querySelectorAll<HTMLElement>('[data-extra-file]')].map((row) => row.dataset.extraFile);
const files = () => { act(() => root.render(React.createElement(FileNavigator))); };

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  startBlankProject();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => { act(() => root.unmount()); host.remove(); });

describe('the app’s settings files', () => {
  it('are in one group that starts closed, and only those the app has', () => {
    files();
    expect(group().getAttribute('aria-expanded')).toBe('false');
    expect(listed()).toEqual([]);
    act(() => group().click());
    expect(listed()).toEqual(['manifest.json']);
    const before = useProjectStore.getState().permissions;
    act(() => useProjectStore.setState({ permissions: { ...before, capabilities: ['camera'] } }));
    expect(listed()).toEqual(['manifest.json', 'permission.json']);
    act(() => useProjectStore.setState({ permissions: before }));
    expect(listed()).toEqual(['manifest.json']);
  });

  it('open from the list, and cannot be deleted there', () => {
    files();
    act(() => group().click());
    const row = host.querySelector<HTMLElement>('[data-extra-file="manifest.json"]')!;
    const buttons = [...row.querySelectorAll('button')];
    expect(buttons.map((button) => button.textContent)).toEqual(['manifest.json']);
    act(() => buttons[0].click());
    expect(useProjectStore.getState().activeExtraPath).toBe('manifest.json');
  });

  it('are shown to read, word for word as a download has them', async () => {
    act(() => root.render(React.createElement(SettingsFile, { path: 'manifest.json' })));
    await vi.waitFor(async () => { await act(async () => {}); expect(host.querySelector('pre')).not.toBeNull(); });
    const text = host.querySelector('pre')!;
    expect(text.dataset.readOnly).toBe('true');
    expect(text.textContent).toBe(strFromU8(unzipSync(await buildProjectBundle())['manifest.json']));
    expect(host.textContent).toContain('choose Download .softn');
  });

  it('say so when the app has none', async () => {
    act(() => root.render(React.createElement(SettingsFile, { path: 'permission.json' })));
    await vi.waitFor(async () => { await act(async () => {}); expect(host.querySelector('[role="alert"]')?.textContent).toBe('This app has no permission.json.'); });
  });
});
