// @vitest-environment node
/** The build draws the front page where there is no window, no document and no storage. */
import { expect, it } from 'vitest';
import { renderHome } from '../src/prerender';

it('draws the front page without a browser', () => {
  expect(typeof window).toBe('undefined');
  const page = renderHome();
  expect(page.startsWith('<a class="skip-link"')).toBe(true);
  expect(page).toContain('<textarea id="idea"');
  expect(page).toContain('</footer>');
});
