import { act } from 'react';
import { expect } from 'vitest';

/** Open a menu by its button and press one of its items. */
export async function pressInMenu(container: Element, button: string, item: string): Promise<void> {
  const trigger = container.querySelector<HTMLButtonElement>(button);
  expect(trigger, button).toBeTruthy();
  if (trigger!.getAttribute('aria-expanded') !== 'true') await act(async () => trigger!.click());
  const found = [...trigger!.parentElement!.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((el) => el.textContent?.startsWith(item));
  expect(found, `${item} in ${button}`).toBeTruthy();
  await act(async () => found!.click());
}

const CHANGE = '.softn-frame-bar .softn-frame-change';

/** What the bar over a running app says of the runtime's own editor: its line under "Change it", "Stop editing", or null where it is not offered. */
export async function editItem(container: Element): Promise<string | null> {
  const trigger = container.querySelector<HTMLButtonElement>(CHANGE);
  if (!trigger) return null;
  if (!trigger.hasAttribute('aria-haspopup')) return trigger.textContent;
  await act(async () => trigger.click());
  const item = [...trigger.parentElement!.querySelectorAll('[role="menuitem"]')].map((el) => el.firstChild?.textContent ?? '').find((text) => text.startsWith('Here')) ?? null;
  await act(async () => trigger.click());
  return item;
}

export const pressEdit = (container: Element): Promise<void> => pressInMenu(container, CHANGE, 'Here, while it runs');
export async function pressStopEditing(container: Element): Promise<void> {
  const button = container.querySelector<HTMLButtonElement>(CHANGE);
  expect(button?.textContent).toBe('Stop editing');
  await act(async () => button!.click());
}
