import React, { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { CapabilityFilter, Category, HostingFilter } from '../../lib/api';

export const SORTS: Array<{ id: string; name: string }> = [
  { id: 'trending', name: 'Trending' },
  { id: 'newest', name: 'Newest' },
  { id: 'top', name: 'Top rated' },
  { id: 'remixed', name: 'Most remixed' },
  { id: 'runs', name: 'Most played' },
  { id: 'name', name: 'A to Z' },
];

/**
 * What a list can be narrowed to. Every one works from an address; the ones
 * marked `offered` have a button on the page. The others answer a developer's
 * question, and are named here so that a shared address still says what it did.
 */
export interface FilterOption<Id extends string> {
  id: Id;
  name: string;
  hint: string;
  offered?: boolean;
}

export const CAP_FILTERS: Array<FilterOption<CapabilityFilter>> = [
  { id: 'none', name: 'Asks for no permissions', hint: 'Asks for nothing beyond its own sandbox', offered: true },
  // Not "never uses the internet": storage on this site, sync and AI models are asked for by their own names.
  { id: 'nonet', name: 'Does not ask for the internet', hint: 'Does not ask to contact other websites. Shared storage, sync and AI are asked for separately', offered: true },
  { id: 'storage', name: 'Shares scores or notes', hint: 'Keeps records on this site, which others who use the app may see', offered: true },
  { id: 'worker', name: 'Runs its script in the background', hint: 'Runs its script in a worker, off the main thread' },
];

export const HOSTING_FILTERS: Array<FilterOption<HostingFilter>> = [
  { id: 'browser', name: 'Runs on your device', hint: 'The .softn file is downloaded and runs in your browser', offered: true },
  { id: 'server', name: 'Has its own server', hint: 'Part of the app runs on a SoftN server, and its data can be shared between people', offered: true },
  { id: 'hybrid', name: 'Runs on a server or your device', hint: 'You choose where the app runs' },
  { id: 'backend', name: 'Includes a backend', hint: 'The .softn file holds a PHP, JavaScript, TypeScript, Rust or Python backend' },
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

/** How long typing has to rest before the list is asked for. */
export const SEARCH_DELAY = 250;

/**
 * The search box. The list follows the typing once it rests; Enter asks at
 * once. `initial` is the search the address holds.
 */
export function SearchBox({ initial = '', onSearch, placeholder = 'Search apps' }: { initial?: string; onSearch: (q: string) => void; placeholder?: string }): React.ReactElement {
  const input = useRef<HTMLInputElement>(null);
  const [value, setValue] = useState(initial);
  // The words this box last gave the address. When the address comes back with
  // them, more may have been typed since, and that stays; any other change of
  // address (Back, a filter removed) is what the box has to show.
  const sent = useRef(initial);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  // A filter pressed while a search waits belongs in that search's address.
  const latest = useRef(onSearch);
  latest.current = onSearch;
  useEffect(() => {
    if (initial === sent.current) return;
    sent.current = initial;
    clearTimeout(timer.current);
    setValue(initial);
  }, [initial]);
  useEffect(() => () => clearTimeout(timer.current), []);

  const send = (text: string) => {
    clearTimeout(timer.current);
    const q = text.trim();
    if (q === sent.current) return;
    sent.current = q;
    latest.current(q);
  };
  const sendSoon = (text: string) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => send(text), SEARCH_DELAY);
  };
  return (
    <form
      className="search"
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        send(value);
        // On a phone the keyboard covers the list that was asked for.
        if (window.matchMedia?.('(pointer: coarse)').matches) input.current?.blur();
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
        onChange={(e) => {
          setValue(e.target.value);
          // Half a word in an input method is not a search yet.
          if (!(e.nativeEvent as InputEvent).isComposing) sendSoon(e.target.value);
        }}
        onCompositionEnd={(e) => sendSoon(e.currentTarget.value)}
        placeholder={placeholder}
        aria-label="Search apps"
        autoComplete="off"
        enterKeyHint="search"
      />
      {(value || initial) && (
        <button type="button" className="search-clear" aria-label="Clear search" onClick={() => {
          setValue('');
          send('');
          input.current?.focus();
        }}>
          <svg width="16" height="16" viewBox="0 0 16 16" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
            <path d="m4 4 8 8m0-8-8 8" />
          </svg>
        </button>
      )}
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
  const row = useRef<HTMLDivElement>(null);
  // A phone draws the row on one line and scrolls it. The chosen category is
  // brought into view, by the row alone: the page stays where it is.
  useLayoutEffect(() => {
    const pills = row.current;
    const on = pills?.querySelector('.pill.on');
    if (!pills || !on || pills.scrollWidth <= pills.clientWidth) return;
    const outer = pills.getBoundingClientRect();
    const inner = on.getBoundingClientRect();
    pills.scrollLeft += inner.left - outer.left - (outer.width - inner.width) / 2;
  }, [selected, categories.length]);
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
    <div className="pills" ref={row}>
      {pill('all', 'All')}
      {shown.map((c) =>
        pill(
          c.id,
          `${c.name}${c.apps ? ` · ${c.apps}` : ''}`,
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
      {pill('', `All ${parent.name}${parent.apps ? ` · ${parent.apps}` : ''}`)}
      {shown.map((s) =>
        pill(s.slug, `${s.name}${s.apps ? ` · ${s.apps}` : ''}`, s.suggested ? 'pill-suggested' : undefined),
      )}
    </div>
  );
}

/** One question about an app and its answers. One at a time; the same answer again clears it. */
function FilterGroup<Id extends string>({
  label,
  className,
  options,
  selected,
  onSelect,
}: {
  label: string;
  className: string;
  options: Array<FilterOption<Id>>;
  selected: Id | '';
  onSelect: (id: Id | '') => void;
}): React.ReactElement {
  const labelId = useId();
  return (
    <div className="directory-panel-group" role="group" aria-labelledby={labelId}>
      <span id={labelId} className="directory-panel-label">{label}</span>
      <div className="pills">
        {options.filter((f) => f.offered).map((f) => (
          <button
            key={f.id}
            type="button"
            className={`pill ${className} ${selected === f.id ? 'on' : ''}`}
            title={f.hint}
            aria-pressed={selected === f.id}
            onClick={() => onSelect(selected === f.id ? '' : f.id)}
          >
            {f.name}
          </button>
        ))}
      </div>
    </div>
  );
}

/** What the Filters button opens: where an app runs, and what it asks for. */
export function FilterPanel({
  id,
  hosting,
  cap,
  onHosting,
  onCap,
}: {
  id: string;
  hosting: HostingFilter | '';
  cap: CapabilityFilter | '';
  onHosting: (id: HostingFilter | '') => void;
  onCap: (id: CapabilityFilter | '') => void;
}): React.ReactElement {
  return (
    <div id={id} className="directory-panel">
      <FilterGroup label="Where it runs" className="pill-hosting" options={HOSTING_FILTERS} selected={hosting} onSelect={onHosting} />
      <FilterGroup label="What it asks for" className="pill-cap" options={CAP_FILTERS} selected={cap} onSelect={onCap} />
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
