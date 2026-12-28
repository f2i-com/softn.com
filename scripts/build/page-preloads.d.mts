import type { Plugin } from 'vite';

export declare const PAGES: Readonly<Record<string, string>>;
export declare const DIRECTORY_FIRST: string;
export declare function pageFiles(bundle: object, pages?: Readonly<Record<string, string>>): Record<string, string[]>;
export declare function preloadScript(files: Record<string, readonly string[]>): string;
export declare function pagePreloadsPlugin(): Plugin;
