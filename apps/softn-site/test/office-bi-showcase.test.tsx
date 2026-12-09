import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { validateBundleBytes } from '@softn/bundle-format';
import officeBiCatalog from '../../../examples/office-bi-suite/catalog.json';
import { OfficeBiShowcase } from '../src/components/home/OfficeBiShowcase';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const sitePublicExamples = path.resolve(__dirname, '../public/examples');

let host: HTMLElement | null = null;
let root: Root | null = null;

afterEach(() => {
  if (root) act(() => root!.unmount());
  host?.remove();
  root = null;
  host = null;
});

describe('OfficeBiShowcase & published Office/BI .softn bundles', () => {
  it('ships valid deterministic .softn archives for Office & BI Workspace and every standalone Office/BI example', () => {
    expect(officeBiCatalog.length).toBe(4);
    for (const item of officeBiCatalog) {
      const archivePath = path.join(sitePublicExamples, `${item.file}.softn`);
      expect(fs.existsSync(archivePath), `${item.file}.softn exists`).toBe(true);
      const bytes = new Uint8Array(fs.readFileSync(archivePath));
      const report = validateBundleBytes(bytes);
      expect(report.valid, `${item.file}.softn errors: ${report.errors.join('; ')}`).toBe(true);
    }
  });

  it('auto-plays when enabled, supports Stop & tab switching cleanly, and discloses Website Live Pty Ltd Licence v1.1', async () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root!.render(<OfficeBiShowcase autoPlay={true} />));

    expect(host.querySelector('.flash-container-host')).not.toBeNull();
    expect(host.textContent).toContain('Office & BI Workspace');
    expect(host.textContent).toContain('Website Live Pty Ltd');
    expect(host.textContent).toContain('LicenseRef-ZIPP-Runtime-Proprietary');

    const stopBtn = [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === 'Stop');
    expect(stopBtn).toBeTruthy();
    await act(async () => {
      stopBtn!.click();
      await Promise.resolve();
      await new Promise((r) => setTimeout(r, 10));
    });
    expect(host.querySelector('.flash-container-host')).toBeNull();
    expect(host.querySelector('.flash-idle .flash-art')).not.toBeNull();
    expect(host.querySelector('.flash-idle button[aria-label*="Launch"]')).not.toBeNull();

    const tabs = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    expect(tabs).toHaveLength(4);
    expect(tabs[0].getAttribute('aria-selected')).toBe('true');

    // Keyboard roving focus to Executive Analytics BI (last tab)
    act(() => {
      tabs[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }));
    });
    expect(tabs[3].getAttribute('aria-selected')).toBe('true');
    expect(host.querySelector('.flash-stage-id code')?.textContent).toBe('BiExecutiveAnalytics.softn');
    expect(host.querySelector('a[download="BiExecutiveAnalytics.softn"]')).not.toBeNull();

    // Clicking a tab resumes playing automatically
    act(() => tabs[3].click());
    expect(host.querySelector('.flash-container-host')).not.toBeNull();
  });
});
