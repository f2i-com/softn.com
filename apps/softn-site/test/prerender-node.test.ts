// @vitest-environment node
/** The build draws the front page where there is no window, no document and no storage. */
import { expect, it } from 'vitest';
import { renderHome, SHELF_URL } from '../src/prerender';

it('draws the front page without a browser', () => {
  expect(typeof window).toBe('undefined');
  const page = renderHome();
  expect(page.startsWith('<a class="skip-link"')).toBe(true);
  expect(page).toContain('<textarea id="idea"');
  expect(page).toContain('</footer>');
  // Sent with the page, and asked for by its script in the very same words, or the browser asks twice.
  expect(SHELF_URL).toMatch(/^\/api\/apps\?sort=runs&perPage=12&first=[a-z-]+(?:%2C[a-z-]+){4}$/);
});
