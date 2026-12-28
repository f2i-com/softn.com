import type { Plugin } from 'vite';

export declare function withStyles(html: string, base: string, read: (name: string) => string | undefined): string;
export declare function pageStylesPlugin(): Plugin;
