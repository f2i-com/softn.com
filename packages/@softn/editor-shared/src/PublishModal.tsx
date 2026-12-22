import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { inspectBundle, type BundleInspection } from '@softn/bundle-format/inspect';
import { describeCapability } from '@softn/bundle-format/capabilities';
import { fitImage, gitCommands, LISTING_FORM } from '@softn/bundle-format/publish';
import { MAX_THUMBNAIL_BYTES } from '@softn/bundle-format/thumbnail';
import { useModalFocus } from './useModalFocus';
import './publishModal.css';
import {
  DirectPublishError,
  fetchDirectoryCategories,
  fetchDirectoryCategoriesInfo,
  fetchRemixParent,
  inferCategorySuggestion,
  publishBundleDirect,
  publishVersionDirect,
  savedAuthorName,
  savedEditorEditKeys,
  savedProjectPublishedSlug,
  suggestDirectoryCategory,
  updateThumbnailDirect,
  type DirectoryCategory,
  type DirectPublishResult,
  type HostingMode,
  type PublishedAppSummary,
} from './directPublish';

export interface EditorBundleBuild {
  bytes: Uint8Array;
  fileName: string;
}

export interface PublishModalProps {
  isOpen: boolean;
  onClose: () => void;
  /**
   * What the listing this project was published to is remembered under, to offer it for the next version. An id no
   * other project has: with the project's name, one project was offered the listing of another that shared it.
   */
  projectKey?: string;
  /** Initial app name from the editor. */
  projectName: string;
  /** Initial description from the editor (if available). */
  projectDescription?: string;
  /** Build the current project into a `.softn` archive in memory. */
  buildBundle: () => Promise<EditorBundleBuild> | EditorBundleBuild;
  /** The listed app this project was made from, by its name in an address. The new listing credits it. */
  remixOf?: string | null;
  /** Take that credit off the project. */
  onRemoveRemix?: () => void;
  /** Something about what is going up that the person may not know: a file they have typed in and not saved. */
  notice?: string;
  /** Optional callback invoked after a successful publish/version push. */
  onPublished?: (app: PublishedAppSummary, isNewVersion: boolean) => void;
}

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

function GitInstructions({ slug }: { slug: string }): React.ReactElement | null {
  const [copied, setCopied] = useState(false);
  const commands = gitCommands(slug, window.location.origin);
  if (!commands) return null;
  const setup = commands.slice(0, commands.lastIndexOf('\n'));
  return (
    <details className="softn-pub-details">
      <summary className="softn-pub-summary">Publish future versions with Git</summary>
      <p className="softn-pub-small">
        In a repository with manifest.json at the root, run these setup commands once.
        If a remote named softn already exists, check its address before pushing.
      </p>
      <pre className="softn-pub-code"><code>{setup}</code></pre>
      <button type="button" className="softn-pub-btn" onClick={async () => setCopied(await copyToClipboard(setup))}>
        {copied ? 'Setup copied' : 'Copy Git setup'}
      </button>
      <p className="softn-pub-small">
        <code>git push softn</code> publishes the current commit. All its files become public.
        Keep secrets and key backups outside the repository. Use the edit key only at Git’s password prompt.
        Set <code>thumbnail</code> in manifest.json to an image path in the repository to update the listing image on push.
      </p>
    </details>
  );
}

/**
 * One choice of several: words to press where there is room to see them all, and the browser's own list on a
 * phone. publishModal.css shows one of the two, as the publish page does.
 */
