import React, { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { withRemix } from '@softn/bundle-format/links';
import { thumbnailMime } from '@softn/bundle-format/thumbnail';
import { ApiError, getApp, isPublicServerHostingAllowed, publish, type AppCard, type Category, type HostingMode, type Published } from '../../lib/api';
import { rememberKey, savedKeys, type KeyStoreResult } from '../../lib/keyStore';
import { copyText } from '../../lib/share';
import { formatBytes } from '../../lib/format';
import { BUILDER_HREF, GAME_HREF, STUDIO_HREF } from '../../lib/appUrls';
import { navigate, type Route } from '../../lib/router';
import type { Inspection } from '../../lib/inspectBundle';
import { describeHandoffFailure, handoffIdFrom, takeBundleHandoff, type HandoffSource } from '../../lib/handoff';
import { bundleFiles } from '../../lib/dropped';
import { isSettled, pendingCount, type SelectOptions } from '../../lib/selection';
import { backendName } from '../../lib/trust';
import { BundleDrop } from './BundleDrop';
import { CategoryPicker } from './CategoryPicker';
import { HostingFields } from './HostingFields';
import { KeyBackupDownload, KeyKeptNotice, PushWithGit } from './keys';
import { ListingPreview } from './ListingPreview';
import { OtherWays } from './OtherWays';
import { ChangeWithKey, holdsKeys, YourApps } from './YourApps';
import { AUTHOR_KEY, PrepublishReport, errorText, singleItem, useDroppedBundles, useSelection, useThumbnail, type CategoriesStatus } from './shared';

const AgentSubmission = lazy(() => import('./AgentSubmission'));

/**
 * One bundle of several dropped together, and what became of it. `info` is
 * null only for a file that could not be read at all. `reading` is a
 * skipped row being read again at the visitor's request.
 */
interface BatchItem {
  id: number;
  file: File;
  info: Inspection | null;
  status: 'pending' | 'reading' | 'publishing' | 'done' | 'failed' | 'skipped';
  result?: Published;
  error?: string;
  /** For a skipped row: whether the read failed (worth trying again) or the inspector refused the file (not). */
  cause?: 'read' | 'inspection';
  /** Whether the edit key could be kept in this browser. */
  kept?: KeyStoreResult;
}

/** What a row the visitor stopped the batch before says. */
const STOPPED = 'Not published: the batch was stopped before its turn.';

/** What came with an app sent here from an editor, besides the app. It leaves with it. */
interface Handed {
  from: HandoffSource;
  picture?: Uint8Array;
  remixOf?: string;
}

const EDITORS: Partial<Record<HandoffSource, string>> = { studio: 'Agent', builder: 'Builder', game: 'Game Studio' };

/** Match the directory's slug rule closely enough to spot an app this browser already owns. */
function slugifyName(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** The name this browser last published under. */
function rememberedAuthor(): string {
  try {
    return localStorage.getItem(AUTHOR_KEY) ?? '';
  } catch {
    return '';
  }
}

/**
 * Resolve manifest category / subcategory hints against the directory's live
 * hierarchy. Accepts ids, slugs, names, or `parent/sub` paths.
 */
function resolveManifestCategory(
  categories: Category[],
  rawCategory?: string,
  rawSubcategory?: string,
): { category: string; subcategory: string } | null {
  if (!rawCategory && !rawSubcategory) return null;
  const norm = (s: string) => s.trim().toLowerCase();
  let catHint = rawCategory ? norm(rawCategory) : '';
  let subHint = rawSubcategory ? norm(rawSubcategory) : '';
  if (catHint.includes('/') && !subHint) {
    const [p, s] = catHint.split('/', 2);
    catHint = norm(p);
    subHint = norm(s);
  }
  const matchSub = (parent: Category, hint: string): string => {
    if (!hint || !parent.subcategories?.length) return '';
    const found = parent.subcategories.find(
      (s) => norm(s.slug) === hint || norm(s.id) === hint || norm(s.name) === hint,
    );
    return found ? found.slug : '';
  };
  if (catHint) {
    const direct = categories.find(
      (c) => norm(c.id) === catHint || (c.slug && norm(c.slug) === catHint) || norm(c.name) === catHint,
    );
    if (direct) {
      return { category: direct.id, subcategory: matchSub(direct, subHint) };
    }
    // Check if the manifest gave a subcategory name/slug directly.
    for (const parent of categories) {
      const sub = matchSub(parent, catHint);
      if (sub) return { category: parent.id, subcategory: sub };
    }
  }
  if (subHint) {
    for (const parent of categories) {
      const sub = matchSub(parent, subHint);
      if (sub) return { category: parent.id, subcategory: sub };
    }
  }
  return null;
}

export function NewAppPage({
  route,
  categories,
  onCategories,
  another,
  onPublishAnother,
  categoriesError,
  onRetryCategories,
}: { route: Route; categories: Category[]; onCategories: (c: Category[]) => void; another: boolean; onPublishAnother: () => void } & CategoriesStatus): React.ReactElement {
  const remixOf = route.query.get('remix') ?? '';
  /** The app this one is a copy of: from the address, or from the editor it was sent from. Empty when there is none. */
  const [parentSlug, setParentSlug] = useState(remixOf);
  const [loadedParent, setLoadedParent] = useState<AppCard | null>(null);
  const [parentGone, setParentGone] = useState(false);
  const parent = loadedParent?.slug === parentSlug ? loadedParent : null;
  const [selection, selector] = useSelection();
  /**
   * The form is the second step. It opens on a file that can be published, by
   * hand, and for a remix, and stays open: what is in it is not to go away
   * while another file is read.
   */
  const [opened, setOpened] = useState(remixOf !== '');
  /** Whether this browser has apps of its own to list; without any, one line says how to change one. */
  const [listed, setListed] = useState(holdsKeys);
  const yours = useRef<HTMLElement>(null);
  const [arriving, setArriving] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const single = singleItem(selection);
  const info = single?.info ?? null;
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [author, setAuthor] = useState(rememberedAuthor);
  const [category, setCategory] = useState('');
  const [subcategory, setSubcategory] = useState('');
  const [tags, setTags] = useState('');
  const [notes, setNotes] = useState('');
  const [hosting, setHosting] = useState<HostingMode>('browser');
  const [backendUrl, setBackendUrl] = useState('');
  const [withholdBackend, setWithholdBackend] = useState(false);
  const [website, setWebsite] = useState('');
  // The SPA can move between two /publish URLs without unmounting this
  // form. A route change (including Back) must never restore an old grant.
  const [agentRoute, setAgentRoute] = useState<Route>();
  const [showMore, setShowMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pictureError, setPictureError] = useState<string | null>(null);
  const { thumb, preparing, take: takeThumb, keep: keepThumb, clear: clearThumb } = useThumbnail(setPictureError);
  /** The editor the picture came from, while it is the one that came with the app. */
  const [pictureFrom, setPictureFrom] = useState<string | null>(null);
  const handedRef = useRef<{ picture: boolean; remix: string | null }>({ picture: false, remix: null });
  const [result, setResult] = useState<Published | null>(null);
  const [keyKept, setKeyKept] = useState<KeyStoreResult>('stored');
  const [copied, setCopied] = useState(false);
  const [batch, setBatch] = useState<BatchItem[] | null>(null);
  const [adminKey, setAdminKey] = useState('');
  /**
   * The batch publish under way, if any. Start over used to clear the rows
   * and leave the loop running over the batch it had captured, so every
   * bundle still to go was published anyway, with no row left to say so.
   * Now it asks the run to stop: the upload in flight finishes, the rest
   * are marked as not published, and the rows say which went live.
   */
  const batchRun = useRef<{ stopped: boolean } | null>(null);
  const [stopping, setStopping] = useState(false);
  /** `busy`, for the drop handlers, which outlive a render: a publish in flight is not to have its selection replaced. */
  const busyRef = useRef(false);
  /** What the last bundle chosen put in the form; '' for a field it left as it was (see takeFiles). */
  const filledRef = useRef({ name: '', description: '', author: '', tags: '', category: '', subcategory: '' });
  /** What the form holds, for callbacks that outlive a render. */
  const formRef = useRef(filledRef.current);
  formRef.current = { name, description, author, tags, category, subcategory };
  /** Whether the visitor manually picked a hosting mode, so auto-defaults do not overwrite it. */
  const hostingTouchedRef = useRef(false);
  /** Latest categories list for callbacks that outlive a render. */
  const categoriesRef = useRef(categories);
  categoriesRef.current = categories;
  const working = (on: boolean) => {
    busyRef.current = on;
    setBusy(on);
  };

  useEffect(() => {
    document.title = 'Publish an app — SoftN';
  }, []);

  useEffect(() => {
    if (!parentSlug || loadedParent?.slug === parentSlug) return undefined;
    const ac = new AbortController();
    getApp(parentSlug, ac.signal)
      .then((p) => {
        setLoadedParent(p);
        setParentSlug(p.slug);
        if (handedRef.current.remix === parentSlug) handedRef.current.remix = p.slug;
        // Asked now, not when the request left: what was chosen meanwhile stays.
        const form = formRef.current;
        if (!form.category) {
          setCategory(p.category);
          setSubcategory(p.subcategory ?? '');
        }
        if (!form.tags) setTags(p.tags.join(', '));
      })
      .catch((err) => {
        // The directory refuses a copy of an app it does not have, so the
        // credit goes; for any other failure it stays, by its address.
        if (ac.signal.aborted || !(err instanceof ApiError) || err.status !== 404) return;
        setParentSlug('');
        setParentGone(true);
      });
    return () => ac.abort();
  }, [parentSlug, loadedParent]);

  // If categories finish loading after a bundle with a manifest category was dropped,
  // apply that manifest category while the visitor hasn't picked one yet.
  useEffect(() => {
    if (!info || category || categories.length === 0) return;
    const resolved = resolveManifestCategory(categories, info.manifestCategory, info.manifestSubcategory);
    if (resolved) {
      setCategory(resolved.category);
      if (resolved.subcategory) setSubcategory(resolved.subcategory);
      filledRef.current.category = resolved.category;
      filledRef.current.subcategory = resolved.subcategory;
    }
  }, [categories, info, category]);

  // One file is the form below; several are a batch, each named and described
  // from its manifest and all filed under one category. A file that is not a
  // bundle is left out; a bundle the directory would refuse is listed as
  // skipped, with the reason. The controller owns the reads: the limits are
  // checked before a byte is read, a few files are inspected at a time, and
  // a result for a choice the visitor has since replaced is dropped — so the
  // form's name and the zone's metadata can only ever be this selection's.
  const takeFiles = useCallback(
    async (files: File[], options?: SelectOptions, handed?: Handed) => {
      const bundles = bundleFiles(files);
      if (bundles.length === 0) {
        setFileError('That is not a .softn file. An editor saves one with Download .softn.');
        return;
      }
      // A drop on the page while bundles are uploading would replace the
      // rows the upload is reporting into.
      if (busyRef.current) {
        setFileError('Those were not taken: apps are being published. Drop them again once this is done.');
        return;
      }
      setBatch(null);
      setResult(null);
      setError(null);
      setFileError(null);
      const outcome = await selector.select(bundles, options);
      if (outcome.outcome === 'rejected') {
        setFileError(outcome.reason);
        return;
      }
      if (outcome.outcome !== 'settled') return;
      const chosen = singleItem(selector.state());
      // The picture and the credit an editor sent belong to the app they came
      // with. One the visitor chose since is theirs, like the fields below.
      const before = handedRef.current;
      if (before.picture) clearThumb();
      if (before.remix) {
        setParentGone(false);
        setParentSlug((slug) => (slug === before.remix ? '' : slug));
      }
      handedRef.current = { picture: false, remix: null };
      setPictureFrom(null);
      if (handed) {
        const type = handed.picture && thumbnailMime(handed.picture);
        if (handed.picture && type) {
          keepThumb(new Blob([handed.picture as BlobPart], { type }));
          handedRef.current.picture = true;
          setPictureFrom(EDITORS[handed.from] ?? null);
        }
        setParentGone(false);
        if (handed.remixOf) {
          handedRef.current.remix = handed.remixOf;
          setParentSlug(handed.remixOf);
        }
      }
      if (chosen?.status === 'ready' && chosen.info) {
        setOpened(true);
        const i = chosen.info;
        // A field still holding what the last bundle filled in is the new
        // one's, even when the new one has nothing to put there; one the
        // visitor wrote is theirs. Filled only when empty, a second bundle
        // chosen (Snake, then Tetris) was published under the first one's
        // name; filled only when it had a value, under its author and tags.
        const form = formRef.current;
        const filled = filledRef.current;
        const open = (field: keyof typeof form) => form[field] === '' || form[field] === filled[field];
        const next = { name: '', description: '', author: '', tags: '', category: '', subcategory: '' };
        if (open('name')) setName((next.name = i.name));
        if (open('description')) setDescription((next.description = i.description));
        if (open('author')) {
          next.author = i.manifestAuthor ?? '';
          setAuthor(next.author || rememberedAuthor());
        }
        if (open('tags')) setTags((next.tags = i.manifestTags?.join(', ') ?? ''));
        // A subcategory is its category's. One the visitor chose keeps the
        // category it is in; otherwise the bundle's goes in with its own
        // category, or beside the visitor's when that is the same one.
        const resolved = resolveManifestCategory(categoriesRef.current, i.manifestCategory, i.manifestSubcategory);
        if (open('subcategory')) {
          if (open('category')) setCategory((next.category = resolved?.category ?? ''));
          const under = open('category') ? next.category : form.category;
          setSubcategory((next.subcategory = resolved?.category === under ? resolved.subcategory : ''));
        }
        if (!hostingTouchedRef.current) {
          setHosting(i.backendRuntime && isPublicServerHostingAllowed() ? 'hybrid' : 'browser');
        }
        filledRef.current = next;
      }
    },
    [selector, clearThumb, keepThumb],
  );

  // A batch becomes rows to publish once every file has been read. The rows
  // then belong to the publishing flow — they take on publishing/done/failed —
  // so they are derived once per selection generation, never re-derived under
  // a publish in progress.
  const batchGeneration = useRef(0);
  const nextRowId = useRef(0);
  useEffect(() => {
    if (selection.mode !== 'batch' || !isSettled(selection) || batchGeneration.current === selection.generation) return;
    batchGeneration.current = selection.generation;
    setBatch(selection.items.map((it) => ({ id: ++nextRowId.current, file: it.file, info: it.info, status: it.status === 'ready' ? 'pending' : 'skipped', error: it.error, cause: it.cause })));
  }, [selection]);

  // Bundles dropped on another page of the site, or beside the zone.
  const takeDropped = useCallback(
    (dropped: File[]) => {
      void takeFiles(dropped);
    },
    [takeFiles],
  );
  useDroppedBundles(takeDropped);

  // Opened by Builder or Agent with a bundle staged for this page: take it
  // as if it had been dropped here. A stale or missing hand-off falls back
  // to the ordinary upload, with a line saying why. The hand-off reserves
  // its place in the selection before its bytes arrive: if the visitor
  // chooses a file while the claim is in flight, the hand-off is the older
  // choice and is discarded, along with its failure message.
  useEffect(() => {
    const { opened, id } = handoffIdFrom();
    if (!opened) return;
    const ticket = selector.reserve();
    // The address is a one-shot instruction: once acted on, a reload of this
    // page is an ordinary publish page, not a second claim of the same id.
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('from');
      url.searchParams.delete('handoff');
      window.history.replaceState({}, '', url.pathname + url.search + url.hash);
    } catch {
      /* the address bar stays as it is */
    }
    setArriving(true);
    void takeBundleHandoff(id).then((result) => {
      setArriving(false);
      if (ticket !== selector.generation()) return;
      if (!result.ok) {
        setFileError(describeHandoffFailure(result.reason));
        return;
      }
      const { bytes, name: title, digest, from, picture, remixOf: copyOf } = result.handoff;
      void takeFiles([new File([bytes as BlobPart], `${title || 'app'}.softn`, { type: 'application/zip' })], { ticket, digest }, { from, picture, remixOf: copyOf });
    });
  }, [selector, takeFiles]);

  const byHand = useRef(false);
  const nameRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (opened && byHand.current) nameRef.current?.focus();
    byHand.current = false;
  }, [opened]);

  // The form, the rows of a batch and the page that says it is done replace one another, and the button that was
  // pressed goes with the old one. Whoever pressed it with the keyboard goes on from the new heading.
  const batchDone = batch !== null && !busy && !batch.some((b) => b.status === 'pending' || b.status === 'reading');
  const stage = result ? 'published' : batchDone ? 'batch-done' : batch ? 'batch' : 'form';
  const headingRef = useRef<HTMLHeadingElement>(null);
  // A form for another app is a new one of these, in place of the page the link was on.
  const shownStage = useRef(another ? null : stage);
  useEffect(() => {
    if (shownStage.current !== stage) headingRef.current?.focus();
    shownStage.current = stage;
  }, [stage]);

  const fileUnder = (id: string, part: string) => {
    setCategory(id);
    setSubcategory(part);
  };

  /** From here on the picture, or its absence, is the visitor's choice: another file does not undo it. */
  const ownPicture = () => {
    handedRef.current.picture = false;
    setPictureFrom(null);
    setPictureError(null);
  };

  /** What is still needed before it can be published, in the words beside the button. */
  const missing = preparing
    ? 'Preparing the picture…'
    : !single
      ? 'Choose a .softn file to publish.'
      : single.status === 'inspecting'
        ? 'Reading the file…'
        : single.status !== 'ready'
          ? 'This file cannot be published. Choose another.'
          : !name.trim()
            ? 'Give it a name to publish.'
            : !category
              ? 'Choose a category to publish.'
              : null;

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    // The file and the metadata the visitor has been looking at are one
    // item; only a fully inspected one is sent.
    const chosen = singleItem(selector.state());
    if (!chosen || chosen.status !== 'ready' || missing || busyRef.current) return;
    working(true);
    setError(null);
    try {
      try {
        localStorage.setItem(AUTHOR_KEY, author.trim());
      } catch {
        /* storage blocked */
      }
      const allowPublicHosting = isPublicServerHostingAllowed();
      const effectiveHosting: HostingMode = allowPublicHosting ? hosting : 'browser';
      const r = await publish({
        bundle: chosen.file,
        name: name.trim(),
        description: description.trim(),
        author: author.trim(),
        category,
        subcategory: subcategory || undefined,
        tags,
        notes: notes.trim(),
        parent: parentSlug || undefined,
        thumbnail: thumb?.blob ?? null,
        hosting: effectiveHosting,
        backendUrl: allowPublicHosting ? backendUrl.trim() || undefined : undefined,
        withholdBackend: allowPublicHosting && effectiveHosting === 'server' && withholdBackend,
        website,
      });
      // Publishing succeeded whatever happens to the key here: the two are
      // reported apart, and a key storage could not keep is the visitor's to
      // copy before leaving.
      setKeyKept(r.editKey ? rememberKey(r.app.slug, r.editKey) : 'stored');
      setResult(r);
      window.scrollTo({ top: 0 });
    } catch (err) {
      setError(errorText(err));
    } finally {
      working(false);
    }
  };

  const setItemById = (id: number, patch: Partial<BatchItem>) =>
    setBatch((items) => (items ? items.map((it) => (it.id === id ? { ...it, ...patch } : it)) : items));

  const removeBatchRow = (id: number) => {
    if (busy || !batch || batch.some((b) => b.status === 'reading')) return;
    const index = batch.findIndex((it) => it.id === id);
    if (index < 0) return;
    selector.remove(index);
    setBatch((items) => {
      if (!items) return items;
      const next = items.filter((it) => it.id !== id);
      return next.length === 0 ? null : next;
    });
  };

  // Read one skipped row again. The controller reads the file and drops
  // the result if the selection has moved on; this does the same for the
  // row — a "Start over" (or a new batch) between the click and the read
  // finishing means the row it was for no longer exists, and the batch
  // that exists now is not touched. The other rows are never rewritten:
  // only this row id is patched, from the controller's item for it.
  const retryRow = async (id: number) => {
    const index = batch?.findIndex((it) => it.id === id) ?? -1;
    if (index < 0) return;
    const gen = selector.generation();
    setItemById(id, { status: 'reading', error: undefined, cause: undefined });
    await selector.retry(index);
    if (selector.generation() !== gen) return;
    const it = selector.state().items[index];
    if (!it || it.status === 'inspecting') return;
    setItemById(id, { info: it.info, status: it.status === 'ready' ? 'pending' : 'skipped', error: it.error, cause: it.cause });
  };

  // In order, one request each, so a refusal names the file it was for. The
  // hourly limit ends the batch with what is left marked, not silently lost,
  // and so does the visitor stopping it.
  const publishBatch = async () => {
    if (!batch || busy) return;
    const run = { stopped: false };
    batchRun.current = run;
    working(true);
    setError(null);
    try {
      localStorage.setItem(AUTHOR_KEY, author.trim());
    } catch {
      /* storage blocked */
    }
    let stoppedAt: string | null = null;
    for (let i = 0; i < batch.length; i++) {
      const item = batch[i];
      if (item.status !== 'pending' || !item.info) continue;
      if (run.stopped && !stoppedAt) stoppedAt = STOPPED;
      if (stoppedAt) {
        setItemById(item.id, { status: 'failed', error: stoppedAt });
        continue;
      }
      setItemById(item.id, { status: 'publishing' });
      try {
        const r = await publish({
          bundle: item.file,
          name: item.info.name,
          description: item.info.description,
          author: author.trim(),
          category,
          subcategory: subcategory || undefined,
          tags,
          adminKey: adminKey || undefined,
          website,
        });
        const kept = r.editKey ? rememberKey(r.app.slug, r.editKey) : 'stored';
        setItemById(item.id, { status: 'done', result: r, kept });
      } catch (err) {
        const text = errorText(err);
        setItemById(item.id, { status: 'failed', error: text });
        if (err instanceof ApiError && err.status === 429) {
          stoppedAt = `Not tried: ${text} The site owner's admin key, from data/config.json, is not held to the limit.`;
        }
      }
    }
    batchRun.current = null;
    working(false);
    setStopping(false);
    window.scrollTo({ top: 0 });
  };

  if (agentRoute === route && !remixOf && !parentSlug) return (
    <Suspense fallback={<main id="main" className="publish" role="status">Opening agent submission…</main>}>
      <AgentSubmission selected={single?.status === 'ready' ? single.file : undefined} picture={thumb?.blob}
        categories={categories} onExit={() => setAgentRoute(undefined)} />
    </Suspense>
  );

  if (batch) {
    const ready = batch.filter((b) => b.status === 'pending').length;
    const reading = batch.filter((b) => b.status === 'reading').length;
    const finished = batchDone;
    const publishing = batch.filter((b) => b.status === 'publishing').length;
    const done = batch.filter((b) => b.status === 'done').length;
    const failed = batch.filter((b) => b.status === 'failed').length;
    const publishableTotal = ready + publishing + done + failed;
    const completedCount = done + failed;
    const startOver = () => {
      // While bundles are going up this stops the batch rather than clearing
      // it: the rows stay, to say which went live and to show their keys.
      if (busy) {
        if (batchRun.current) batchRun.current.stopped = true;
        setStopping(true);
        return;
      }
      selector.clear();
      setBatch(null);
      setError(null);
      setFileError(null);
    };
    const needed = ready === 0 ? (reading > 0 ? 'Reading the file…' : 'None of these files can be published.') : !category ? 'Choose a category to publish.' : null;
    return (
      <main id="main" className="publish">
        <div className="wrap wrap-narrow">
          <h1 className="page-title" ref={headingRef} tabIndex={-1}>
            {!finished
              ? `Publish ${batch.length} ${batch.length === 1 ? 'app' : 'apps'}`
              : done === 0
                ? 'Nothing was published.'
                : `${done} ${done === 1 ? 'app is' : 'apps are'} published.`}
          </h1>
          <p className="band-sub">
            {finished
              ? done === 0
                ? 'Each row says why.'
                : failed > 0
                  ? `${failed} ${failed === 1 ? 'was' : 'were'} not published; each row says why.`
                  : batch.some((b) => b.kept && b.kept !== 'stored')
                    ? 'Each one has its own page and its own edit key. This browser would not keep the keys: copy them from the rows, or download the backup, before leaving.'
                    : 'Each one has its own page and its own edit key, kept in this browser.'
              : 'Each is named and described by its own file. You can change any of them afterwards with its edit key.'}
          </p>
          {fileError && (
            <p className="form-error" role="alert">
              {fileError}
            </p>
          )}
          {busy && publishableTotal > 0 && (
            <div className="batch-progress" role="status" aria-live="polite">
              <div className="batch-progress-head">
                <span>
                  Publishing {Math.min(completedCount + 1, publishableTotal)} of {publishableTotal}…
                </span>
                <span className="muted">
                  {done} published{failed > 0 ? ` · ${failed} failed` : ''}
                </span>
              </div>
              <div className="batch-progress-track">
                <div
                  className="batch-progress-fill"
                  style={{ width: `${Math.round(((completedCount + (publishing > 0 ? 0.4 : 0)) / publishableTotal) * 100)}%` }}
                />
              </div>
            </div>
          )}
          <ul className="batch-list">
            {batch.map((item) => (
              <li key={item.id} className={`batch-item is-${item.status}`}>
                {item.info?.iconDataUrl ? <img className="dropzone-icon" src={item.info.iconDataUrl} alt="" /> : <span className="dropzone-icon" aria-hidden="true" />}
                <div className="batch-main">
                  <strong>{item.status === 'skipped' || !item.info ? item.file.name : item.info.name}</strong>
                  {item.status !== 'skipped' && item.info && (
                    <span className="muted">
                      {' '}
                      v{item.info.version} · {formatBytes(item.file.size)}
                    </span>
                  )}
                  {item.status === 'skipped' && (
                    <div className="form-error">
                      {item.error}
                      {item.cause === 'read' && (
                        <>
                          {' '}
                          <button type="button" className="link-btn" disabled={busy} onClick={() => void retryRow(item.id)}>
                            Try again
                          </button>
                        </>
                      )}
                    </div>
                  )}
                  {item.status === 'failed' && (
                    <div className="form-error" role="alert">
                      {item.error}
                    </div>
                  )}
                  {item.status === 'done' && item.result && (
                    <div className="muted">
                      <a href={item.result.app.urls.page}>{window.location.origin + item.result.app.urls.page}</a>
                      {item.result.editKey && (
                        <>
                          {' '}
                          · edit key <code className="batch-key">{item.result.editKey}</code>
                          {item.kept && item.kept !== 'stored' && <strong className="form-error"> — not kept in this browser; copy it now</strong>}
                        </>
                      )}
                    </div>
                  )}
                </div>
                <span className="batch-status">
                  {item.status === 'pending' && 'ready'}
                  {item.status === 'reading' && 'reading…'}
                  {item.status === 'publishing' && 'publishing…'}
                  {item.status === 'done' && 'published'}
                  {item.status === 'failed' && 'not published'}
                  {item.status === 'skipped' && 'skipped'}
                </span>
                {!busy && !finished && reading === 0 && (item.status === 'pending' || item.status === 'skipped') && (
                  <button
                    type="button"
                    className="batch-remove"
                    aria-label={`Remove ${item.info?.name || item.file.name}`}
                    title="Remove from batch"
                    onClick={() => removeBatchRow(item.id)}
                  >
                    ×
                  </button>
                )}
              </li>
            ))}
          </ul>
          {!finished && (
            <form
              className="publish-form"
              onSubmit={(e) => {
                e.preventDefault();
                void publishBatch();
              }}
            >
              <CategoryPicker
                label="Category for all of them"
                categories={categories}
                category={category}
                subcategory={subcategory}
                onChange={fileUnder}
                categoriesError={categoriesError}
                onRetryCategories={onRetryCategories}
              />
              <label className="field">
                <span className="field-label">Your name</span>
                <input type="text" value={author} onChange={(e) => setAuthor(e.target.value)} maxLength={40} placeholder="Shown as the author of each" />
              </label>
              <label className="field">
                <span className="field-label">Tags for all of them (optional)</span>
                <input type="text" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="Up to eight, with commas between them" />
              </label>
              <label className="field">
                <span className="field-label">Site owner? Your admin key (optional)</span>
                <input type="password" value={adminKey} onChange={(e) => setAdminKey(e.target.value)} autoComplete="off" placeholder="From data/config.json on the server" aria-describedby="admin-key-hint" />
                <span className="muted" id="admin-key-hint">
                  Visitors may publish ten apps an hour. The admin key is not held to that, so a whole folder goes in at once.
                </span>
              </label>
              <input type="text" name="website" value={website} onChange={(e) => setWebsite(e.target.value)} className="comment-hp" tabIndex={-1} autoComplete="off" aria-hidden="true" />
              {error && (
                <p className="form-error" role="alert">
                  {error}
                </p>
              )}
              <p className="muted">Published apps are public: anyone can play them, read their source and remix them.</p>
              <div className="publish-foot">
                <button type="submit" className="cta cta-primary" disabled={needed !== null || busy}>
                  {busy ? 'Publishing…' : `Publish ${ready} ${ready === 1 ? 'app' : 'apps'}`}
                </button>
                <button type="button" className="cta" onClick={startOver} disabled={stopping}>
                  {stopping ? 'Stopping after this upload…' : busy ? 'Stop after this upload' : 'Start over'}
                </button>
                <span className="publish-missing" role="status">
                  {busy ? '' : needed}
                </span>
              </div>
            </form>
          )}
          {finished && (
            <div className="app-actions">
              <a className="cta cta-primary" href="/apps">
                See all apps
              </a>
              <button type="button" className="cta" onClick={startOver}>
                Publish more
              </button>
            </div>
          )}
          {finished && done > 0 && <KeyBackupDownload label="Download key backup" />}
        </div>
      </main>
    );
  }

  if (result) {
    const app = result.app;
    const filedUnder = categories.find((c) => c.id === app.category);
    const filedSub = filedUnder?.subcategories?.find((s) => s.slug === app.subcategory);
    return (
      <main id="main" className="publish">
        <div className="wrap wrap-narrow">
          <h1 className="page-title" ref={headingRef} tabIndex={-1}>{app.name} is published.</h1>
          <p className="band-sub">
            It is in the directory under {filedUnder ? filedUnder.name : app.category}
            {filedSub ? ` / ${filedSub.name}` : ''}, at <a href={app.urls.page}>{window.location.origin + app.urls.page}</a>.
          </p>
          {result.warning && <p className="form-error">{result.warning}</p>}
          <div className="app-actions">
            <a className="cta cta-primary" href={app.urls.page}>
              Open its page
            </a>
            <a className="cta" href={app.urls.run}>
              Play it
            </a>
            {/* A fresh form: the last one's file, fields and remix were still
                in it, and one more press published the same bundle again. */}
            <a
              className="cta"
              href="/publish"
              onClick={(e) => {
                if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
                e.preventDefault();
                navigate('/publish');
                onPublishAnother();
              }}
            >
              Publish another
            </a>
          </div>
          {result.editKey && (
            <section className="keybox">
              <h2 className="side-title">Your edit key</h2>
              <p>
                There are no accounts, so this key is what proves the app is yours. You need it to change the listing or publish a new version.{' '}
                {keyKept === 'stored'
                  ? 'It is kept in this browser. Copy it somewhere safe too: it is not shown again after this page.'
                  : 'It is not shown again after this page.'}
              </p>
              <KeyKeptNotice kept={keyKept} />
              <div className="keybox-row">
                <code className="keybox-key">{result.editKey}</code>
                <button
                  type="button"
                  className="cta"
                  onClick={async () => {
                    setCopied(await copyText(result.editKey ?? ''));
                    setTimeout(() => setCopied(false), 1200);
                  }}
                >
                  {copied ? 'Copied' : 'Copy'}
                </button>
              </div>
              <KeyBackupDownload />
              <p>
                Change the app on <a href={`/publish?update=${app.slug}`}>its update page</a>.
              </p>
            </section>
          )}
          {result.editKey && (
            <details className="publish-more publish-ways">
              <summary className="publish-more-summary">
                <span className="publish-more-title">New versions from a script or with git</span>
              </summary>
              <div className="publish-more-body">
                <section>
                  <h2 className="side-title">From a script</h2>
                  <pre className="source-code source-plain" tabIndex={0} role="region" aria-label="Publishing a new version with curl">
                    <code>{`curl -F bundle=@app.softn -H "X-Edit-Key: …" ${window.location.origin}/api/apps/${app.slug}/versions`}</code>
                  </pre>
                </section>
                <PushWithGit slug={app.slug} />
              </div>
            </details>
          )}
        </div>
      </main>
    );
  }

  // This browser may hold the key of an app by this name: a second listing is
  // rarely what its owner wants.
  const typedSlug = slugifyName(name || info?.name || '');
  const ownedSlug = !parentSlug && typedSlug && savedKeys()[typedSlug] ? typedSlug : null;
  const canHost = isPublicServerHostingAllowed();
  const backend = info?.backendRuntime ?? null;
  const copyOf = parentSlug ? (parent?.name ?? parentSlug) : null;
  const canAgent = !parentSlug && !remixOf && window.top === window && import.meta.env.VITE_SOFTN_AGENT !== '0';
  const hostingFields = canHost && (
    <HostingFields
      hosting={hosting}
      onHosting={(mode) => {
        hostingTouchedRef.current = true;
        setHosting(mode);
      }}
      backendUrl={backendUrl}
      onBackendUrl={setBackendUrl}
      withholdBackend={withholdBackend}
      onWithholdBackend={setWithholdBackend}
    />
  );

  return (
    <main id="main" className="publish">
      <div className={`wrap publish-layout${opened ? ' is-listing' : ''}`}>
        <div className="publish-top">
          <h1 className="page-title" ref={headingRef} tabIndex={-1}>{copyOf ? `Publish a remix of ${copyOf}` : 'Publish an app'}</h1>
          <p className="band-sub">No account needed. You get an edit key with it, for changing the app later.</p>
          <BundleDrop many item={single} onFiles={(files) => void takeFiles(files)} />
          {arriving && (
            <p className="muted" role="status">
              Getting your app…
            </p>
          )}
          {selection.mode === 'batch' && !isSettled(selection) && (
            <p className="muted" role="status">
              Reading {selection.items.length} files… {selection.items.length - pendingCount(selection)} of {selection.items.length} read.
            </p>
          )}
          {fileError && (
            <p className="form-error" role="alert">
              {fileError}
            </p>
          )}
          <PrepublishReport info={info} said={single?.error} />
          {!single && selection.mode !== 'batch' && !arriving && (
            <p className="publish-nofile">
              {parent?.urls.studio && parent.urls.builder ? (
                <span>
                  No version of your own yet? Open a copy in <a href={withRemix(parent.urls.studio, parent.slug)}>Agent</a> or{' '}
                  <a href={withRemix(parent.urls.builder, parent.slug)}>Builder</a>.
                </span>
              ) : (
                <span>
                  No file yet? Make one in <a href={STUDIO_HREF}>Agent</a>, <a href={BUILDER_HREF}>Builder</a> or <a href={GAME_HREF}>Game Studio</a>.
                </span>
              )}
              {!opened && (
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => {
                    byHand.current = true;
                    setOpened(true);
                  }}
                >
                  Fill in by hand
                </button>
              )}
            </p>
          )}
          {!listed && <ChangeWithKey onRestored={() => {
            // The line gives way to the list, and takes the focus with it.
            flushSync(() => setListed(true));
            yours.current?.focus();
          }} />}
        </div>

        {opened && (
          <ListingPreview
            info={info}
            name={name}
            description={description}
            author={author}
            category={category}
            subcategory={subcategory}
            categories={categories}
            remixOf={copyOf}
            hosting={canHost ? hosting : 'browser'}
            backendUrl={canHost ? backendUrl.trim() || null : null}
            thumb={thumb}
            preparing={preparing}
            pictureFrom={pictureFrom}
            pictureError={pictureError}
            onPicture={(file) => {
              ownPicture();
              void takeThumb(file);
            }}
            onRemovePicture={() => {
              ownPicture();
              clearThumb();
            }}
          />
        )}

        {opened && (
          <form className="publish-form" onSubmit={submit}>
            <h2 className="section-title">The listing</h2>
            {ownedSlug && (
              <p className="publish-owned-notice" role="status">
                You have the edit key for <strong>{ownedSlug}</strong> here. <a href={`/publish?update=${encodeURIComponent(ownedSlug)}`}>Update it instead</a>
              </p>
            )}
            {copyOf && (
              <p className="publish-credit">
                <span>Remix of {parent ? <a href={parent.urls.page}>{parent.name}</a> : <strong>{copyOf}</strong>}</span>
                <button
                  type="button"
                  className="link-btn"
                  onClick={() => {
                    setParentSlug('');
                    nameRef.current?.focus();
                  }}
                >
                  Remove credit
                </button>
              </p>
            )}
            {parentGone && <p className="muted">The app this is a copy of is not in the directory any more, so it cannot be credited.</p>}

            <label className="field">
              <span className="field-label">Name</span>
              <input ref={nameRef} type="text" value={name} onChange={(e) => setName(e.target.value)} maxLength={64} placeholder="What it is called" />
            </label>
            <label className="field">
              <span className="field-label">Description</span>
              <textarea value={description} onChange={(e) => setDescription(e.target.value)} maxLength={600} rows={3} placeholder="One or two sentences. What does it do, who is it for?" />
            </label>
            <label className="field">
              <span className="field-label">Your name</span>
              <input type="text" value={author} onChange={(e) => setAuthor(e.target.value)} maxLength={40} placeholder="Shown as the author" />
            </label>
            <CategoryPicker
              categories={categories}
              onCategories={onCategories}
              category={category}
              subcategory={subcategory}
              onChange={fileUnder}
              categoriesError={categoriesError}
              onRetryCategories={onRetryCategories}
            />

            {backend && canHost && (
              <>
                <p className="muted">This app has a {backendName(backend)} backend.</p>
                {hostingFields}
              </>
            )}

            <details className="publish-more" open={showMore} onToggle={(e) => setShowMore(e.currentTarget.open)}>
              <summary className="publish-more-summary">
                <span className="publish-more-title">More details</span>
                <span className="muted publish-more-hint">Tags, notes{canHost && !backend ? ', where it runs' : ''}</span>
              </summary>
              <div className="publish-more-body">
                <label className="field">
                  <span className="field-label">Tags</span>
                  <input type="text" value={tags} onChange={(e) => setTags(e.target.value)} placeholder="arcade, two-player, retro" aria-describedby="tags-hint" />
                  <span className="muted" id="tags-hint">
                    Up to eight, with commas between them.
                  </span>
                </label>
                {!backend && hostingFields}
                <label className="field">
                  <span className="field-label">Notes for this version</span>
                  <input type="text" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={400} placeholder="What changed, what to try first" />
                </label>
              </div>
            </details>

            <input type="text" name="website" value={website} onChange={(e) => setWebsite(e.target.value)} className="comment-hp" tabIndex={-1} autoComplete="off" aria-hidden="true" />

            <p className="muted">Published apps are public: anyone can play them, read their source and remix them.</p>
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
            <div className="publish-foot">
              <button type="submit" className="cta cta-primary" disabled={missing !== null || busy}>
                {busy ? 'Publishing…' : copyOf ? 'Publish remix' : 'Publish'}
              </button>
              <span className="publish-missing" role="status">
                {busy ? '' : missing}
              </span>
            </div>
          </form>
        )}

        <OtherWays
          open={route.query.get('agent') === '1'}
          agent={
            canAgent && (
              <section>
                <h2 className="side-title">With a browser agent</h2>
                <p>Let an agent that speaks WebMCP propose one new listing. You look at the files and approve the upload. It cannot change your other apps or see your edit key.</p>
                <p className="muted">
                  {single ? 'It gets the file chosen above.' : 'It can bring the file, or you can choose one above first.'}
                  {thumb ? ' Your picture goes with it.' : ' It can add a picture.'}
                </p>
                <button
                  type="button"
                  className="cta"
                  disabled={busy || preparing || !categories.length || selection.mode === 'batch' || (!!single && single.status !== 'ready')}
                  onClick={(event) => {
                    if (event.isTrusted && !document.hidden) setAgentRoute(route);
                  }}
                >
                  Enable agent submission
                </button>
              </section>
            )
          }
        />

        {listed && (
          <aside className="publish-yours" aria-label="Your apps" ref={yours} tabIndex={-1}>
            <YourApps />
          </aside>
        )}
      </div>
    </main>
  );
}
