import type { Plugin } from 'vite';
export function gameStarters(): Promise<Map<string, Uint8Array>>;
export function gameStartersPlugin(): Plugin;
export function localExamplesPlugin(): Plugin;
