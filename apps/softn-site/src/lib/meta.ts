import type { Page } from './router';

/**
 * The head of the document, per page.
 *
 * index.html is one file for every route, so without this every page of the
 * site declared itself a copy of the front page: `<link rel="canonical">`
 * pointed at `https://softn.com/` from /apps, /publish and every app's page,
 * which asks a search engine to drop them in favour of `/`. The title was
 * already set per page; the canonical URL, the description and their Open
 * Graph twins now follow it, and a path the site does not have says
 * `noindex` rather than being indexed as a second copy of the 404 page.
 */

export const HOME_TITLE = 'SoftN: open an app, change it, share it as one file';

export const HOME_DESCRIPTION =
  'Play and edit whole apps and 3D games in your browser, with nothing to install and no account. Make your own with AI or by hand, in HTML, React, Vue, PHP or Python with SQLite, and share it as one .softn file.';

export const HOME_IMAGE_PATH = '/og.png';
export const HOME_IMAGE_ALT = 'SoftN — a directory of sandboxed apps, and the runtime that runs them.';

export interface PageMeta {
  /** Path of the canonical URL, on the canonical origin. */
  path: string;
  title?: string;
  description: string;
  indexable: boolean;
  /** Default social card image path (reset on SPA navigation away from `/app/<slug>`). */
  image?: string;
  imageAlt?: string;
}

export function metaFor(page: Page, query?: URLSearchParams): PageMeta {
  switch (page.kind) {
    case 'home':
      return {
        path: '/',
        title: HOME_TITLE,
        description: HOME_DESCRIPTION,
        indexable: true,
        image: HOME_IMAGE_PATH,
        imageAlt: HOME_IMAGE_ALT,
      };
    case 'directory': {
      const rawCat = (query?.get('category') ?? '').trim().toLowerCase();
      const rawSub = (query?.get('subcategory') ?? '').trim().toLowerCase();
      let cat = rawCat === 'all' ? '' : rawCat;
      let sub = rawSub === 'all' ? '' : rawSub;
      if (cat.includes('/')) {
        const [cPart, sPart] = cat.split('/', 2);
        cat = cPart === 'all' ? '' : cPart;
        if (!sub && sPart && sPart !== 'all') sub = sPart;
      } else if (!sub && (cat === 'story' || cat === 'strategy')) {
        sub = cat;
        cat = 'games';
      }
      if (!cat) sub = '';
      const rawPage = Number.parseInt((query?.get('page') ?? '').trim(), 10);
      const pageNum = Number.isFinite(rawPage) && rawPage > 1 ? rawPage : 1;
      const hasDynamicFilter = Boolean(
        query?.get('q')?.trim()
        || query?.get('tag')?.trim()
        || query?.get('author')?.trim()
        || query?.get('cap')?.trim()
        || query?.get('hosting')?.trim()
      );
      const params = new URLSearchParams();
      if (cat) params.set('category', cat);
      if (sub) params.set('subcategory', sub);
      if (pageNum > 1) params.set('page', String(pageNum));
      const qs = params.toString();
      // No title: the directory names the list it shows itself (the search,
      // the author, the category by its name). Its effect runs before this
      // one, a child's before its parent's, so a title here was written over
      // it whenever both ran: "Apps Directory" for a search, "Ai Apps" for
      // the category the directory calls "AI & Agents".
      return {
        path: qs ? `/apps?${qs}` : '/apps',
        description:
          'Apps people made with SoftN: games, tools and experiments that run in your browser, with their source to read and remix.',
        indexable: !hasDynamicFilter,
        image: HOME_IMAGE_PATH,
        imageAlt: HOME_IMAGE_ALT,
      };
    }
    case 'publish': {
      const isParameterized = Boolean(query?.get('remix')?.trim() || query?.get('update')?.trim());
      return {
        path: '/publish',
        title: 'Publish an app — SoftN',
        description: 'Publish a .softn file to the SoftN directory. No account needed: you get an edit key with it, for changing the app later.',
        indexable: !isParameterized,
        image: HOME_IMAGE_PATH,
        imageAlt: HOME_IMAGE_ALT,
      };
    }
    case 'runtimes':
      return {
        path: '/runtimes',
        title: 'Open Flash, Excel, Access, .NET and Android files — SoftN',
        description:
          'Play old Flash games, change an Excel sheet, open an Access database, and run small Windows and Android apps in your browser. Nothing to install.',
        indexable: true,
        image: HOME_IMAGE_PATH,
        imageAlt: HOME_IMAGE_ALT,
      };
    case 'app':
      return {
        path: `/app/${encodeURIComponent(page.slug)}`,
        description: 'A SoftN app: run it in your browser, read its source and remix it.',
        indexable: true,
      };
    case 'not-found':
      return {
        path: '/',
        description: HOME_DESCRIPTION,
        indexable: false,
        image: HOME_IMAGE_PATH,
        imageAlt: HOME_IMAGE_ALT,
      };
  }
}

function ensure<T extends HTMLElement>(doc: Document, selector: string, create: () => T): T {
  const found = doc.head.querySelector<T>(selector);
  if (found) return found;
  const element = create();
  doc.head.appendChild(element);
  return element;
}

function metaTag(doc: Document, attribute: 'name' | 'property', key: string): HTMLMetaElement {
  return ensure(doc, `meta[${attribute}="${key}"]`, () => {
    const meta = doc.createElement('meta');
    meta.setAttribute(attribute, key);
    return meta;
  });
}

/**
 * The origin canonical URLs are written on: the one index.html declares, so a
 * deployment that rewrites it keeps its own, and this page's origin if the
 * file declares none.
 */
