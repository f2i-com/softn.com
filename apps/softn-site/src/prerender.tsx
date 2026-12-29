import { StrictMode } from 'react';
import { renderToString } from 'react-dom/server';
import App from './App';
import { SHELF } from './components/directory/featured';
import { listRoute } from './lib/api';

/**
 * The front page as HTML, before any answer from the directory: scripts/build/prerender-home.mjs writes it into the
 * built index.html, and main.tsx takes it over. The tree must be the one main.tsx draws.
 */
export function renderHome(): string {
  return renderToString(<StrictMode><App /></StrictMode>);
}

/** The address the page asks the directory for its shelf at. The page is sent with it. */
export const SHELF_URL = '/api' + listRoute(SHELF);
