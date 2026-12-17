import { isHostedEditor } from '@softn/editor-shared/hostedEditor';

/** Narrator supplies the surrounding project toolbar and voice/chat composer. */
export function isNarratorInline(): boolean {
  return isHostedEditor() && new URLSearchParams(window.location.search).get('narratorInline') === '1';
}
