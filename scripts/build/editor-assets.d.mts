import type { Plugin } from 'vite';

type EditorPack = 'flash' | 'mqvb';
type Environment = Record<string, string | undefined>;

export function selectEditorPacks(env: Environment, root?: string): EditorPack[];
export function stageEditorAssets(options: { outDir: string; env?: Environment }): {
  version: 1;
  editors: EditorPack[];
};
export function editorAssetsPlugin(directory?: string): Plugin;
