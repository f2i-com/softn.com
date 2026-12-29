import type { Plugin } from 'vite';

export declare function importCircles(files: ReadonlyMap<string, readonly string[]>): string[][];
export declare function noImportCirclesPlugin(): Plugin;
