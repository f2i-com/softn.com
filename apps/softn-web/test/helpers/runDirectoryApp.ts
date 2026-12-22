import { act } from 'react';
import { vi } from 'vitest';

/** The directory client loads on demand. Wait for the shelf to commit its
 * button, including on a cold import or after returning from a running app. */
export async function runDirectoryApp(container: HTMLElement, name: string) {
  const button = await vi.waitFor(async () => {
    await act(async () => { await vi.dynamicImportSettled(); });
    const run = container.querySelector<HTMLButtonElement>(`[aria-label="Play ${name}"]`);
    if (!run) throw new Error(`The directory has not shown Play ${name} yet`);
    return run;
  }, { interval: 10, timeout: 3000 });
  // Never retry the click itself. Each press must join just one download.
  act(() => button.click());
}
