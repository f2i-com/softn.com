import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { validateBundleBytes } from '@softn/bundle-format';
import nativeCatalog from '../../../examples/native-apps-suite/catalog.json';
import { NativeAppsShowcase } from '../src/components/home/NativeAppsShowcase';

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

describe('NativeAppsShowcase & published .NET / Android / iOS .softn bundles', () => {
  it('ships valid deterministic .softn archives for all 9 .NET, Android, iOS & Multi-Runtime Hub bundles', () => {
    expect(nativeCatalog.length).toBe(9);
    for (const item of nativeCatalog) {
      const archivePath = path.join(sitePublicExamples, `${item.file}.softn`);
      expect(fs.existsSync(archivePath), `${item.file}.softn exists`).toBe(true);
      const bytes = new Uint8Array(fs.readFileSync(archivePath));
      const report = validateBundleBytes(bytes);
      expect(report.valid, `${item.file}.softn errors: ${report.errors.join('; ')}`).toBe(true);
    }
  });

  it('renders frameless .NET by default, realistic Android & iOS phone bezels on tab switch, Full screen + Escape, Stop/Launch, and licence disclosures', async () => {
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    act(() => root!.render(<NativeAppsShowcase autoPlay={true} />));

    // Default: frameless .NET Budget & Sketch Studio (NO outer .flash-stage card box)
    expect(host.querySelector('.native-desktop-stage')).not.toBeNull();
    expect(host.querySelector('.native-desktop-host')).not.toBeNull();
    expect(host.querySelector('.flash-stage')).toBeNull();
    expect(host.textContent).toContain('Budget & Sketch Studio');
    expect(host.textContent).toContain('Website Live Pty Ltd');

    // Full screen toggle adds .is-expanded and Escape exits cleanly
    const fullBtn = [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === 'Full screen');
    expect(fullBtn).toBeTruthy();
    act(() => fullBtn!.click());
    expect(host.querySelector('.native-desktop-stage.is-expanded')).not.toBeNull();
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    });
    expect(host.querySelector('.native-desktop-stage.is-expanded')).toBeNull();

    // Switch to Android tab -> renders realistic punch-hole Android phone bezel (3 standalone platforms only, no Hub tab)
    const tabs = [...host.querySelectorAll<HTMLButtonElement>('[role="tab"]')];
    expect(tabs).toHaveLength(3);
    expect(host.textContent).not.toContain('Multi-Runtime Hub');
    act(() => tabs[1].click());
    expect(host.querySelector('.device-phone--android')).not.toBeNull();
    expect(host.querySelector('.device-punchhole')).not.toBeNull();
    expect(host.querySelector('.native-phone-host')).not.toBeNull();
    expect(host.textContent).toContain('Pocket Pulse');

    // Switch to iOS tab -> renders Dynamic Island iPhone bezel + experimental disclosure
    act(() => tabs[2].click());
    expect(host.querySelector('.device-phone--ios')).not.toBeNull();
    expect(host.querySelector('.device-dynamic-island')).not.toBeNull();
    expect(host.textContent).toContain('Focus Pulse');
    expect(host.textContent).toContain('Experimental research runtime');

    // Switch iOS app via inline chip to Trip Packing List
    const packingChip = [...host.querySelectorAll<HTMLButtonElement>('.native-app-chip')].find((b) =>
      b.textContent?.includes('Trip Packing List')
    );
    expect(packingChip).toBeTruthy();
    act(() => packingChip!.click());
    expect(host.textContent).toContain('PackingApp.ipa');

    // Stop tears down live host and shows Launch CTA inside the phone screen
    const stopBtn = [...host.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent === 'Stop');
    expect(stopBtn).toBeTruthy();
    await act(async () => {
      stopBtn!.click();
      await Promise.resolve();
      await new Promise((r) => setTimeout(r, 10));
    });
    expect(host.querySelector('.native-phone-host')).toBeNull();
    expect(host.querySelector('.native-idle button')?.textContent).toContain('Launch');

    // Keyboard Home jumps back to .NET & VB6 frameless tab
    act(() => {
      tabs[2].dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true }));
    });
    expect(tabs[0].getAttribute('aria-selected')).toBe('true');
    expect(host.querySelector('.native-desktop-stage')).not.toBeNull();
    expect(host.textContent).toContain('Budget & Sketch Studio');
  });
});
