/**
 * Where the keyboard goes when a screen over the editor has gone (the start
 * page, the brief, the plan): to the AI's message box, where a run that has
 * begun is followed and the next request is typed, or else to the editor's
 * main area (App.tsx's `#studio-main`). Only when the focus is nowhere: what
 * has taken it meanwhile keeps it.
 */
export function focusEditorIfLost(): void {
  const active = document.activeElement;
  if (active && active !== document.body && active.isConnected) return;
  const composer = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="Message to AI"]');
  if (composer && !composer.disabled && composer.getClientRects().length > 0) {
    composer.focus();
    return;
  }
  document.getElementById('studio-main')?.focus();
}
