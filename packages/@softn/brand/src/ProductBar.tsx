import React from 'react';
import { Mark } from './Mark';
import { ThemeToggle } from './ThemeToggle';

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

const PRODUCTS: Array<{ id: Exclude<Product, 'home'>; label: string }> = [
  { id: 'apps', label: 'Apps' },
  { id: 'runtime', label: 'Runtime' },
  { id: 'studio', label: 'Agent' },
  { id: 'game', label: 'Game Studio' },
  { id: 'builder', label: 'Builder' },
  { id: 'publish', label: 'Publish' },
  { id: 'docs', label: 'Docs' },
];

/** A destination of a bar that names its own: the site, whose visitors are new to the tools' names. */
export interface ProductLink {
  id: string;
  label: string;
  href: string;
}

export interface ProductBarProps {
  /** Which product (or, with `links`, which link's id) this bar sits on, so it can be marked. */
  current: Product | string | null;
  urls?: Partial<ProductUrls>;
  /** An optional set of links in place of the default products. */
  links?: ProductLink[];
  /** Desktop hosts open companion pages in the system browser. */
  onNavigate?: (href: string) => void;
  /** Stick to the top while the page scrolls. The tool apps do not scroll. */
  sticky?: boolean;
  /** Controls that belong to this product, placed before the theme switch. */
  children?: React.ReactNode;
}

/**
 * The strip at the top of every SoftN surface. It is the same element in the
 * site, the runtime, Agent and Builder — the same mark, the same
 * destinations, the same theme switch — so that moving between them feels
 * like moving around one product rather than leaving it. It has one
 * geometry: the same inset from the window's edge on every surface, so the
 * mark never moves between pages.
 */
export function ProductBar({ current, urls, links, onNavigate, sticky = false, children }: ProductBarProps): React.ReactElement {
  const href: ProductUrls = { ...DEFAULT_URLS, ...urls };
  const destinations: ProductLink[] = links ?? PRODUCTS.map((p) => ({ id: p.id, label: p.label, href: href[p.id] }));
  const navigate = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (!onNavigate) return;
    event.preventDefault();
    if (event.currentTarget.getAttribute('aria-current') !== 'page') onNavigate(event.currentTarget.href);
  };
  return (
    <nav className="softn-bar" data-sticky={sticky ? 'true' : 'false'} aria-label="SoftN">
      <div className="softn-bar-inner">
        <a className="softn-bar-mark" href={href.home} onClick={navigate} aria-label="SoftN home" aria-current={current === 'home' ? 'page' : undefined}>
          <Mark size={22} radius={6} />
          softn
        </a>
        <div className="softn-bar-links">
          {destinations.map((p) => (
            <a key={p.id} href={p.href} onClick={navigate} aria-current={current === p.id ? 'page' : undefined}>
              {p.label}
            </a>
          ))}
        </div>
        {children && <div className="softn-bar-extra">{children}</div>}
        <ThemeToggle />
        <a className="softn-bar-repo" href={href.repo} onClick={navigate} target="_blank" rel="noreferrer">
          GitHub
        </a>
      </div>
    </nav>
  );
}
