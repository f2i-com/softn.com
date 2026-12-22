import type { Locator, Page } from '@playwright/test';

/** A saved app's card on Runtime's home, and its button: "Play" for a game or an app from the directory, "Run" for the rest. */
export function savedApp(page: Page, name: string): { card: Locator; open: Locator; offline: Locator } {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const card = page.locator('.softn-launcher-card').filter({ has: page.getByRole('heading', { name, exact: true }) });
  return { card, open: card.getByRole('button', { name: new RegExp(`^(Play|Run) ${escaped}$`) }), offline: card.locator('.softn-launcher-offline') };
}
