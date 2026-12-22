import React, { useEffect, useId, useMemo, useState } from 'react';
import { listApps, type AppCard as AppCardData, type CapabilityFilter, type Category, type HostingFilter } from '../lib/api';
import { navigate, type Route } from '../lib/router';
import { setTitle } from '../lib/meta';
import { AppGrid } from '../components/directory/AppCard';
import { CAP_FILTERS, HOSTING_FILTERS, SORTS, CategoriesNotice, CategoryChips, FilterPanel, Pagination, SearchBox, SortSelect, SubcategoryChips } from '../components/directory/Controls';
import './directory.css';

interface Filters {
  q: string;
  category: string;
  subcategory: string;
  tag: string;
  author: string;
  cap: CapabilityFilter | '';
  hosting: HostingFilter | '';
  sort: string;
  page: number;
}

function selectedSort(raw: string | null | undefined, q: string): string {
  if (raw === 'relevance' && q) return raw;
  return SORTS.some((sort) => sort.id === raw) ? raw! : q ? 'relevance' : 'trending';
}

function buildUrl(f: Partial<Filters>): string {
  const qs = new URLSearchParams();
  if (f.q) qs.set('q', f.q);
  if (f.category && f.category !== 'all') {
    qs.set('category', f.category);
    if (f.subcategory && f.subcategory !== 'all') qs.set('subcategory', f.subcategory);
  }
  if (f.tag) qs.set('tag', f.tag);
  if (f.author) qs.set('author', f.author);
  if (f.cap) qs.set('cap', f.cap);
  if (f.hosting) qs.set('hosting', f.hosting);
  // Searching defaults to relevance; browsing defaults to trending. Only
  // omit the applicable default, or Trending silently becomes Best match.
  const sort = selectedSort(f.sort, f.q ?? '');
  if (sort !== (f.q ? 'relevance' : 'trending')) qs.set('sort', sort);
  if (f.page && f.page > 1) qs.set('page', String(f.page));
  const s = qs.toString();
  return s ? `/apps?${s}` : '/apps';
}

function asCap(v: string | null): CapabilityFilter | '' {
  return CAP_FILTERS.some((c) => c.id === v) ? (v as CapabilityFilter) : '';
}

function asHosting(v: string | null): HostingFilter | '' {
  return HOSTING_FILTERS.some((h) => h.id === v) ? (v as HostingFilter) : '';
}

/**
 * The page number an address asks for: a positive integer, or 1. Anything
 * else — `abc`, `-3`, `2.5`, `1e3`, a number too large to hold — used to be
 * handed to `Number()` and, when that gave a finite value, sent to the API
 * as it was. Bounded above only so the value stays an integer; a page past
 * the last one is clamped once the reply says how many there are.
 */
export function parsePageParam(raw: string | null): number {
  if (raw === null || !/^[1-9][0-9]{0,8}$/.test(raw)) return 1;
  return Number(raw);
}

/*
 * The Apps page: the directory, and nothing in front of it. The heading with
 * the search, one row of categories, and the list, in the first screen of a
 * phone and a laptop alike. What an app asks for and where it runs is behind
 * one Filters button: it is a question few visitors arrive with.
 *
 * The categories are labels and chips. When their request fails the listing
 * is still asked for and still shown, without them; the failure is a notice
 * with a retry, not a reason to show nothing.
 */
