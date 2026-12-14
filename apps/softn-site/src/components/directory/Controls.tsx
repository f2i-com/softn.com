import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { CapabilityFilter, Category, HostingFilter } from '../../lib/api';
import { navigate } from '../../lib/router';

export const SORTS: Array<{ id: string; name: string }> = [
  { id: 'trending', name: 'Trending' },
  { id: 'newest', name: 'Newest' },
  { id: 'top', name: 'Top rated' },
  { id: 'remixed', name: 'Most remixed' },
  { id: 'runs', name: 'Most played' },
  { id: 'name', name: 'A to Z' },
];

export const CAP_FILTERS: Array<{ id: CapabilityFilter; name: string; hint: string }> = [
  { id: 'nonet', name: 'No general network', hint: 'Makes no network requests of its own; server storage, sync and AI are declared separately' },
  { id: 'none', name: 'No capabilities', hint: 'Asks for nothing beyond the sandbox' },
  { id: 'storage', name: 'Server storage', hint: 'Keeps records on this site — scoreboards, shared notes' },
  { id: 'worker', name: 'Off-main-thread', hint: 'Runs its script in a worker' },
];

export const HOSTING_FILTERS: Array<{ id: HostingFilter; name: string; hint: string }> = [
  { id: 'browser', name: 'Runs in browser', hint: 'Downloads the .softn file and runs completely inside your browser sandbox' },
  { id: 'server', name: 'Hosted on SoftN', hint: 'Multi-user backend hosted on SoftN inside ZIPP safe-sandbox' },
  { id: 'hybrid', name: 'Hosted + Local', hint: 'Runs hosted on SoftN or locally in your browser sandbox' },
  { id: 'backend', name: 'Includes backend', hint: 'Full-stack bundle with an embedded PHP, JS/TS, Rust, or Python backend' },
];

/**
 * The categories request failed. Nothing else on the page depends on it —
 * the apps list without their category labels, and the chips are simply
 * absent — so this says only what is missing and offers to ask again.
 * `what` finishes the sentence for the page it is on.
 */
export function CategoriesNotice({ error, onRetry, what }: { error: string | null; onRetry: () => void; what?: string }): React.ReactElement | null {
  if (!error) return null;
  return (
    <div className="notice notice-soft" role="status">
      <strong>Categories could not be loaded{what ? `, ${what}` : ''}.</strong> {error}{' '}
      <button type="button" className="cta cta-small" onClick={onRetry}>
        Retry
      </button>
    </div>
  );
}

/** The search box. Submitting goes to the directory with the words. */
export function SearchBox({
  initial = '',
  autoFocus = false,
  onSearch,
  placeholder = 'Search apps',
}: {
  initial?: string;
  autoFocus?: boolean;
  onSearch?: (q: string) => void;
  placeholder?: string;
}): React.ReactElement {
  const input = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState(initial);
  useEffect(() => setValue(initial), [initial]);
  return (
    <form
      className="search"
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        const q = value.trim();
        if (onSearch) onSearch(q);
        else navigate(q ? `/apps?q=${encodeURIComponent(q)}` : '/apps');
      }}
    >
      <svg className="search-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-3.6-3.6" />
      </svg>
      <input
        ref={input}
        type="search"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder={placeholder}
        aria-label="Search apps"
        autoFocus={autoFocus}
        autoComplete="off"
        enterKeyHint="search"
      />
      {(value || initial) && (
        <button type="button" className="search-clear" aria-label="Clear search" onClick={() => {
          setValue('');
          if (initial) {
            if (onSearch) onSearch('');
            else navigate('/apps');
          }
          input.current?.focus();
        }}>
          <svg width="16" height="16" viewBox="0 0 16 16" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
            <path d="m4 4 8 8m0-8-8 8" />
          </svg>
        </button>
      )}
      <button type="submit" className="search-go">
        Search
      </button>
    </form>
  );
}