function Choices({ label, choices, value, onChoose, placeholder }: {
  label: string;
  choices: { value: string; label: string }[];
  value: string;
  onChoose: (value: string) => void;
  placeholder?: string;
}): React.ReactElement {
  const group = useId();
  return (
    <>
      <label className="softn-pub-field softn-pub-list">
        <span className="softn-pub-label">{label}</span>
        <select value={value} onChange={(e) => onChoose(e.target.value)} className="softn-pub-input">
          {placeholder && <option value="" disabled>{placeholder}</option>}
          {choices.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
        </select>
      </label>
      <fieldset className="softn-pub-chips">
        <legend className="softn-pub-label">{label}</legend>
        {choices.length === 0 && <span className="softn-pub-small">{placeholder}</span>}
        {choices.map((c) => (
          <label key={c.value} className="softn-pub-chip">
            <input type="radio" name={group} value={c.value} checked={value === c.value} onChange={() => onChoose(c.value)} />
            {c.label}
          </label>
        ))}
      </fieldset>
    </>
  );
}

const named = (c: { name: string; suggested?: boolean }): string => `${c.name}${c.suggested ? ' (suggested)' : ''}`;

/** What the app will ask for, as a sentence: "Asks for: camera, QR codes." */
function asksFor(capabilities: string[]): string {
  if (capabilities.length === 0) return 'Asks for no permissions.';
  const labels = capabilities.map((c) => describeCapability(c).label);
  return `Asks for: ${labels.map((l) => (/^[A-Z][a-z]/.test(l) ? l.charAt(0).toLowerCase() + l.slice(1) : l)).join(', ')}.`;
}

/** Only an inspector-validated, embedded image is used for a thumbnail-only retry. */
function embeddedThumbnail(url: string): Blob {
  const [header, encoded] = url.split(',', 2);
  return new Blob([Uint8Array.from(atob(encoded), c => c.charCodeAt(0))], { type: header.slice(5, -7) });
}

export function PublishModal({
  isOpen,
  onClose,
  projectKey,
  projectName,
  projectDescription = '',
  buildBundle,
  remixOf,
  onRemoveRemix,
  notice,
  onPublished,
}: PublishModalProps): React.ReactElement | null {
  const titleId = useId();
  // Escape is held while publishing, as Close and the backdrop are: closed
  // then, the dialog showed the result — the edit key — to nobody, and
  // opening it again cleared it.
  const dialogRef = useModalFocus(isOpen, () => {
    if (!submitting) onClose();
  });

  const [bundle, setBundle] = useState<EditorBundleBuild | null>(null);
  const [inspection, setInspection] = useState<BundleInspection | null>(null);
  const [buildError, setBuildError] = useState<string | null>(null);
  const [building, setBuilding] = useState(false);

  const [categories, setCategories] = useState<DirectoryCategory[]>([]);
  const [allowPublicServerHosting, setAllowPublicServerHosting] = useState(false);
  const [categoriesError, setCategoriesError] = useState<string | null>(null);
  const [loadingCats, setLoadingCats] = useState(false);
  const [categoriesAsked, setCategoriesAsked] = useState(0);

  const [mode, setMode] = useState<'new' | 'update'>('new');
  const [ownedKeys, setOwnedKeys] = useState<Record<string, string>>({});
  const [targetSlug, setTargetSlug] = useState('');

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [author, setAuthor] = useState('');
  const [category, setCategory] = useState('');
  const [subcategory, setSubcategory] = useState('');
  const [tags, setTags] = useState('');
  const [notes, setNotes] = useState('');
  const [hosting, setHosting] = useState<HostingMode>('browser');
  const [backendUrl, setBackendUrl] = useState('');
  const [withholdBackend, setWithholdBackend] = useState(false);
  const [thumbFile, setThumbFile] = useState<File | null>(null);
  const [thumb, setThumb] = useState<{ file: File; blob: Blob; url: string } | null>(null);
  const [thumbError, setThumbError] = useState('');
  const [thumbSaved, setThumbSaved] = useState(false);
  const thumbInput = useRef<HTMLInputElement>(null);
  const thumbButton = useRef<HTMLButtonElement>(null);
  const liveHeading = useRef<HTMLHeadingElement>(null);
  const nameInput = useRef<HTMLInputElement>(null);

  const [suggesting, setSuggesting] = useState(false);
  const [suggestName, setSuggestName] = useState('');
  const [suggestDesc, setSuggestDesc] = useState('');
  const [suggestAsSub, setSuggestAsSub] = useState(false);
  const [suggestError, setSuggestError] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [published, setPublished] = useState<{
    result: DirectPublishResult | { app: PublishedAppSummary; editKey: null; page: string; keyKept: 'stored' };
    isUpdate: boolean;
  } | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedKey, setCopiedKey] = useState(false);
  const [showKey, setShowKey] = useState(false);

  const buildRef = useRef(buildBundle);
  buildRef.current = buildBundle;

  // Keep a slow decode from replacing the user's next choice. The image and
  // its object URL belong to one open dialog and one selected file.
  useEffect(() => {
    setThumb(null);
    setThumbError('');
    setThumbSaved(false);
    if (!isOpen || !thumbFile) return;
    if (!/^image\/(png|jpeg|webp|gif)$/.test(thumbFile.type) || !thumbFile.size) {
      setThumbError('Choose a PNG, JPEG, WebP or GIF image.');
      return;
    }
    let disposed = false;
    let url = '';
    void fitImage(thumbFile).then(blob => {
      if (disposed) return;
      if (blob.size > MAX_THUMBNAIL_BYTES) {
        setThumbError('This picture is over 2 MB, also when it is made smaller. Choose another, or save it as a JPEG.');
        return;
      }
      url = URL.createObjectURL(blob);
      setThumb({ file: thumbFile, blob, url });
    }).catch(() => {
      if (!disposed) setThumbError('This picture could not be read. Choose another.');
    });
    return () => {
      disposed = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, [thumbFile, isOpen]);

  // The app this is a copy of, by its own name. Null when it is no longer listed: then it cannot be credited, and is not sent.
  const [parent, setParent] = useState<{ slug: string; name: string } | null | undefined>(undefined);
  useEffect(() => {
    setParent(undefined);
    if (!isOpen || !remixOf) return;
    const ac = new AbortController();
    void fetchRemixParent(remixOf, ac.signal).then((found) => {
      if (!ac.signal.aborted) setParent(found);
    });
    return () => ac.abort();
  }, [isOpen, remixOf]);

  function clearThumbnail() {
    setThumbFile(null);
    setThumbSaved(false);
    if (thumbInput.current) thumbInput.current.value = '';
  }

  // Reset & prepare bundle + fetch categories whenever the modal opens
  useEffect(() => {
    if (!isOpen) {
      setShowKey(false);
      setPublished(null);
      setThumbFile(null);
      return;
    }
    const ac = new AbortController();
    setPublished(null);
    setSubmitError(null);
    setBuildError(null);
    setSuggestError(null);
    setSuggesting(false);
    setThumbFile(null);
    setNotes('');
    setTags('');
    setCategory('');
    setSubcategory('');
    setAuthor(savedAuthorName());
    setCopiedLink(false);
    setCopiedKey(false);
    setShowKey(false);

    const keys = savedEditorEditKeys();
    setOwnedKeys(keys);
    const prevSlug = savedProjectPublishedSlug(projectKey);
    if (prevSlug && keys[prevSlug]) {
      setMode('update');
      setTargetSlug(prevSlug);
    } else {
      // None is chosen: whichever was, a version meant for another app would go over it.
      setMode('new');
      setTargetSlug('');
    }

    setBuilding(true);
    setBundle(null);
    setInspection(null);

    Promise.resolve()
      .then(() => buildRef.current())
      .then((b) => {
        if (ac.signal.aborted) return;
        setBundle(b);
        const info = inspectBundle(b.bytes);
        setInspection(info);
        setName(projectName.trim() || info.name || 'My App');
        setDescription(projectDescription.trim() || info.description || '');
        if (info.manifestAuthor && !savedAuthorName()) setAuthor(info.manifestAuthor);
        if (info.manifestTags && info.manifestTags.length > 0) setTags(info.manifestTags.join(', '));
        setHosting('browser');
        setBackendUrl('');
        setWithholdBackend(false);
        setBuilding(false);
      })
      .catch((err: unknown) => {
        if (ac.signal.aborted) return;
        setBuildError(err instanceof Error ? err.message : String(err));
        setBuilding(false);
      });

    return () => ac.abort();
  }, [isOpen, projectKey, projectName, projectDescription]);

  useEffect(() => {
    if (!isOpen) return;
    const ac = new AbortController();
    setLoadingCats(true);
    setCategoriesError(null);
    fetchDirectoryCategoriesInfo(ac.signal)
      .then((info) => {
        if (ac.signal.aborted) return;
        setCategories(info.categories);
        setAllowPublicServerHosting(info.allowPublicServerHosting);
        setLoadingCats(false);
      })
      .catch((err: unknown) => {
        if (ac.signal.aborted) return;
        setCategoriesError(err instanceof Error ? err.message : String(err));
        setLoadingCats(false);
      });
    return () => ac.abort();
  }, [isOpen, categoriesAsked]);

  // The app's own category, or the one its words point to, once both the app and the list are here. None is
  // chosen when nothing points to one, and never over a choice already made.
  useEffect(() => {
    if (!isOpen || !inspection || categories.length === 0 || category) return;
    const inferred = inferCategorySuggestion(categories, {
      name: name || inspection.name,
      description: description || inspection.description,
      backendRuntime: inspection.backendRuntime,
      manifestCategory: inspection.manifestCategory,
      manifestSubcategory: inspection.manifestSubcategory,
    });
    setCategory(inferred.category);
    setSubcategory(inferred.subcategory);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [inspection, categories]);

  // The button that was pressed is gone with the form: the news takes its place.
  useEffect(() => {
    if (published) liveHeading.current?.focus();
  }, [published]);

  const selectedCat = useMemo(() => categories.find((c) => c.id === category), [categories, category]);
  const subcategories = selectedCat?.subcategories ?? [];
  const ownedSlugs = useMemo(() => Object.keys(ownedKeys), [ownedKeys]);
  const hasBackend = Boolean(inspection?.backendRuntime);
  const setsHosting = hasBackend && allowPublicServerHosting;
  const bundleBlocked = Boolean(buildError || inspection?.problem);
  const selectedThumb = thumb?.file === thumbFile ? thumb : null;
  const thumbBlocked = !!thumbFile && !selectedThumb;
  const thumbPreview = thumbFile ? selectedThumb?.url : inspection?.thumbnailDataUrl;

  async function saveThumbnailOnly() {
    const slug = published?.result.app.slug ?? targetSlug;
    const key = published ? published.result.editKey : ownedKeys[slug];
    if (submitting || thumbBlocked || !key || !slug || !thumbPreview) return;
    setSubmitting(true);
    setSubmitError(null);
    try {
      await updateThumbnailDirect(slug, key, selectedThumb?.blob ?? embeddedThumbnail(thumbPreview));
      setThumbSaved(true);
    } catch (error) {
      setSubmitError(error instanceof DirectPublishError ? error.message : 'The picture could not be saved. Try again.');
    } finally {
      setSubmitting(false);
    }
  }

  const handleSuggest = useCallback(async () => {
    setSuggestError(null);
    try {
      const created = await suggestDirectoryCategory({
        name: suggestName,
        description: suggestDesc,
        parent: suggestAsSub && category ? category : undefined,
      });
      const fresh = await fetchDirectoryCategories();
      setCategories(fresh);
      if (created.parent) {
        setCategory(created.parent);
        setSubcategory(created.slug ?? created.id.split('/')[1] ?? '');
      } else {
        setCategory(created.id);
        setSubcategory('');
      }
      setSuggesting(false);
      setSuggestAsSub(false);
      setSuggestName('');
      setSuggestDesc('');
    } catch (err: unknown) {
      setSuggestError(err instanceof Error ? err.message : String(err));
    }
  }, [suggestName, suggestDesc, suggestAsSub, category]);

  const handleSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (!bundle || bundleBlocked || thumbBlocked || submitting) return;
      setSubmitting(true);
      setSubmitError(null);
      try {
        if (mode === 'update') {
          if (!targetSlug || !ownedKeys[targetSlug]) return;
          const res = await publishVersionDirect({
            slug: targetSlug,
            editKey: ownedKeys[targetSlug],
            bytes: bundle.bytes,
            fileName: bundle.fileName,
            notes,
            thumbnail: selectedThumb?.blob,
            projectKey,
          });
          setPublished({
            result: { app: res.app, editKey: null, page: res.app.urls.page, keyKept: 'stored' },
            isUpdate: true,
          });
          onPublished?.(res.app, true);
        } else {
          const res = await publishBundleDirect({
            bytes: bundle.bytes,
            fileName: bundle.fileName,
            name: name.trim() || inspection?.name || 'My App',
            description: description.trim(),
            author: author.trim(),
            category,
            subcategory: subcategory || undefined,
            tags,
            notes,
            hosting: allowPublicServerHosting && hasBackend ? hosting : 'browser',
            backendUrl: allowPublicServerHosting && hasBackend && hosting !== 'browser' ? backendUrl : undefined,
            withholdBackend: allowPublicServerHosting && hasBackend && hosting === 'server' && withholdBackend,
            thumbnail: selectedThumb?.blob,
            projectKey,
            parent: parent === null ? null : remixOf,
          });
          setPublished({ result: res, isUpdate: false });
          onPublished?.(res.app, false);
        }
      } catch (err: unknown) {
        if (err instanceof DirectPublishError) {
          setSubmitError(err.message);
        } else {
          setSubmitError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        setSubmitting(false);
      }
    },
    [
      bundle,
      bundleBlocked,
      submitting,
      mode,
      targetSlug,
      ownedKeys,
      notes,
      projectKey,
      onPublished,
      name,
      inspection?.name,
      description,
      author,
      category,
      subcategory,
      tags,
      hasBackend,
      allowPublicServerHosting,
      hosting,
      backendUrl,
      withholdBackend,
      selectedThumb,
      thumbBlocked,
      parent,
      remixOf,
    ],
  );

  // What is still needed before it can go up, in the words beside the button.
  const missing = buildError || inspection?.problem ? null
    : building ? 'Making the .softn file…'
    : thumbBlocked ? (thumbError ? 'Choose another picture, or remove this one.' : 'Preparing the picture…')
    : mode === 'update' ? (targetSlug ? null : 'Choose which app it is.')
    : !name.trim() ? LISTING_FORM.name.missing
    // The notice in the category's place says why there is none to choose.
    : !category ? (categoriesError ? '' : LISTING_FORM.category.missing)
    : null;

  if (!isOpen) return null;

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const part = selectedCat?.subcategories?.find((sub) => sub.slug === subcategory);
  // The app's own first; the ones visitors suggested after them.
  const ordered = [...categories.filter((c) => !c.suggested), ...categories.filter((c) => c.suggested)];
  const crediting = remixOf && parent !== null ? parent?.name ?? remixOf : null;

  const picture = (
    <div className="softn-pub-picture">
      <input
        type="file"
        ref={thumbInput}
        hidden
        aria-label="Picture file"
        accept="image/png,image/jpeg,image/webp,image/gif"
        onChange={(e) => { setThumbFile(e.target.files?.[0] ?? null); e.target.value = ''; }}
      />
      <div className="softn-pub-buttons">
        <button ref={thumbButton} type="button" className="softn-pub-btn" aria-describedby={`${titleId}-picture`} disabled={submitting} onClick={() => thumbInput.current?.click()}>
          {thumbBlocked && !thumbError ? LISTING_FORM.picture.preparing : thumbPreview ? LISTING_FORM.picture.change : LISTING_FORM.picture.choose}
        </button>
        {mode === 'update' && thumbPreview && (
          <button type="button" className="softn-pub-btn" disabled={submitting || thumbSaved || !targetSlug} onClick={() => void saveThumbnailOnly()}>
            Change only the picture
          </button>
        )}
        {thumbFile && (
          <button type="button" className="softn-pub-link" disabled={submitting} onClick={() => { clearThumbnail(); thumbButton.current?.focus(); }}>
            {LISTING_FORM.picture.remove}
          </button>
        )}
      </div>
      <p className="softn-pub-small" id={`${titleId}-picture`}>
        {thumbSaved ? 'The picture is replaced. The app is the version it was.'
          : thumbPreview ? LISTING_FORM.picture.chosen
          : mode === 'update' ? 'Without one, it keeps the picture it has.' : LISTING_FORM.picture.none}
      </p>
      {thumbError && <p className="softn-pub-error" role="alert">{thumbError}</p>}
    </div>
  );

  return (
    <div
      className="softn-pub-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget && !submitting) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="softn-pub-dialog"
        data-wide={(!published && mode === 'new') || undefined}
      >
        <div className="softn-pub-header">
          <div>
            <h2 id={titleId} className="softn-pub-title">{published ? 'Published' : 'Publish an app'}</h2>
            {!published && (
              <p className="softn-pub-small">{mode === 'update' ? 'Anyone opening the app gets the new version.' : LISTING_FORM.noAccount}</p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={submitting}
            aria-label="Close"
            className="softn-pub-close"
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true"><path d="m4 4 8 8M12 4l-8 8" /></svg>
          </button>
        </div>

        <div className="softn-pub-body">
          {published ? (
            <div className="softn-pub-done">
              <h3 ref={liveHeading} tabIndex={-1} className="softn-pub-live">
                {published.result.app.name} {published.isUpdate ? `v${published.result.app.version} is live` : 'is live'}
              </h3>
              <p className="softn-pub-small">
                Live at{' '}
                <a href={published.result.app.urls.page} target="_blank" rel="noopener noreferrer" className="softn-pub-link">
                  {origin + published.result.app.urls.page}
                </a>
              </p>
              {'warning' in published.result && published.result.warning && (
                <div className="softn-pub-warn" role="status">
                  {thumbSaved ? 'The picture is saved.' : published.result.warning}
                  {!thumbSaved && thumbPreview && published.result.editKey && (
                    <button type="button" className="softn-pub-btn" disabled={submitting} onClick={() => void saveThumbnailOnly()}>
                      Send the picture again
                    </button>
                  )}
                  {submitError && <div role="alert">{submitError}</div>}
                </div>
              )}

              <div className="softn-pub-actions">
                <a
                  href={published.result.app.urls.page}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="softn-pub-btn softn-pub-primary"
                >
                  Open its page
                </a>
                <a
                  href={published.result.app.urls.run}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="softn-pub-btn"
                >
                  Play
                </a>
                <button
                  type="button"
                  className="softn-pub-btn"
                  onClick={async () => {
                    const ok = await copyToClipboard(origin + published.result.app.urls.page);
                    if (ok) {
                      setCopiedLink(true);
                      setTimeout(() => setCopiedLink(false), 1600);
                    }
                  }}
                >
                  {copiedLink ? 'Link copied' : 'Copy link'}
                </button>
              </div>

              {published.result.editKey && (
                <div className="softn-pub-key">
                  <div className="softn-pub-row">
                    <strong>Your edit key</strong>
                    <span className="softn-pub-small">
                      {published.result.keyKept === 'stored'
                        ? 'Saved on this device. You need it to update this app from another one.'
                        : 'It could not be saved on this device. Copy it now: without it you cannot update this app.'}
                    </span>
                  </div>
                  <div className="softn-pub-row">
                    {showKey && <code className="softn-pub-code">{published.result.editKey}</code>}
                    <button type="button" className="softn-pub-btn" aria-expanded={showKey} onClick={() => setShowKey(!showKey)}>
                      {showKey ? 'Hide key' : 'Show edit key'}
                    </button>
                    <button
                      type="button"
                      className="softn-pub-btn"
                      onClick={async () => {
                        const ok = await copyToClipboard(published.result.editKey ?? '');
                        if (ok) {
                          setCopiedKey(true);
                          setTimeout(() => setCopiedKey(false), 1600);
                        }
                      }}
                    >
                      {copiedKey ? 'Copied' : 'Copy edit key'}
                    </button>
                  </div>
                </div>
              )}
              <GitInstructions slug={published.result.app.slug} />
            </div>
          ) : (
            <form id="softn-direct-publish-form" className="softn-pub-form" onSubmit={(e) => void handleSubmit(e)}>
              <div className="softn-pub-fields">
                {notice && <p className="softn-pub-warn">{notice}</p>}
                {(buildError || inspection?.problem) && (
                  <p className="softn-pub-error" role="alert">{buildError || inspection?.problem}</p>
                )}

                {/* Only where this browser has the key of something already published. */}
                {ownedSlugs.length > 0 && (
                  <div className="wb-tabs softn-pub-modes" role="group" aria-label="What to publish">
                    {([['new', 'A new app'], ['update', 'A new version']] as const).map(([id, label]) => (
                      <button key={id} type="button" aria-pressed={mode === id} disabled={submitting}
                        onClick={() => { if (mode !== id) clearThumbnail(); setMode(id); }}>
                        {label}
                      </button>
                    ))}
                  </div>
                )}

                {mode === 'update' ? (
                  <>
                    <label className="softn-pub-field">
                      <span className="softn-pub-label">Of which app</span>
                      <select
                        value={targetSlug}
                        disabled={submitting}
                        onChange={(e) => { clearThumbnail(); setTargetSlug(e.target.value); }}
                        className="softn-pub-input"
                      >
                        <option value="" disabled>{LISTING_FORM.category.placeholder}</option>
                        {ownedSlugs.map((slug) => <option key={slug} value={slug}>{slug}</option>)}
                      </select>
                    </label>
                    <label className="softn-pub-field">
                      <span className="softn-pub-label">{LISTING_FORM.changed.label}</span>
                      <input type="text" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={400} placeholder={LISTING_FORM.changed.placeholder} className="softn-pub-input" />
                    </label>
                    {thumbPreview && <img src={thumbPreview} alt="The new picture" className="softn-pub-shot" />}
                    {picture}
                    <GitInstructions key={targetSlug} slug={targetSlug} />
                  </>
                ) : (
                  <>
                    {crediting && (
                      <p className="softn-pub-credit">
                        <span>
                          Remix of{' '}
                          <a href={`/app/${remixOf}`} target="_blank" rel="noopener noreferrer" className="softn-pub-link">{crediting}</a>
                        </span>
                        {onRemoveRemix && (
                          <button
                            type="button"
                            className="softn-pub-link"
                            disabled={submitting}
                            onClick={() => {
                              onRemoveRemix();
                              // The button goes with the line it is in.
                              nameInput.current?.focus();
                            }}
                          >
                            {LISTING_FORM.removeCredit}
                          </button>
                        )}
                      </p>
                    )}
                    {remixOf && parent === null && <p className="softn-pub-small softn-pub-credit">{LISTING_FORM.creditGone}</p>}
                    <label className="softn-pub-field">
                      <span className="softn-pub-label">{LISTING_FORM.name.label}</span>
                      <input ref={nameInput} type="text" value={name} onChange={(e) => setName(e.target.value)} maxLength={64} placeholder={LISTING_FORM.name.placeholder} className="softn-pub-input" />
                    </label>
                    <label className="softn-pub-field">
                      <span className="softn-pub-label">{LISTING_FORM.description.label}</span>
                      <textarea value={description} onChange={(e) => setDescription(e.target.value)} maxLength={600} rows={3} placeholder={LISTING_FORM.description.placeholder} className="softn-pub-input" />
                    </label>
                    <label className="softn-pub-field">
                      <span className="softn-pub-label">{LISTING_FORM.author.label}</span>
                      <input type="text" value={author} onChange={(e) => setAuthor(e.target.value)} maxLength={40} placeholder={LISTING_FORM.author.placeholder} className="softn-pub-input" />
                    </label>

                    {categoriesError ? (
                      <div className="softn-pub-warn" role="alert">
                        <strong>The categories could not be loaded, so there is none to choose yet.</strong> {categoriesError}
                        <button type="button" className="softn-pub-btn" onClick={() => setCategoriesAsked((n) => n + 1)}>Try again</button>
                      </div>
                    ) : (
                      <Choices
                        label={LISTING_FORM.category.label}
                        placeholder={loadingCats && categories.length === 0 ? 'Loading…' : LISTING_FORM.category.placeholder}
                        choices={ordered.map((c) => ({ value: c.id, label: named(c) }))}
                        value={category}
                        onChoose={(id) => { setCategory(id); setSubcategory(''); }}
                      />
                    )}
                    {selectedCat && subcategories.length > 0 && (
                      <Choices
                        label={LISTING_FORM.subcategory.label}
                        choices={[{ value: '', label: LISTING_FORM.subcategory.none }, ...subcategories.map((sub) => ({ value: sub.slug, label: named(sub) }))]}
                        value={subcategory}
                        onChoose={setSubcategory}
                      />
                    )}
                    {categories.length > 0 && (
                      <button type="button" className="softn-pub-link softn-pub-under" aria-expanded={suggesting} onClick={() => setSuggesting((s) => !s)}>
                        {suggesting ? LISTING_FORM.suggest.close : LISTING_FORM.suggest.open}
                      </button>
                    )}
                    {suggesting && (
                      <div
                        className="softn-pub-box"
                        onKeyDown={(e) => {
                          // These fields are inside the form, and Enter in one of them would send that.
                          if (e.key !== 'Enter' || !(e.target instanceof HTMLInputElement) || e.target.type !== 'text' || e.nativeEvent.isComposing) return;
                          e.preventDefault();
                          if (suggestName.trim().length >= 2) void handleSuggest();
                        }}
                      >
                        {selectedCat && (
                          <label className="softn-pub-check">
                            <input type="checkbox" checked={suggestAsSub} onChange={(e) => setSuggestAsSub(e.target.checked)} />
                            <span>Make it a subcategory of {selectedCat.name}</span>
                          </label>
                        )}
                        <label className="softn-pub-field">
                          <span className="softn-pub-label">{suggestAsSub && selectedCat ? LISTING_FORM.suggest.subName : LISTING_FORM.suggest.name}</span>
                          <input type="text" value={suggestName} onChange={(e) => setSuggestName(e.target.value)} maxLength={32}
                            placeholder={suggestAsSub ? LISTING_FORM.suggest.subNamePlaceholder : LISTING_FORM.suggest.namePlaceholder} className="softn-pub-input" />
                        </label>
                        <label className="softn-pub-field">
                          <span className="softn-pub-label">{LISTING_FORM.suggest.about}</span>
                          <input type="text" value={suggestDesc} onChange={(e) => setSuggestDesc(e.target.value)} maxLength={120} placeholder={LISTING_FORM.suggest.aboutPlaceholder} className="softn-pub-input" />
                        </label>
                        <p className="softn-pub-small">{LISTING_FORM.suggest.note}</p>
                        {suggestError && <p className="softn-pub-error" role="alert">{suggestError}</p>}
                        <button type="button" className="softn-pub-btn" disabled={suggestName.trim().length < 2} onClick={() => void handleSuggest()}>
                          {LISTING_FORM.suggest.add}
                        </button>
                      </div>
                    )}

                    {setsHosting && (
                      <>
                        <label className="softn-pub-field">
                          <span className="softn-pub-label">{LISTING_FORM.hosting.label}</span>
                          <select value={hosting} onChange={(e) => setHosting(e.target.value as HostingMode)} className="softn-pub-input">
                            {(['browser', 'hybrid', 'server'] as const).map((id) => <option key={id} value={id}>{LISTING_FORM.hosting[id]}</option>)}
                          </select>
                          <span className="softn-pub-small">{LISTING_FORM.hosting.note}</span>
                        </label>
                        {hosting !== 'browser' && (
                          <label className="softn-pub-field">
                            <span className="softn-pub-label">{LISTING_FORM.hosting.address}</span>
                            <input type="text" value={backendUrl} onChange={(e) => setBackendUrl(e.target.value)} maxLength={300} placeholder={LISTING_FORM.hosting.addressPlaceholder} className="softn-pub-input" />
                          </label>
                        )}
                        {hosting === 'server' && (
                          <label className="softn-pub-check">
                            <input type="checkbox" checked={withholdBackend} onChange={(e) => setWithholdBackend(e.target.checked)} />
                            <span>{LISTING_FORM.hosting.withhold}</span>
                          </label>
                        )}
                      </>
                    )}

                    <details className="softn-pub-more">
                      <summary>
                        <strong>{LISTING_FORM.more.label}</strong> <span className="softn-pub-small">{LISTING_FORM.more.hint}</span>
                      </summary>
                      <label className="softn-pub-field">
                        <span className="softn-pub-label">{LISTING_FORM.tags.label}</span>
                        <input type="text" value={tags} onChange={(e) => setTags(e.target.value)} placeholder={LISTING_FORM.tags.placeholder} aria-describedby={`${titleId}-tags`} className="softn-pub-input" />
                        <span className="softn-pub-small" id={`${titleId}-tags`}>{LISTING_FORM.tags.hint}</span>
                      </label>
                      <label className="softn-pub-field">
                        <span className="softn-pub-label">{LISTING_FORM.notes.label}</span>
                        <input type="text" value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={400} placeholder={LISTING_FORM.notes.placeholder} className="softn-pub-input" />
                      </label>
                    </details>
                  </>
                )}
              </div>

              {/* The directory's card, with nothing in it to press, and the picture where it is seen. */}
              {mode === 'new' && (
                <section className="softn-pub-look" aria-label={LISTING_FORM.preview}>
                  <h3 className="softn-pub-label">{LISTING_FORM.preview}</h3>
                  <div className="softn-pub-card">
                    <div className="softn-pub-card-picture" data-own={thumbPreview ? '' : undefined}>
                      {thumbPreview || inspection?.iconDataUrl
                        ? <img src={thumbPreview || inspection?.iconDataUrl || ''} alt="" />
                        : <span>{(name.trim().charAt(0) || 'S').toUpperCase()}</span>}
                    </div>
                    <div className="softn-pub-card-words">
                      <strong>{name.trim() || 'Your app'}</strong>
                      <p>{description.trim() || LISTING_FORM.noDescription}</p>
                    </div>
                    <p className="softn-pub-card-facts">
                      <span>{author.trim() || LISTING_FORM.noAuthor}</span>
                      {crediting && <span>remix of {crediting}</span>}
                      {selectedCat && <span>{selectedCat.name}{part ? ` · ${part.name}` : ''}</span>}
                    </p>
                  </div>
                  {inspection && !inspection.problem && <p className="softn-pub-small">{asksFor(inspection.capabilities)}</p>}
                  {picture}
                </section>
              )}
            </form>
          )}
        </div>

        <div className="softn-pub-footer">
          {published ? (
            <button type="button" className="softn-pub-btn softn-pub-primary" disabled={submitting} onClick={onClose}>
              Keep editing
            </button>
          ) : (
            <>
              <div className="softn-pub-say">
                {submitError && <p className="softn-pub-error" role="alert">{submitError}</p>}
                {mode === 'new' && <p className="softn-pub-small">{LISTING_FORM.isPublic}</p>}
                <p role="status">{submitting ? '' : missing}</p>
              </div>
              <button type="button" className="softn-pub-btn" onClick={onClose} disabled={submitting}>
                Cancel
              </button>
              <button
                type="submit"
                form="softn-direct-publish-form"
                className="softn-pub-btn softn-pub-primary"
                disabled={submitting || bundleBlocked || !bundle || missing !== null}
              >
                {submitting ? LISTING_FORM.publishing : mode === 'update' ? LISTING_FORM.publishVersion : crediting ? LISTING_FORM.publishRemix : LISTING_FORM.publish}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