export function DirectoryPage({
  route,
  categories,
  categoriesError,
  onRetryCategories,
}: {
  route: Route;
  categories: Category[];
  categoriesError: string | null;
  onRetryCategories: () => void;
}): React.ReactElement {
  const q = route.query.get('q') ?? '';
  const rawCat = route.query.get('category') ?? 'all';
  const rawSub = route.query.get('subcategory') ?? '';
  let category = rawCat;
  let subcategory = rawSub;
  if (rawCat.includes('/')) {
    const [cPart, sPart] = rawCat.split('/', 2);
    category = cPart || 'all';
    if (!subcategory && sPart) subcategory = sPart;
  } else if (!subcategory && (rawCat === 'story' || rawCat === 'strategy') && !categories.some((c) => c.id === rawCat)) {
    category = 'games';
    subcategory = rawCat;
  }
  if (category === 'all') subcategory = '';
  const tag = route.query.get('tag') ?? '';
  const author = route.query.get('author') ?? '';
  const cap = asCap(route.query.get('cap'));
  const hosting = asHosting(route.query.get('hosting'));
  const rawSort = route.query.get('sort');
  const sort = selectedSort(rawSort, q);
  const rawPage = route.query.get('page');
  const page = parsePageParam(rawPage);
  const filters: Filters = { q, category, subcategory, tag, author, cap, hosting, sort, page };
  const narrowed = Boolean(category !== 'all' || subcategory || tag || author || cap || hosting);
  const filtered = Boolean(q) || narrowed;

  // Three things the listing can be: not loaded yet (no reply so far), a
  // reply with nothing in it, and a request that failed. They used to share
  // one look. The last keeps whatever was on screen — the previous list is
  // more use than a blank — and says so, with a retry.
  const [apps, setApps] = useState<AppCardData[]>([]);
  const [total, setTotal] = useState(0);
  const [pages, setPages] = useState(1);
  const [loaded, setLoaded] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const current = categories.find((c) => c.id === category);
  const currentSub = current?.subcategories?.find((s) => s.slug === subcategory);
  // Games lead the row: they need no explaining, and there are few of them among the rest.
  const ordered = useMemo(() => [...categories].sort((a, b) => Number(b.id === 'games') - Number(a.id === 'games')), [categories]);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const panelId = useId();
  const capName = CAP_FILTERS.find((c) => c.id === cap)?.name;
  const hostingName = HOSTING_FILTERS.find((h) => h.id === hosting)?.name;

  // The title names what the list is narrowed to, in the order the heading
  // over the grid does, so a tab, bookmark, or social preview says which list it is.
  useEffect(() => {
    const pageSuffix = page > 1 ? ` (Page ${page})` : '';
    const catLabel = current?.name ?? category;
    const catHeading = /\bapps$/i.test(catLabel) ? catLabel : `${catLabel} Apps`;
    const nextTitle = q
      ? `${q} — apps on SoftN`
      : author
        ? `Apps by ${author}${pageSuffix} — SoftN`
        : category !== 'all'
          ? subcategory
            ? `${currentSub?.name ?? subcategory} — ${catLabel}${pageSuffix} — SoftN`
            : `${catHeading}${pageSuffix} — SoftN`
          : tag
            ? `Apps tagged #${tag}${pageSuffix} — SoftN`
            : hostingName
              ? `Apps: ${hostingName}${pageSuffix} — SoftN`
              : capName
                ? `Apps: ${capName}${pageSuffix} — SoftN`
                : `Apps Directory${pageSuffix} — SoftN`;
    setTitle(nextTitle);
  }, [q, author, category, subcategory, current?.name, currentSub?.name, tag, hostingName, capName, page]);

  // An address that says page=abc, page=0 or page=1 means page 1, and the
  // address is made to say so — replaced, so back does not return to it.
  useEffect(() => {
    if ((rawPage !== null && rawPage !== (page > 1 ? String(page) : null)) || (rawSort !== null && rawSort !== sort)) navigate(buildUrl(filters), true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rawPage, page, rawSort, sort]);

  useEffect(() => {
    const ac = new AbortController();
    setLoading(true);
    listApps({ q, category, subcategory: subcategory || undefined, tag, author, cap, hosting, sort: sort === 'relevance' ? undefined : sort, page, perPage: 24 }, ac.signal)
      .then((r) => {
        // A reply for a request this page has moved past is never painted,
        // whether or not the request honoured the abort.
        if (ac.signal.aborted) return;
        if (page > r.pages && r.pages >= 1) {
          // Past the last page: ask for the last one instead, in place.
          navigate(buildUrl({ ...filters, page: r.pages }), true);
          return;
        }
        setApps(r.items);
        setTotal(r.total);
        setPages(Math.max(1, r.pages));
        setLoaded(true);
        setError(null);
        setLoading(false);
      })
      .catch((e) => {
        if (ac.signal.aborted) return;
        setError(e instanceof Error ? e.message : String(e));
        setLoading(false);
      });
    return () => ac.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, category, subcategory, tag, author, cap, hosting, sort, page, attempt]);

  const go = (next: Partial<Filters>) => {
    const merged: Partial<Filters> = { ...filters, page: 1, ...next };
    if ('category' in next && !('subcategory' in next)) merged.subcategory = '';
    navigate(buildUrl(merged));
  };

  // What the listing is showing, in the section's own heading. The page is
  // always "Apps"; the heading over the grid says which ones.
  let heading: React.ReactNode = 'All apps';
  if (q) heading = <>Matching “{q}”</>;
  else if (author) heading = <>By {author}</>;
  else if (current && subcategory) heading = <>{current.name} <span className="muted" aria-hidden="true">›</span> {currentSub?.name ?? subcategory}</>;
  else if (current) heading = current.name;
  // The category is known by id even when the categories request failed.
  else if (category !== 'all') heading = <>In {category}{subcategory ? ` / ${subcategory}` : ''}</>;
  else if (tag) heading = <>Tagged #{tag}</>;
  else if (hostingName) heading = hostingName;
  else if (cap) heading = CAP_FILTERS.find((c) => c.id === cap)?.name ?? 'All apps';

  // The line is read out when it changes. While the next list is on its way it
  // keeps the count it has: with a search that follows the typing, a word for
  // every letter would be read instead of the answer.
  const count = !loaded ? 'Loading…' : total === 0 ? 'Nothing matches.' : `${total} app${total === 1 ? '' : 's'}${pages > 1 ? `, page ${page} of ${pages}` : ''}`;
  const filtersOn = Number(Boolean(hosting)) + Number(Boolean(cap));
  const empty = loaded && !loading && !error && total === 0;
  // What the page does not show in place already. The search is in its box, with a
  // button that clears it; a category is black in its row, beside "All". One the
  // row does not have (a mistyped address, categories that did not load) is here.
  const categoriesKnown = categories.length > 0 || categoriesError !== null;
  const activeFilters = [
    ...(category !== 'all' && !current && categoriesKnown ? [{ label: `Category: ${category}`, clear: { category: 'all', subcategory: '' } }] : []),
    ...(subcategory && !currentSub && categoriesKnown ? [{ label: `Subcategory: ${subcategory}`, clear: { subcategory: '' } }] : []),
    ...(tag ? [{ label: `Tag: #${tag}`, clear: { tag: '' } }] : []),
    ...(author ? [{ label: `Author: ${author}`, clear: { author: '' } }] : []),
    ...(hosting ? [{ label: HOSTING_FILTERS.find((item) => item.id === hosting)!.name, clear: { hosting: '' as const } }] : []),
    ...(cap ? [{ label: CAP_FILTERS.find((item) => item.id === cap)!.name, clear: { cap: '' as const } }] : []),
  ];

  return (
    <main id="main" className="directory">
      <div className="wrap">
        <header className="directory-top">
          <div className="directory-intro">
            <h1 className="page-title">Apps</h1>
            <p className={`directory-lede${author && !q ? '' : ' directory-lede-plain'}`}>
              {author && !q ? (
                <>
                  Everything {author} has published. <a href={buildUrl({ ...filters, author: '', page: 1 })}>All authors</a>
                </>
              ) : (currentSub?.description || current?.description) && !q ? (
                currentSub?.description || current?.description
              ) : (
                <>
                  Games and tools that run in your browser, with nothing to install.
                  {ordered[0]?.id === 'games' && ordered[0].apps > 0 && (
                    <>
                      {' '}
                      New here? <a href="/apps?category=games">Start with a game</a>.
                    </>
                  )}
                </>
              )}
            </p>
          </div>
          {/* The address follows the typing and Back does not step through it. */}
          <SearchBox
            initial={q}
            onSearch={(value) => navigate(buildUrl({ ...filters, page: 1, q: value, sort: value && !q ? 'relevance' : sort }), true)}
          />
        </header>

        <section className="directory-all" aria-labelledby="all-apps-title">
          <div className="directory-tools">
            {!categoriesKnown && <div className="directory-categories directory-categories-wait" aria-hidden="true" />}
            {categories.length > 0 && (
              <nav className="directory-categories" aria-label="Categories">
                <CategoryChips
                  categories={ordered}
                  selected={category}
                  hrefFor={(id) => buildUrl({ ...filters, page: 1, category: id, subcategory: '' })}
                  onSelect={(id) => go({ category: id, subcategory: '' })}
                  collapseEmpty
                />
                {current && (
                  <SubcategoryChips
                    parent={current}
                    selected={subcategory}
                    hrefFor={(subSlug) => buildUrl({ ...filters, page: 1, category: current.id, subcategory: subSlug })}
                    onSelect={(subSlug) => go({ category: current.id, subcategory: subSlug })}
                  />
                )}
              </nav>
            )}
            <div className="directory-tools-end">
              <button type="button" className="directory-filter-button" aria-expanded={filtersOpen} aria-controls={panelId} onClick={() => setFiltersOpen((open) => !open)}>
                Filters
                {filtersOn > 0 && (
                  <span className="directory-filter-count">
                    {filtersOn}
                    <span className="visually-hidden"> on</span>
                  </span>
                )}
                <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="m2 3.5 3 3 3-3" />
                </svg>
              </button>
              <SortSelect value={sort} searching={Boolean(q)} onChange={(s) => go({ sort: s })} />
            </div>
          </div>
          {filtersOpen && <FilterPanel id={panelId} hosting={hosting} cap={cap} onHosting={(id) => go({ hosting: id })} onCap={(id) => go({ cap: id })} />}
          {/* One failure, one notice: when the list has not loaded either, its notice below says so and its Retry asks for both. */}
          <CategoriesNotice error={error ? null : categoriesError} onRetry={onRetryCategories} />
          {activeFilters.length > 0 && (
            <div className="directory-active-filters" role="group" aria-label="Active filters">
              {activeFilters.map((filter) => (
                <a key={filter.label} className="pill directory-filter-remove" href={buildUrl({ ...filters, ...filter.clear, page: 1 })} aria-label={`Remove ${filter.label}`}>
                  <span>{filter.label}</span><span aria-hidden="true">×</span>
                </a>
              ))}
              {activeFilters.length > 1 && <a className="directory-clear-filters" href={buildUrl({ q, sort })}>Clear all</a>}
            </div>
          )}
          <div className="directory-section-head">
            <h2 id="all-apps-title" className="directory-section-title">
              {heading}
            </h2>
            {!error && (
              <p className="directory-count" aria-live="polite">
                {count}
              </p>
            )}
          </div>
          {error && (
            <div className="notice" role="alert">
              <strong>Could not load the apps.</strong> {error}{' '}
              {apps.length > 0 && 'The list below is the last one that loaded. '}
              <button
                type="button"
                className="cta cta-small"
                disabled={loading}
                onClick={() => {
                  setAttempt((n) => n + 1);
                  if (categoriesError) onRetryCategories();
                }}
              >
                {loading ? 'Retrying…' : 'Retry'}
              </button>
            </div>
          )}
          {(!error || apps.length > 0) && <AppGrid apps={apps} categories={categories} skeleton={loading && !error ? 8 : 0} loading={loading} />}
          {empty && (
            <div className="empty">
              <p className="empty-title">No app matches that yet.</p>
              <p className="muted">
                {q
                  ? narrowed
                    ? 'Try a different word, or fewer filters.'
                    : 'Try a different word.'
                  : filtered
                    ? 'Try fewer filters, or a different word.'
                    : 'The directory is empty. Drop .softn files anywhere on this page to publish them, one or a folder at once.'}
              </p>
              <p className="app-actions">
                {q && (
                  <a className="cta cta-primary" href={buildUrl({ ...filters, q: '', page: 1 })}>
                    Clear the search
                  </a>
                )}
                {narrowed && (
                  <a className={`cta ${q ? '' : 'cta-primary'}`} href={buildUrl({ sort })}>
                    Clear the filters
                  </a>
                )}
                <a className={`cta ${filtered ? '' : 'cta-primary'}`} href="/publish">
                  {filtered ? 'Publish an app' : 'Publish the first one'}
                </a>
              </p>
            </div>
          )}
          {!error && !loading && <Pagination page={page} pages={pages} hrefFor={(p) => buildUrl({ ...filters, page: p })} onPage={(p) => navigate(buildUrl({ ...filters, page: p }))} />}
        </section>
      </div>
    </main>
  );
}