/** Category pills, with a visitor's suggested ones set apart. */
export function CategoryChips({
  categories,
  selected,
  hrefFor,
  onSelect,
  limit,
  collapseEmpty = false,
}: {
  categories: Category[];
  selected: string;
  hrefFor: (id: string) => string;
  onSelect?: (id: string) => void;
  limit?: number;
  collapseEmpty?: boolean;
}): React.ReactElement {
  const [showEmpty, setShowEmpty] = useState(false);
  const allShown = limit ? categories.filter((c) => !c.suggested || c.apps > 0).slice(0, limit) : categories;
  const populated = collapseEmpty ? allShown.filter((c) => c.apps > 0 || c.id === selected) : allShown;
  const emptyCats = collapseEmpty ? allShown.filter((c) => c.apps === 0 && c.id !== selected) : [];
  const hasCollapsedEmpty = collapseEmpty && populated.length > 0 && emptyCats.length > 0;
  const shown = hasCollapsedEmpty && !showEmpty ? populated : allShown;
  const pill = (id: string, label: string, extra?: string) => (
    <a
      key={id}
      className={`pill ${selected === id ? 'on' : ''} ${extra ?? ''}`}
      href={hrefFor(id)}
      aria-current={selected === id ? 'page' : undefined}
      onClick={
        onSelect
          ? (e) => {
              if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
              e.preventDefault();
              onSelect(id);
            }
          : undefined
      }
    >
      {label}
    </a>
  );
  return (
    <div className="pills">
      {pill('all', 'All')}
      {shown.map((c) =>
        pill(
          c.id,
          `${c.emoji ? `${c.emoji} ` : ''}${c.name}${c.apps ? ` · ${c.apps}` : ''}`,
          [c.suggested ? 'pill-suggested' : '', c.apps === 0 ? 'pill-empty' : ''].filter(Boolean).join(' ') || undefined,
        ),
      )}
      {hasCollapsedEmpty && (
        <button
          type="button"
          className="pill pill-more-cats"
          aria-expanded={showEmpty}
          onClick={() => setShowEmpty((v) => !v)}
        >
          {showEmpty ? 'Hide empty' : `+${emptyCats.length} more`}
        </button>
      )}
    </div>
  );
}

/** Subcategory pills rendered underneath the active main category when it has subcategories. */
export function SubcategoryChips({
  parent,
  selected,
  hrefFor,
  onSelect,
}: {
  parent: Category;
  selected: string;
  hrefFor: (subSlug: string) => string;
  onSelect?: (subSlug: string) => void;
}): React.ReactElement | null {
  const allSubs = parent.subcategories ?? [];
  const shown = allSubs.filter((s) => s.apps > 0 || s.slug === selected);
  if (shown.length === 0) return null;

  const pill = (subSlug: string, label: string, extra?: string) => {
    const active = selected === subSlug;
    return (
      <a
        key={subSlug || '__all'}
        className={`pill pill-sub ${active ? 'on' : ''} ${extra ?? ''}`}
        href={hrefFor(subSlug)}
        aria-current={active ? 'page' : undefined}
        onClick={
          onSelect
            ? (e) => {
                if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                e.preventDefault();
                onSelect(subSlug);
              }
            : undefined
        }
      >
        {label}
      </a>
    );
  };

  return (
    <div className="pills pills-sub" role="group" aria-label={`Subcategories in ${parent.name}`}>
      <span className="pills-sub-label" aria-hidden="true">
        {parent.emoji} {parent.name}:
      </span>
      {pill('', `All ${parent.name}${parent.apps ? ` · ${parent.apps}` : ''}`)}
      {shown.map((s) =>
        pill(s.slug, `${s.emoji ? `${s.emoji} ` : ''}${s.name}${s.apps ? ` · ${s.apps}` : ''}`, s.suggested ? 'pill-suggested' : undefined),
      )}
    </div>
  );
}

/** What an app may reach, as a second row of pills. One at a time; the same pill again clears it. */
export function CapabilityChips({ selected, onSelect }: { selected: CapabilityFilter | ''; onSelect: (id: CapabilityFilter | '') => void }): React.ReactElement {
  return (
    <div className="pills pills-caps" role="group" aria-label="Filter by what the app can reach">
      <span className="pills-group-label" aria-hidden="true">Sandbox</span>
      {CAP_FILTERS.map((f) => (
        <button
          key={f.id}
          type="button"
          className={`pill pill-cap ${selected === f.id ? 'on' : ''}`}
          title={f.hint}
          aria-pressed={selected === f.id}
          onClick={() => onSelect(selected === f.id ? '' : f.id)}
        >
          {f.name}
        </button>
      ))}
    </div>
  );
}

/** How the app is hosted — browser sandbox vs SoftN ZIPP safe-sandbox server. */
export function HostingChips({ selected, onSelect }: { selected: HostingFilter | ''; onSelect: (id: HostingFilter | '') => void }): React.ReactElement {
  return (
    <div className="pills pills-caps pills-hosting" role="group" aria-label="Filter by hosting mode">
      <span className="pills-group-label" aria-hidden="true">Hosting</span>
      {HOSTING_FILTERS.map((f) => (
        <button
          key={f.id}
          type="button"
          className={`pill pill-hosting ${selected === f.id ? 'on' : ''}`}
          title={f.hint}
          aria-pressed={selected === f.id}
          onClick={() => onSelect(selected === f.id ? '' : f.id)}
        >
          {f.name}
        </button>
      ))}
    </div>
  );
}

export function SortSelect({ value, onChange, searching = false }: { value: string; onChange: (id: string) => void; searching?: boolean }): React.ReactElement {
  return (
    <label className="sort">
      <span className="sort-label">Sort</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label="Sort apps">
        {searching && <option value="relevance">Best match</option>}
        {SORTS.map((s) => (
          <option key={s.id} value={s.id}>
            {s.name}
          </option>
        ))}
      </select>
    </label>
  );
}

