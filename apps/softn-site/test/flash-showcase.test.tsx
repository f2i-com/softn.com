import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { validateBundleBytes } from '@softn/bundle-format';
import flashCatalog from '../../../examples/flash-arcade/catalog.json';
import { FlashShowcase } from '../src/components/home/FlashShowcase';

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

describe('FlashShowcase & published Flash .softn bundles', () => {
  it('ships valid deterministic .softn archives for Flash Arcade and every standalone SWF example', () => {
    expect(flashCatalog.length).toBe(5);
    for (const item of flashCatalog) {
      const archivePath = path.join(sitePublicExamples, `${item.file}.softn`);
      expect(fs.existsSync(archivePath), `${item.file}.softn exists`).toBe(true);
      const bytes = new Uint8Array(fs.readFileSync(archivePath));
      const report = validateBundleBytes(bytes);
      expect(report.valid, `${item.file}.softn errors: ${report.errors.join('; ')}`).toBe(true);
    }
  });

  it('auto-plays when Worker/autoPlay is enabled, supports Stop & resuming on tab click without corrupting React DOM, and discloses Website Live Pty Ltd Licence v1.0', async () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root!.render(<FlashShowcase autoPlay={true} />));

    // Auto-plays immediately without clicking Play
    expect(host.querySelector('.flash-container-host')).not.toBeNull();
    expect(host.textContent).toContain('Flash Arcade');
    expect(host.textContent).toContain('Website Live Pty Ltd');
    expect(host.textContent).toContain('LicenseRef-ZIPP-Runtime-Proprietary');

    // Stop pauses the container, renders idle artwork + Play button, and microtask cleanup must NOT wipe it
    const stopBtn = [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === 'Stop');
    expect(stopBtn).toBeTruthy();
    await act(async () => {
      stopBtn!.click();
      await Promise.resolve();
      await new Promise((r) => setTimeout(r, 10));
    });
    expect(host.querySelector('.flash-container-host')).toBeNull();
    expect(host.querySelector('.flash-idle .flash-art')).not.toBeNull();
    expect(host.querySelector('.flash-idle button[aria-label*="Play"]')).not.toBeNull();

    const tabs = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    expect(tabs).toHaveLength(5);
    expect(tabs[0].getAttribute('aria-selected')).toBe('true');

    // Roving ArrowDown moves selection to Starfield Shooter while stopped
    act(() => {
      tabs[0].dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    });
    expect(tabs[1].getAttribute('aria-selected')).toBe('true');
    expect(host.querySelector('.flash-stage-id code')?.textContent).toBe('StarfieldShooter.softn');
    expect(host.querySelector('a[download="StarfieldShooter.softn"]')).not.toBeNull();

    // Clicking a tab resumes playing automatically without throwing removeChild errors
    act(() => tabs[1].click());
    expect(host.querySelector('.flash-container-host')).not.toBeNull();
  });
});
