/** Destinations in the product bar and the source repository. */
export interface ProductUrls {
  home: string;
  apps: string;
  runtime: string;
  studio: string;
  game: string;
  builder: string;
  publish: string;
  /** The guides: static pages beside the site, generated from docs/. */
  docs: string;
  repo: string;
}

/**
 * The production layout: one origin, the site at `/`, each app in its own
 * directory. `npm run dev` proxies the same paths, so these work there too;
 * an app run on its own port overrides what it knows.
 */
export const DEFAULT_URLS: ProductUrls = {
  home: '/',
  apps: '/apps',
  runtime: '/web/',
  studio: '/studio/',
  game: '/game/',
  builder: '/builder/',
  publish: '/publish',
  docs: '/docs/',
  repo: 'https://github.com/f2i-com/softn.com',
};

export type Product = Exclude<keyof ProductUrls, 'repo'>;

export interface Section {
  id: Exclude<Product, 'home'>;
  /** The one name this place has, everywhere. */
  label: string;
  /** What a person does there, for the menu. */
  line: string;
}

/**
 * The sections, in the order of the bar and the menu. The guides' pages are generated without
 * this package, from the same list in docs/content/softn-docs.json; test/sections.test.ts keeps
 * the two equal.
 */
export const SECTIONS: readonly Section[] = [
  { id: 'apps', label: 'Apps', line: 'Find apps and games' },
  { id: 'runtime', label: 'Runtime', line: 'Run a .softn file' },
  { id: 'studio', label: 'Agent', line: 'Make an app with AI' },
  { id: 'builder', label: 'Builder', line: 'Make an app by hand' },
  { id: 'game', label: 'Game Studio', line: 'Make a 2D or 3D game' },
  { id: 'publish', label: 'Publish', line: 'Share what you made' },
  { id: 'docs', label: 'Docs', line: 'Learn how it works' },
];