export function Pagination({ page, pages, hrefFor, onPage }: { page: number; pages: number; hrefFor: (p: number) => string; onPage?: (p: number) => void }): React.ReactElement | null {
  if (pages <= 1) return null;
  const items: Array<number | '…'> = [];
  const push = (n: number) => {
    if (n >= 1 && n <= pages && !items.includes(n)) items.push(n);
  };
  push(1);
  if (page - 2 > 2) items.push('…');
  for (let n = page - 2; n <= page + 2; n++) push(n);
  if (page + 2 < pages - 1) items.push('…');
  push(pages);
  const link = (p: number, label: React.ReactNode, cls = '') => (
    <a
      key={`p${p}${cls}`}
      className={`page-link ${cls} ${p === page ? 'on' : ''}`}
      href={hrefFor(p)}
      aria-current={p === page ? 'page' : undefined}
      onClick={
        onPage
          ? (e) => {
              if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
              e.preventDefault();
              onPage(p);
            }
          : undefined
      }
    >
      {label}
    </a>
  );
  return (
    <nav className="pagination" aria-label="Pages">
      {page > 1 && link(page - 1, '‹ Prev', 'page-prev')}
      {items.map((it, i) => (typeof it === 'number' ? link(it, it) : <span key={`e${i}`} className="page-ellipsis">…</span>))}
      {page < pages && link(page + 1, 'Next ›', 'page-next')}
    </nav>
  );
}

/**
 * A small popover anchored to whatever renders it; closes on outside click or
 * Escape. It is a labelled group of ordinary controls, reached with Tab — not
 * a `menu`, which it used to call itself: a menu's children are menu items
 * moved through with the arrow keys, and these are a button and links.
 *
 * `opener` is the control that opened it. Escape gives focus back to it when
 * focus was inside: the popover is gone from the page by then, and focus used
 * to be left on nothing. A click elsewhere leaves focus where the click put it;
 * a click on the opener is left to the opener, which closes it.
 *
 * It hangs from the `align` edge of its anchor unless that puts it off the
 * screen, and then from the other: the Share button sits at the left of its
 * row on a phone, and a menu hung from its right edge opened 80px to the left
 * of a 320px screen.
 */
export function Popover({
  open,
  onClose,
  children,
  align = 'right',
  label,
  opener,
}: {
  open: boolean;
  onClose: () => void;
  children: React.ReactNode;
  align?: 'left' | 'right';
  label?: string;
  opener?: React.RefObject<HTMLElement | null>;
}): React.ReactElement | null {
  const ref = useRef<HTMLDivElement>(null);
  const [side, setSide] = useState(align);
  useEffect(() => {
    if (!open) return undefined;
    const onDoc = (e: MouseEvent) => {
      const target = e.target as Node;
      // A press on the opener is the opener's to handle: closing here as well
      // made its click open the popover again straight after.
      if (opener?.current?.contains(target)) return;
      if (ref.current && !ref.current.contains(target)) onClose();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      const inside = Boolean(ref.current && ref.current.contains(document.activeElement));
      onClose();
      if (inside) opener?.current?.focus();
    };
    document.addEventListener('mousedown', onDoc);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDoc);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, onClose, opener]);
  // Resizing can move the button to another row while the menu is open.
  // Limit the list to the space on its side of the button, clear of the sticky bar.
  useLayoutEffect(() => {
    if (!open) {
      setSide(align);
      return;
    }
    const menu = ref.current;
    if (!menu) return;
    const fit = () => {
      menu.style.transform = '';
      const box = menu.getBoundingClientRect();
      const width = document.documentElement.clientWidth || window.innerWidth;
      const gutter = 8;
      const anchor = opener?.current?.getBoundingClientRect();
      // When neither side fits, keep the current side and shift into view.
      if (box.left < gutter && side === 'right') setSide('left');
      else if (box.right > width - gutter && side === 'left' && anchor && anchor.right - box.width >= gutter) setSide('right');
      const shift = Math.min(width - gutter - box.right, Math.max(0, gutter - box.left));
      if (shift) menu.style.transform = `translateX(${shift}px)`;
      if (!anchor) return;
      const header = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
      const above = anchor.top - header - gutter * 2;
      const below = window.innerHeight - anchor.bottom - gutter * 2;
      const up = below < menu.scrollHeight + 2 && above > below;
      menu.style.top = up ? 'auto' : '';
      menu.style.bottom = up ? 'calc(100% + 6px)' : '';
      menu.style.maxHeight = `${Math.max(80, Math.floor(up ? above : below))}px`;
      menu.style.overflowY = 'auto';
    };
    fit();
    window.addEventListener('resize', fit);
    return () => window.removeEventListener('resize', fit);
  }, [open, align, side, opener]);
  if (!open) return null;
  return (
    <div className={`popover popover-${side}`} ref={ref} role="group" aria-label={label}>
      {children}
    </div>
  );
}
