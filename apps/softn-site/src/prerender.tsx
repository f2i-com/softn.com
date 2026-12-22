import { StrictMode } from 'react';
import { renderToString } from 'react-dom/server';
import App from './App';

/**
 * The front page as HTML, before any answer from the directory: scripts/build/prerender-home.mjs writes it into the
 * built index.html, and main.tsx takes it over. The tree must be the one main.tsx draws.
 */
export function renderHome(): string {
  return renderToString(<StrictMode><App /></StrictMode>);
}
