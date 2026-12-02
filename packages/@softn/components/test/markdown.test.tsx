/**
 * MarkdownEditor preview regressions.
 *
 * The preview goes through `dangerouslySetInnerHTML`, and preview content
 * routinely arrives from XDB or sync rather than from the person reading it.
 *
 * Assertions query the rendered elements rather than the container's HTML: the
 * source textarea is still in the DOM in preview mode (just `display: none`),
 * so a string search would match the raw markdown and prove nothing.
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { CapabilityProvider, type CapabilityState } from '@softn/core';
import { mount } from './dom';
import { MarkdownEditor } from '../src/editors/MarkdownEditor';

beforeEach(() => {
  document.body.innerHTML = '';
});

function render(markdown: string): HTMLElement {
  return mount(<MarkdownEditor value={markdown} viewMode="preview" />).container;
}

describe('link targets', () => {
  it('cannot break out of the href attribute', () => {
    // The up-front escape covers & < > but not the quote, and the target went
    // straight into href="…" — so this closed the attribute and opened an
    // event handler on the host page.
    const link = render('[x](" onmouseover="alert(1))').querySelector('a');
    expect(link).not.toBeNull();
    expect(link!.getAttribute('onmouseover')).toBeNull();
    expect(link!.attributes.length).toBeLessThanOrEqual(3); // href, target, rel
  });

  it('rejects javascript: targets', () => {
    const link = render('[go](javascript:alert(1))').querySelector('a');
    expect(link!.getAttribute('href')).not.toMatch(/javascript:/i);
  });

  it('keeps ordinary links working', () => {
    const link = render('[docs](https://example.com/a)').querySelector('a');
    expect(link!.getAttribute('href')).toBe('https://example.com/a');
    expect(link!.textContent).toBe('docs');
  });

  it('keeps relative links', () => {
    const link = render('[home](/index.html)').querySelector('a');
    expect(link!.getAttribute('href')).toBe('/index.html');
  });
});

describe('images', () => {
  it('render as images rather than links', () => {
    // The link rule ran first and `![alt](url)` also matches it, so every
    // image came out as the literal text `!` followed by an anchor.
    const container = render('![Logo](/logo.png)');
    const img = container.querySelector('img');
    expect(img).not.toBeNull();
    expect(img!.getAttribute('src')).toBe('/logo.png');
    expect(img!.getAttribute('alt')).toBe('Logo');
  });

  it('escape their alt text', () => {
    const img = render('![" onerror="alert(1)](/logo.png)').querySelector('img');
    expect(img!.getAttribute('onerror')).toBeNull();
  });

  it('reject javascript: sources', () => {
    const img = render('![x](javascript:alert(1))').querySelector('img');
    expect(img!.getAttribute('src')).not.toMatch(/javascript:/i);
  });
});

describe('a note written to hold the page', () => {
  // A note is whoever wrote the record's, a sync peer's or a server's as much
  // as the app's: a `[` that never closes, or a run of blank lines, cost the
  // square of its length and held the page for seconds.
  it('is drawn in time that grows with its length', () => {
    for (const note of ['['.repeat(80_000), '[a]('.repeat(20_000), '\n'.repeat(80_000), '![a]('.repeat(20_000)]) {
      const started = performance.now();
      render(note);
      expect(performance.now() - started, JSON.stringify(note.slice(0, 8))).toBeLessThan(2000);
    }
  });

  it('keeps a heading to its own line', () => {
    const container = render('#\n\nnext');
    expect(container.querySelector('h1')).toBeNull();
    expect(render('# Title').querySelector('h1')?.textContent).toBe('Title');
    expect(render('  - item').querySelector('li')?.textContent).toBe('item');
  });
});

describe('remote images against the bundle permission', () => {
  // `safeLinkTarget` polices the scheme and nothing else, so a remote image
  // in the preview was fetched on first paint whether or not the bundle had
  // `net` — the one route to the network the renderer's URL scrub could not
  // see, because the markup never passes through a prop.
  const NO_NET: CapabilityState = { consentPending: false, permissions: {} };
  const NET: CapabilityState = { consentPending: false, permissions: { net: { enabled: true } } };
  const markdown = '![x](https://cdn.example/x.png)';

  it('withholds the src while the bundle has no net grant', () => {
    const { container } = mount(
      <CapabilityProvider value={NO_NET}>
        <MarkdownEditor value={markdown} viewMode="preview" />
      </CapabilityProvider>
    );
    expect(container.querySelector('img')).not.toBeNull();
    expect(container.querySelector('img[src]')).toBeNull();
  });

  it('lets it through once net is granted', () => {
    const { container } = mount(
      <CapabilityProvider value={NET}>
        <MarkdownEditor value={markdown} viewMode="preview" />
      </CapabilityProvider>
    );
    expect(container.querySelector('img')?.getAttribute('src')).toBe('https://cdn.example/x.png');
  });

  it('withholds host-root relative images and keeps inline data: images without net', () => {
    const dataUrl = 'data:image/png;base64,iVBORw0KGgo=';
    const { container } = mount(
      <CapabilityProvider value={NO_NET}>
        <MarkdownEditor value={`![host](/logo.png)\n\n![inline](${dataUrl})`} viewMode="preview" />
      </CapabilityProvider>
    );
    const imgs = container.querySelectorAll('img');
    expect(imgs.length).toBe(2);
    expect(imgs[0].getAttribute('src')).toBeNull();
    expect(imgs[0].getAttribute('data-softn-withheld-src')).toBe('/logo.png');
    expect(imgs[1].getAttribute('src')).toBe(dataUrl);
  });
});
