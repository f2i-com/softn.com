import type { Plugin } from 'vite';
export function gameStarters(only?: string): Promise<Map<string, Uint8Array>>;
export function gameStartersPlugin(): Plugin;
export function localExamplesPlugin(): Plugin;
