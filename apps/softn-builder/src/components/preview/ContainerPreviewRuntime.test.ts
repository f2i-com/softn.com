// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { ContainerPreviewRuntime } from './ContainerPreviewRuntime';

const mount = vi.hoisted(() => vi.fn());
vi.mock('@softn/container/mount', () => ({ mountSoftNContainer: mount }));
vi.mock('@softn/runtime-shell/containerHost', () => ({ hostedContainerOptions: () => ({}) }));
vi.mock('@softn/editor-shared/prepareWebSource', () => ({ webPreviewEntries: async (files: unknown) => files }));

it('pauses the preview behind Game Studio, including a late mount, and resumes the same container', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const root = createRoot(document.createElement('div'));
  const handle = { setActive: vi.fn(), setGrantedCapabilities: vi.fn(), dispose: vi.fn() };
  let finish!: (container: typeof handle) => void;
  mount.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  const render = (active: boolean) => act(async () => {
    root.render(React.createElement(ContainerPreviewRuntime, {
      active, projectId: 'maple', themeMode: 'system',
      files: { 'index.html': '<canvas></canvas>' }, declaredPermissions: null, grantedCapabilities: [],
    }));
  });
  try {
    await render(true);
    await render(false);
    await act(async () => finish(handle));
    expect(handle.setActive).toHaveBeenLastCalledWith(false);
    await render(true);
    await render(false);
    await render(true);
    expect(handle.setActive.mock.calls).toEqual([[false], [true], [false], [true]]);
    expect(mount).toHaveBeenCalledTimes(1);
    expect(handle.dispose).not.toHaveBeenCalled();
  } finally {
    act(() => root.unmount());
    vi.unstubAllGlobals();
  }
  expect(handle.dispose).toHaveBeenCalledTimes(1);
});
