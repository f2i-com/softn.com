// @vitest-environment jsdom
/**
 * The Builder's preview runs an app under what it declares, withheld until
 * the person allows it there, as a runtime withholds it until they allow it.
 *
 * The declaration was handed to the preview as granted: a declared `net`
 * reached its hosts, and a Camera opened the camera, with nobody asked. And
 * with nothing declared, nothing was handed over, which core reads as a host
 * that enforces nothing: the page's markup fetched any address it named.
 *
 * An Allow hands the running app the declaration and does not start it
 * again: what was typed and played in the preview is as it was (core takes
 * the grant where the app stands, and starts its logic again, with its
 * variables, only where that is needed). It used to be a new start.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { useCanvasStore } from '../../stores/canvasStore';
import { useFilesStore } from '../../stores/filesStore';
import { useProjectStore } from '../../stores/projectStore';
import { useSchemaStore } from '../../stores/schemaStore';
import { ASK_GUARD_MS, askText, permissionAsk } from '@softn/bundle-format/capabilities';
import { LivePreview } from './LivePreview';

/** Each start of the app, with the declaration it was handed. */
const started = vi.hoisted(() => [] as unknown[]);
/** The declaration the app was handed, each time it was drawn. */
const handed = vi.hoisted(() => [] as unknown[]);

vi.mock('./PreviewRuntime', async () => {
  const { createElement, useState } = await import('react');
  function PreviewRuntime(props: { permissionConfig?: unknown }) {
    useState(() => started.push(props.permissionConfig));
    handed.push(props.permissionConfig);
    return createElement('p', null, 'The app');
  }
  return { PreviewRuntime, previewRecordsFor: () => ({}) };
});
vi.mock('@softn/components/theme', () => ({ ThemeProvider: ({ children }: { children: React.ReactNode }) => children }));

declare global {
  // eslint-disable-next-line no-var
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  started.length = 0;
  handed.length = 0;
  useProjectStore.getState().reset();
  useFilesStore.getState().reset();
  useCanvasStore.getState().reset();
  useSchemaStore.getState().reset();
  const page = useFilesStore.getState().uiFiles.get('main_ui')!;
  useCanvasStore.getState().loadState(page.elements, page.rootId);
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

async function open(): Promise<void> {
  await act(async () => {
    root.render(React.createElement(LivePreview));
  });
  await act(async () => {
    await vi.dynamicImportSettled();
  });
}

const note = () => host.querySelector<HTMLElement>('[data-preview-capabilities]');
const press = async (label: string) => {
  const button = [...(note()?.querySelectorAll('button') ?? [])].find((b) => b.textContent === label)!;
  await act(async () => {
    button.click();
  });
};

/** Allow, once the moment it is held for is over. */
const allow = async () => {
  await act(async () => { await new Promise((resolve) => setTimeout(resolve, ASK_GUARD_MS + 20)); });
  await press('Allow');
};

describe('the preview of an app that declares capabilities', () => {
  it('starts it with them withheld, and hands it them once they are allowed, until withheld again, in the one start', async () => {
    useProjectStore.getState().setPermissions({ capabilities: ['net', 'camera'], allowedHosts: ['api.example.com'], allowHttp: false, storagePolicies: {}, file: true });
    await open();
    expect(started.at(-1)).toEqual({ permissions: {}, consentPending: true });
    expect(note()?.dataset.previewCapabilities).toBe('withheld');
    // Marked while it asks: no app may hold the mouse then.
    expect(note()?.dataset.softnConsent).toBe('asking');
    // Runtime's question, in its words and with its two answers.
    const { question, items } = permissionAsk('Untitled App', ['net', 'camera'], { permissions: { net: { enabled: true, allowed_hosts: ['api.example.com'] }, camera: { enabled: true } } });
    expect(note()?.querySelector('.bl-ask-words')!.textContent).toBe([question, ...items].map(askText).join(''));
    expect(note()?.textContent).toContain('api.example.com');
    expect([...note()!.querySelectorAll('button')].map((b) => b.textContent)).toEqual(['Not now', 'Allow']);

    // Not now leaves them off, and the way back to the question.
    await press('Not now');
    expect(note()?.textContent).toBe('Running with permissions off.Review permissions');
    expect(note()?.dataset.softnConsent).toBe('');
    expect(document.activeElement?.textContent).toBe('Review permissions');
    await press('Review permissions');

    // Not by a press that was on its way to something else.
    expect([...note()!.querySelectorAll('button')].find((b) => b.textContent === 'Allow')!.disabled).toBe(true);
    await allow();
    expect(note()?.dataset.previewCapabilities).toBe('allowed');
    expect(handed.at(-1)).toEqual({ permissions: { net: { enabled: true, allowed_hosts: ['api.example.com'] }, camera: { enabled: true } } });

    expect(note()?.textContent).toBe('Running with permissions on.Turn them off');
    await press('Turn them off');
    expect(handed.at(-1)).toMatchObject({ permissions: {}, consentPending: true });
    // The app that was running is the one that was handed each: it was not mounted again.
    expect(started).toHaveLength(1);
  });

  it('asks again once the app declares more than was allowed', async () => {
    useProjectStore.getState().setPermissions({ capabilities: ['net'], allowedHosts: ['api.example.com'], allowHttp: false, storagePolicies: {}, file: true });
    await open();
    await allow();
    expect(handed.at(-1)).toMatchObject({ permissions: { net: { enabled: true } } });
    await act(async () => {
      useProjectStore.getState().setPermissions({ capabilities: ['net'], allowedHosts: [], allowHttp: false, storagePolicies: {}, file: true });
    });
    expect(note()?.dataset.previewCapabilities).toBe('withheld');
    expect(handed.at(-1)).toMatchObject({ permissions: {}, consentPending: true });
  });
});

describe('the preview of an app that declares nothing', () => {
  it('starts it under an empty declaration, which grants nothing and is enforced, and says nothing', async () => {
    await open();
    expect(started.at(-1)).toEqual({ permissions: {} });
    expect(note()).toBeNull();
  });
});