function canonicalOrigin(doc: Document): string {
  if (doc.head.childElementCount === 0) {
    if (doc.documentElement) delete doc.documentElement.dataset.softnCanonicalOrigin;
    return doc.location?.origin ?? '';
  }
  const declared = doc.head.querySelector<HTMLLinkElement>('link[rel="canonical"]')?.getAttribute('href');
  try {
    if (declared) {
      const parsed = new URL(declared).origin;
      if (doc.documentElement) doc.documentElement.dataset.softnCanonicalOrigin = parsed;
      return parsed;
    }
  } catch {
    /* a relative or broken href: fall through */
  }
  const remembered = doc.documentElement?.dataset.softnCanonicalOrigin;
  if (remembered) return remembered;
  return doc.location?.origin ?? '';
}

const homeLdJsonByDoc = new WeakMap<Document, string | null>();

function captureHomeLdJson(doc: Document): string | null {
  if (!homeLdJsonByDoc.has(doc)) {
    const el = doc.head.querySelector<HTMLScriptElement>('script#softn-ld-json[type="application/ld+json"]');
    homeLdJsonByDoc.set(doc, el?.textContent ?? null);
  }
  return homeLdJsonByDoc.get(doc) ?? null;
}

export function applyMeta(meta: PageMeta, doc: Document = document): void {
  const origin = canonicalOrigin(doc);
  const url = `${origin}${meta.path}`;
  const homeLdJson = captureHomeLdJson(doc);
  // Clean up route-scoped tags left over from previous pages during SPA transitions.
  doc.head.querySelectorAll('link[rel="prev"], link[rel="next"]').forEach((el) => el.remove());
  doc.head.querySelectorAll('script[type="application/ld+json"]').forEach((el) => el.remove());
  if (meta.path === '/' && homeLdJson) {
    const script = doc.createElement('script');
    script.type = 'application/ld+json';
    script.id = 'softn-ld-json';
    script.textContent = homeLdJson;
    doc.head.appendChild(script);
  }
  if (!meta.path.startsWith('/app/')) {
    doc.head.querySelector('meta[name="softn:app"]')?.remove();
  }
  const ogType = doc.head.querySelector<HTMLMetaElement>('meta[property="og:type"]');
  if (ogType) ogType.content = meta.path.startsWith('/app/') ? 'article' : 'website';

  if (meta.indexable) {
    const canonical = ensure(doc, 'link[rel="canonical"]', () => {
      const link = doc.createElement('link');
      link.rel = 'canonical';
      return link;
    });
    canonical.href = url;
    metaTag(doc, 'property', 'og:url').content = url;
  } else {
    // Avoid contradictory `noindex` + cross-URL `<link rel="canonical">` signals.
    doc.head.querySelector('link[rel="canonical"]')?.remove();
    doc.head.querySelector('meta[property="og:url"]')?.remove();
  }
  if (meta.title) setTitle(meta.title, doc);
  setDescription(meta.description, doc);
  if (meta.image) {
    setImage(meta.image, meta.imageAlt, doc);
  } else {
    doc.head.querySelector('meta[property="og:image"]')?.remove();
    doc.head.querySelector('meta[name="twitter:image"]')?.remove();
    doc.head.querySelector('meta[property="og:image:alt"]')?.remove();
    doc.head.querySelector('meta[name="twitter:image:alt"]')?.remove();
    doc.head.querySelector('meta[property="og:image:width"]')?.remove();
    doc.head.querySelector('meta[property="og:image:height"]')?.remove();
  }
  const robots = doc.head.querySelector<HTMLMetaElement>('meta[name="robots"]');
  if (meta.indexable) {
    if (robots && /noindex/i.test(robots.content)) robots.remove();
  } else {
    metaTag(doc, 'name', 'robots').content = 'noindex';
  }
}

/** Update document title together with Open Graph and Twitter card titles. */
export function setTitle(title: string, doc: Document = document): void {
  const text = title.trim();
  if (!text) return;
  doc.title = text;
  metaTag(doc, 'property', 'og:title').content = text;
  metaTag(doc, 'name', 'twitter:title').content = text;
}

/** Update Open Graph and Twitter card image tags on SPA navigation. */
export function setImage(imageUrl: string, alt?: string, doc: Document = document): void {
  const raw = imageUrl.trim();
  if (!raw) return;
  const origin = canonicalOrigin(doc);
  const abs = /^https?:\/\//i.test(raw) ? raw : `${origin}${raw.startsWith('/') ? raw : `/${raw}`}`;
  metaTag(doc, 'property', 'og:image').content = abs;
  metaTag(doc, 'name', 'twitter:image').content = abs;
  if (raw === '/og.png' || abs === `${origin}/og.png`) {
    metaTag(doc, 'property', 'og:image:width').content = '1200';
    metaTag(doc, 'property', 'og:image:height').content = '630';
  } else {
    doc.head.querySelector('meta[property="og:image:width"]')?.remove();
    doc.head.querySelector('meta[property="og:image:height"]')?.remove();
  }
  if (alt && alt.trim()) {
    metaTag(doc, 'property', 'og:image:alt').content = alt.trim();
    metaTag(doc, 'name', 'twitter:image:alt').content = alt.trim();
  }
}

/** A page with a better description than its route's — an app's own — sets it here. */
export function setDescription(description: string, doc: Document = document): void {
  const text = description.trim();
  if (!text) return;
  metaTag(doc, 'name', 'description').content = text;
  metaTag(doc, 'property', 'og:description').content = text;
  metaTag(doc, 'name', 'twitter:description').content = text;
}
