import React, { useEffect, useRef } from 'react';
import { DEFAULT_URLS, SECTIONS, type Product, type ProductUrls } from './sections';

export interface ProductMenuProps {
  /** The section this page belongs to, so its row can be marked. */
  current?: Product | null;
  urls?: Partial<ProductUrls>;
  /** Desktop hosts open companion pages in the system browser. */
  onNavigate?: (href: string) => void;
  /** What is pressed to open the list. The word "Menu" when nothing is given. */
  children?: React.ReactNode;
  /**
   * The button's name for a screen reader, where what is pressed is a logo. It must contain
   * the words that are drawn, so that a person who speaks can say what they see.
   */
  label?: string;
  /** Start the list with the front page: for a header whose logo opens this menu instead of leading there. */
  withHome?: boolean;
  className?: string;
}

/**
 * Every section of SoftN, a line each saying what a person does there.
 *
 * A `<details>`, so the same markup opens on the static guides before any script has run.
 * The script adds what a disclosure does not do by itself: Escape, a press outside and Tab
 * out of the list close it, and focus goes back to the button.
 */
export function ProductMenu({ current, urls, onNavigate, children, label, withHome = false, className }: ProductMenuProps): React.ReactElement {
  const menu = useRef<HTMLDetailsElement>(null);
  const href: ProductUrls = { ...DEFAULT_URLS, ...urls };

  useEffect(() => {
    const outside = (event: Event): void => {
      const el = menu.current;
      if (!el?.open || event.composedPath().includes(el)) return;
      // Safari does not focus a link or a button that is pressed, but what is around it that can be: that is no leaving.
      if (event.type === 'focusin' && (event.composedPath()[0] as Node).contains(el)) return;
      const held = el.contains(document.activeElement);
      el.open = false;
      if (!held || event.type !== 'pointerdown') return;
      // A press on another control moves focus there. A press on nothing would leave it on <body>.
      requestAnimationFrame(() => {
        if (document.activeElement?.contains(el)) el.querySelector('summary')?.focus({ preventScroll: true });
      });
    };
    // A press inside a frame (an app being previewed) is not seen here; the window losing focus to it is.
    const left = (): void => {
      if (menu.current?.open && document.activeElement?.tagName === 'IFRAME') menu.current.open = false;
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside);
    window.addEventListener('blur', left);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside);
      window.removeEventListener('blur', left);
    };
  }, []);

  const go = (event: React.MouseEvent<HTMLAnchorElement>): void => {
    const here = event.currentTarget.getAttribute('aria-current') === 'page';
    if (menu.current && (onNavigate || here)) menu.current.open = false;
    if (!onNavigate) return;
    event.preventDefault();
    if (!here) onNavigate(event.currentTarget.href);
  };

  return (
    <details
      className={className ? `softn-menu ${className}` : 'softn-menu'}
      ref={menu}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !event.currentTarget.open) return;
        // The menu is what Escape closes here: not also the dialog or the game under it.
        event.stopPropagation();
        event.currentTarget.open = false;
        event.currentTarget.querySelector('summary')?.focus();
      }}
    >
      <summary aria-label={label}>{children ?? 'Menu'}</summary>
      <ul className="softn-menu-list">
        {withHome && (
          <li>
            <a href={href.home} onClick={go}>
              <strong>SoftN home</strong>
              <span>The front page</span>
            </a>
          </li>
        )}
        {SECTIONS.map((section) => (
          <li key={section.id}>
            <a href={href[section.id]} onClick={go} aria-current={current === section.id ? 'page' : undefined}>
              <strong>{section.label}</strong>
              <span>{section.line}</span>
            </a>
          </li>
        ))}
        <li>
          <a href={href.repo} onClick={go} target="_blank" rel="noreferrer">
            <strong>GitHub</strong>
            <span>SoftN’s source code</span>
          </a>
        </li>
      </ul>
    </details>
  );
}
