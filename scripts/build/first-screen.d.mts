import type { Plugin } from 'vite';

export type ScreenedSection = 'runtime' | 'studio' | 'builder' | 'game';
export declare function firstScreen(section: ScreenedSection, env?: Record<string, string | undefined>): Promise<string>;
export declare function fillRoot(html: string, markup: string, options?: { startPageOnly?: boolean }): string;
export declare function firstScreenPlugin(section: ScreenedSection): Plugin;
export declare function preloadPrimaryFontsPlugin(): Plugin;
