// @vitest-environment jsdom
import { expect, it } from 'vitest';
import { installFavicon, isSafeIconUrl } from '../src/favicon';
it('updates the site icon without creating duplicates and restores the initial icon on cleanup', () => {
  const initial = document.createElement('link');
  initial.id = 'application-icon';
  initial.rel = 'icon';
  initial.href = 'data:,';
  document.head.append(initial);
  const icon = 'data:image/svg+xml;base64,PHN2Zy8+';
  const restore = installFavicon(icon);
  expect(initial.href).toBe(icon);
  expect(document.head.querySelectorAll('link[rel="icon"]')).toHaveLength(1);
  restore();
  expect(initial.href).toBe('data:,');
  initial.remove();
});
it('keeps an unbranded fallback without requesting a root favicon when the app has no icon', () => {
  const restore = installFavicon();
  expect(document.querySelector<HTMLLinkElement>('#application-icon')?.href).toMatch(
    /^data:image\/svg\+xml,/
  );
  restore();
  expect(document.querySelector('#application-icon')).toBeNull();
});
it('blocks executable or external-loading SVG favicon payloads while accepting standard SVG xmlns', () => {
  const safeSvg = `data:image/svg+xml;base64,${btoa('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6" fill="url(#g)"/></svg>')}`;
  expect(isSafeIconUrl(safeSvg)).toBe(true);

  const unsafePayloads = [
    '<svg xmlns="http://www.w3.org/2000/svg"><svg:script>alert(1)</svg:script></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><animate attributeName="href" to="javascript:alert(1)"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><animateTransform attributeName="transform" type="rotate"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><use href="https://evil.example/a.svg#x"/></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><style>@import url(//evil.example/a.css);</style></svg>',
    '<svg xmlns="http://www.w3.org/2000/svg"><a href="&#106;avascript:alert(1)">x</a></svg>',
    '<!DOCTYPE svg [<!ENTITY xxe SYSTEM "https://evil.example/x">]><svg xmlns="http://www.w3.org/2000/svg">&xxe;</svg>',
  ];
  for (const svg of unsafePayloads) {
    expect(isSafeIconUrl(`data:image/svg+xml;base64,${btoa(svg)}`), svg).toBe(false);
  }
  // Reject non-UTF-8 charsets (e.g., UTF-16 smuggling) and backslash-prefixed relative paths
  expect(isSafeIconUrl(`data:image/svg+xml;charset=utf-16le;base64,${btoa('<svg/>')}`)).toBe(false);
  expect(isSafeIconUrl('/\\evil.example/icon.png')).toBe(false);
  expect(isSafeIconUrl('/icons/app.png')).toBe(true);
});
