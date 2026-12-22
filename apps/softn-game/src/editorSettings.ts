import { useEffect, useState } from 'react';

/** How this person likes to work. Never part of a project or an exported game. */
export interface SnapSteps { move: number; turn: number }
export interface EditorSettings { snap: SnapSteps; space: 'world' | 'local' }

export const moveSteps = [0.1, 0.25, 0.5, 1] as const;
export const turnSteps = [5, 15, 45] as const;
const key = 'softn.game.editor.v1';
const usual: EditorSettings = { snap: { move: 0.25, turn: 15 }, space: 'world' };

export function readSettings(): EditorSettings {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? '{}') as Partial<EditorSettings> | null;
    const one = <T>(choices: readonly T[], value: unknown, otherwise: T) => choices.includes(value as T) ? value as T : otherwise;
    return {
      snap: { move: one<number>(moveSteps, saved?.snap?.move, usual.snap.move), turn: one<number>(turnSteps, saved?.snap?.turn, usual.snap.turn) },
      space: one(['world', 'local'] as const, saved?.space, usual.space),
    };
  } catch { return usual; }
}

export function useEditorSettings() {
  const [settings, set] = useState(readSettings);
  useEffect(() => {
    // Without storage the choice lasts until the page is closed.
    try { localStorage.setItem(key, JSON.stringify(settings)); } catch { /* The project's own notice reports a full store. */ }
  }, [settings]);
  return [settings, set] as const;
}
