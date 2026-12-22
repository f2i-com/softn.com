import React from 'react';
import { Mark } from './Mark';
import { ProductMenu } from './ProductMenu';
import { ThemeToggle } from './ThemeToggle';
import { DEFAULT_URLS, SECTIONS, type Product, type ProductUrls } from './sections';

export interface ProductBarProps {
  /** Which section this bar sits on, so it can be marked. */
  current: Product | null;
  urls?: Partial<ProductUrls>;
  /** Desktop hosts open companion pages in the system browser. */
  onNavigate?: (href: string) => void;
  /** Stick to the top while the page scrolls. The tool apps do not scroll. */
  sticky?: boolean;
  /** Controls that belong to this product, placed before the theme switch. */
  children?: React.ReactNode;
}

/** GitHub's own mark, in the text's colour. */
const GITHUB = (
  <svg width="18" height="18" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
    <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27s1.36.09 2 .27c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
  </svg>
);

/**
 * The strip at the top of every SoftN surface. It is the same element in the
 * site, the runtime, Agent and Builder — the same mark, the same
 * destinations, the same theme switch — so that moving between them feels
 * like moving around one product rather than leaving it. It has one
 * geometry: the same inset from the window's edge on every surface, so the
 * mark never moves between pages. It is one row at every width: on a phone it
 * names the section it is on, and the list of the others is behind Menu.
 */
export function ProductBar({ current, urls, onNavigate, sticky = false, children }: ProductBarProps): React.ReactElement {
  const href: ProductUrls = { ...DEFAULT_URLS, ...urls };
  const here = SECTIONS.find((section) => section.id === current);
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
          <span>softn</span>
        </a>
        {here && <span className="softn-bar-here">{here.label}</span>}
        <div className="softn-bar-links">
          {SECTIONS.map((section) => (
            <a key={section.id} href={href[section.id]} onClick={navigate} aria-current={current === section.id ? 'page' : undefined}>
              {section.label}
            </a>
          ))}
        </div>
        {children && <div className="softn-bar-extra">{children}</div>}
        <ThemeToggle />
        <a className="softn-bar-repo" href={href.repo} onClick={navigate} target="_blank" rel="noreferrer" aria-label="SoftN on GitHub" title="SoftN on GitHub">
          {GITHUB}
        </a>
        <ProductMenu current={current} urls={urls} onNavigate={onNavigate} />
      </div>
    </nav>
  );
}
