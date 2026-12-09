import React, { useEffect, useRef, useState } from 'react';
import officeBiCatalog from '../../../../../examples/office-bi-suite/catalog.json';
import { exampleLinks } from '../../lib/examples';
import { RUNTIME_EXTENSIONS_GUIDE_HREF } from '../../lib/guides';
import { Arrow, PlayGlyph } from '../glyphs';

interface OfficeBiExampleItem {
  id: string;
  file: string;
  name: string;
  kind: 'multi' | 'standalone';
  runtimeId: 'multi' | 'zipp-office' | 'zipp-bi';
  optionalModules?: string[];
  format?: string;
  inputFile?: string;
  badge: string;
  category: string;
  tagline: string;
  controls: string;
  entry: string;
  files?: string[];
  sizeLabel: string;
  accent: 'mint' | 'coral';
}

const ITEMS = officeBiCatalog as OfficeBiExampleItem[];
const MULTI_ITEM = ITEMS.find((item) => item.kind === 'multi') ?? ITEMS[0];
const STANDALONE_ITEMS = ITEMS.filter((item) => item.kind === 'standalone');

function readDocumentTheme(): 'light' | 'dark' {
  if (typeof document === 'undefined') return 'dark';
  return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
}

function resolveRuntimeBase(): string {
  const configured = import.meta.env.VITE_SOFTN_CONTAINER_RUNTIME;
  const raw =
    configured && configured.trim()
      ? configured.endsWith('/')
        ? configured
        : `${configured}/`
      : '/assets/container-runtime/';
  if (raw.startsWith('/')) return raw;
  const base = (import.meta.env.BASE_URL ?? '/').replace(/\/?$/, '/');
  return `${base}${raw}`;
}

function resolveWorkerUrl(): string | undefined {
  const workerName = import.meta.env.VITE_SOFTN_CONTAINER_WORKER;
  if (!workerName || !workerName.trim()) return undefined;
  const raw = workerName.startsWith('/')
    ? workerName
    : `${(import.meta.env.BASE_URL ?? '/').replace(/\/?$/, '/')}${workerName}`;
  if (typeof document === 'undefined') return raw;
  try {
    return new URL(raw, document.baseURI).href;
  } catch {
    return raw;
  }
}

function OfficeBiArtwork({ item }: { item: OfficeBiExampleItem }): React.ReactElement {
  if (item.runtimeId === 'zipp-bi') {
    return (
      <svg className="flash-art" viewBox="0 0 640 320" fill="none" aria-hidden="true">
        <rect x="44" y="22" width="552" height="276" rx="14" className="flash-art-shell" />
        <rect x="44" y="22" width="552" height="32" rx="14" className="flash-art-bar" />
        <rect x="64" y="70" width="120" height="58" rx="8" className="flash-art-card-on" />
        <rect x="196" y="70" width="120" height="58" rx="8" className="flash-art-card" />
        <rect x="328" y="70" width="120" height="58" rx="8" className="flash-art-card" />
        <rect x="460" y="70" width="116" height="58" rx="8" className="flash-art-card" />
        <rect x="64" y="144" width="320" height="134" rx="8" className="flash-art-screen" />
        <rect x="92" y="218" width="28" height="44" rx="3" className="flash-art-mint" />
        <rect x="136" y="192" width="28" height="70" rx="3" className="flash-art-mint" />
        <rect x="180" y="206" width="28" height="56" rx="3" className="flash-art-coral" />
        <rect x="224" y="176" width="28" height="86" rx="3" className="flash-art-mint" />
        <rect x="268" y="164" width="28" height="98" rx="3" className="flash-art-mint" />
        <rect x="312" y="186" width="28" height="76" rx="3" className="flash-art-coral" />
        <rect x="398" y="144" width="178" height="134" rx="8" className="flash-art-screen" />
        <circle cx="487" cy="211" r="44" className="flash-art-mint-stroke" strokeWidth="14" strokeDasharray="165 110" />
        <circle cx="487" cy="211" r="44" className="flash-art-coral-stroke" strokeWidth="14" strokeDasharray="70 210" strokeDashoffset="-175" />
      </svg>
    );
  }

  return (
    <svg className="flash-art" viewBox="0 0 640 320" fill="none" aria-hidden="true">
      <rect x="36" y="22" width="568" height="276" rx="14" className="flash-art-shell" />
      <rect x="36" y="22" width="568" height="34" rx="14" className="flash-art-bar" />
      <rect x="54" y="32" width="84" height="14" rx="5" className="flash-art-mint-soft" />
      <rect x="148" y="32" width="84" height="14" rx="5" className="flash-art-coral-soft" />
      <rect x="242" y="32" width="96" height="14" rx="5" className="flash-art-card" />
      <rect x="54" y="72" width="532" height="24" rx="5" className="flash-art-card" />
      {[0, 1, 2, 3, 4].map((row) => (
        <React.Fragment key={row}>
          <rect x="54" y={106 + row * 34} width="128" height="26" rx="4" className={row === 0 ? 'flash-art-card-on' : 'flash-art-screen'} />
          <rect x="190" y={106 + row * 34} width="128" height="26" rx="4" className="flash-art-screen" />
          <rect x="326" y={106 + row * 34} width="128" height="26" rx="4" className="flash-art-screen" />
          <rect x="462" y={106 + row * 34} width="124" height="26" rx="4" className={row === 4 ? 'flash-art-mint-soft' : 'flash-art-screen'} />
        </React.Fragment>
      ))}
    </svg>
  );
}

/**
 * Interactive ZIPP-Office & ZIPP-BI showcase band on the landing page.
 *
 * Lazily auto-plays once scrolled near the viewport (or immediately when linked
 * via `#office-bi-showcase` / `?officebi=...`) inside isolated Web Workers in
 * free non-commercial demo mode.
 */
export function OfficeBiShowcase({ autoPlay }: { autoPlay?: boolean } = {}): React.ReactElement {
  const [selectedId, setSelectedId] = useState<string>(() => {
    if (typeof window === 'undefined') return MULTI_ITEM.id;
    const param = new URLSearchParams(window.location.search).get('officebi');
    return ITEMS.find((item) => item.id === param)?.id ?? MULTI_ITEM.id;
  });
  const [playing, setPlaying] = useState<boolean>(() => {
    if (autoPlay !== undefined) return autoPlay;
    if (typeof window === 'undefined' || typeof Worker === 'undefined') return false;
    const params = new URLSearchParams(window.location.search);
    return Boolean(params.get('officebi')) || window.location.hash === '#office-bi-showcase';
  });
  const [userStopped, setUserStopped] = useState(false);
  const [runNonce, setRunNonce] = useState(0);
  const [compactHeight, setCompactHeight] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [awaitingLicense, setAwaitingLicense] = useState(false);
  const [ready, setReady] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const sectionRef = useRef<HTMLElement | null>(null);
  const mountHostRef = useRef<HTMLDivElement | null>(null);
  const mountGenRef = useRef(0);
  const handleRef = useRef<{ setTheme?: (t: 'light' | 'dark') => void } | null>(null);
  const prevDisposeRef = useRef<Promise<void>>(Promise.resolve());

  const selected = ITEMS.find((item) => item.id === selectedId) ?? MULTI_ITEM;
  const bundleUrl = `/examples/${selected.file}.softn`;
  const links = exampleLinks(bundleUrl, `/?officebi=${selected.id}#office-bi-showcase`);

  // Auto-boot once scrolled into view so initial above-the-fold paint stays fast.
  useEffect(() => {
    if (autoPlay !== undefined || playing || userStopped || typeof Worker === 'undefined') return;
    const el = sectionRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          obs.disconnect();
          setPlaying(true);
        }
      },
      { rootMargin: '200px 0px' }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [autoPlay, playing, userStopped]);

  useEffect(() => {
    if (!playing) {
      setExpanded(false);
      setStatusMsg(null);
      setAwaitingLicense(false);
      setReady(false);
      setErrorMsg(null);
      handleRef.current = null;
      return;
    }

    const hostEl = mountHostRef.current;
    if (!hostEl) return;

    let cancelled = false;
    let failed = false;
    const myGen = ++mountGenRef.current;
    const isLatestMount = () => mountGenRef.current === myGen;
    const isCurrentHost = () => mountHostRef.current === hostEl;
    const ac = new AbortController();
    let disposeMounted: (() => Promise<void>) | null = null;
    setReady(false);
    setAwaitingLicense(false);
    setErrorMsg(null);
    setStatusMsg(`Loading ${selected.file}.softn…`);

    const mountRun = (async () => {
      try {
        await prevDisposeRef.current.catch(() => undefined);
        if (cancelled || ac.signal.aborted) return;
        if (isCurrentHost()) {
          hostEl.textContent = '';
        }

        const { mountSoftNContainer } = await import('@softn/container/mount');
        if (cancelled || ac.signal.aborted) return;

        const runtimeUrl = resolveRuntimeBase();
        const workerUrl = resolveWorkerUrl();

        const mounted = await mountSoftNContainer(hostEl, {
          source: bundleUrl,
          runtimeUrl,
          ...(workerUrl ? { workerUrl } : {}),
          appId: `softn-site-office-bi-${selected.id}`,
          signal: ac.signal,
          theme: readDocumentTheme(),
          permissionMode: 'deny',
          nestedApps: 'allow',
          persistStorage: true,
          extensionRuntime: {
            hostKind: 'softn',
            usageMode: 'personal-noncommercial',
            requireLicenseAcceptance: false,
            allowExperimental: false,
            compactLicenseNotice: true,
            resourceLimits: { dispatchTimeoutMs: 15000 },
          },
          onStatus: (status) => {
            if (cancelled || failed) return;
            setAwaitingLicense(status.phase === 'awaiting-license');
            if (status.phase === 'ready') {
              setReady(true);
              setErrorMsg(null);
              setStatusMsg(null);
            } else if (status.message) {
              setStatusMsg(status.message);
            }
          },
          onReady: () => {
            if (cancelled || failed) return;
            setReady(true);
            setErrorMsg(null);
            setAwaitingLicense(false);
            setStatusMsg(null);
          },
          onError: (err) => {
            if (cancelled) return;
            failed = true;
            setReady(false);
            setAwaitingLicense(false);
            setErrorMsg(err.message || 'Could not start the Office / BI container.');
          },
        });
        if (cancelled || ac.signal.aborted) {
          await Promise.resolve(mounted.dispose()).then(() => undefined, () => undefined);
          return;
        }
        handleRef.current = mounted;
        disposeMounted = () => Promise.resolve(mounted.dispose()).then(() => undefined, () => undefined);
        if (!failed) {
          setReady(true);
          setStatusMsg(null);
        }
      } catch (err) {
        if (cancelled || ac.signal.aborted) return;
        failed = true;
        const message = err instanceof Error ? err.message : String(err);
        setReady(false);
        setAwaitingLicense(false);
        setErrorMsg(message);
      }
    })();

    return () => {
      cancelled = true;
      ac.abort();
      handleRef.current = null;
      const teardown = disposeMounted ? disposeMounted() : mountRun.catch(() => undefined);
      prevDisposeRef.current = teardown.then(() => {
        if (isLatestMount() && isCurrentHost()) {
          hostEl.textContent = '';
        }
      });
    };
  }, [playing, bundleUrl, selected.id, selected.file, runNonce]);

  useEffect(() => {
    if (!playing || typeof MutationObserver === 'undefined') return;
    const obs = new MutationObserver(() => {
      handleRef.current?.setTheme?.(readDocumentTheme());
    });
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => obs.disconnect();
  }, [playing]);

  useEffect(() => {
    if (!expanded || typeof window === 'undefined') return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setExpanded(false);
    };
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [expanded]);

  const chooseItem = (id: string, resumeIfStopped = false) => {
    const sameTab = id === selected.id;
    if (!sameTab) {
      setSelectedId(id);
      setErrorMsg(null);
      if (resumeIfStopped && !playing) {
        setUserStopped(false);
        setPlaying(true);
      }
      return;
    }
    if (resumeIfStopped && !playing) {
      setErrorMsg(null);
      setUserStopped(false);
      setPlaying(true);
    } else if (playing && errorMsg) {
      setErrorMsg(null);
      setRunNonce((n) => n + 1);
    }
  };

  const railRef = useRef<HTMLDivElement | null>(null);

  const onRailKeyDown = (ev: React.KeyboardEvent<HTMLDivElement>) => {
    const target = ev.target as HTMLElement | null;
    if (!target || target.getAttribute('role') !== 'tab') return;
    const idx = ITEMS.findIndex((item) => item.id === selected.id);
    if (idx === -1) return;
    let next = -1;
    if (ev.key === 'ArrowRight' || ev.key === 'ArrowDown') next = (idx + 1) % ITEMS.length;
    else if (ev.key === 'ArrowLeft' || ev.key === 'ArrowUp') next = (idx - 1 + ITEMS.length) % ITEMS.length;
    else if (ev.key === 'Home') next = 0;
    else if (ev.key === 'End') next = ITEMS.length - 1;
    if (next === -1) return;
    ev.preventDefault();
    chooseItem(ITEMS[next].id);
    const tabs = railRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    tabs?.[next]?.focus();
  };

  const runtimeLabel =
    selected.kind === 'multi'
      ? 'ZIPP-Lite + zipp-office & zipp-bi'
      : selected.runtimeId === 'zipp-bi'
        ? 'zipp-bi (bi-native DAX + SVG)'
        : `zipp-office (${selected.optionalModules?.join(', ') || 'vba'})`;

  return (
    <section ref={sectionRef} className="band flash-band" id="office-bi-showcase" aria-labelledby="office-bi-showcase-heading">
      <div className="wrap">
        <div className="band-head flash-band-head">
          <p className="eyebrow">Runtime extensions · ZIPP-Office &amp; ZIPP-BI</p>
          <h2 className="band-title" id="office-bi-showcase-heading">
            Run Excel macros, Access databases &amp; BI dashboards inside SoftN.
          </h2>
          <p className="band-sub">
            Clean-room WebAssembly runtimes isolated inside dedicated Workers and closed Shadow DOM. Try the unified{' '}
            <strong>Office &amp; BI Workspace</strong> (nesting an <code>.xlsm</code> workbook, an Access CRM bundle, and
            an interactive Executive BI dashboard inside one <code>.softn</code> app) or launch any standalone pack below.
          </p>
        </div>

        <div className="flash-layout">
          <div className="flash-rail">
            <div ref={railRef} className="flash-rail-tabs" role="tablist" aria-label="Office and BI examples" onKeyDown={onRailKeyDown}>
              <button
                type="button"
                id={`office-bi-tab-${MULTI_ITEM.id}`}
                role="tab"
                aria-selected={selected.id === MULTI_ITEM.id}
                aria-controls="office-bi-showcase-panel"
                tabIndex={selected.id === MULTI_ITEM.id ? 0 : -1}
                className={`flash-pick flash-pick-featured${selected.id === MULTI_ITEM.id ? ' is-selected' : ''}`}
                onClick={() => chooseItem(MULTI_ITEM.id, true)}
              >
                <span className="flash-pick-top">
                  <span className="flash-pill flash-pill-mint">{MULTI_ITEM.badge}</span>
                  <span className="flash-size">{MULTI_ITEM.sizeLabel}</span>
                </span>
                <strong className="flash-pick-name">{MULTI_ITEM.name}</strong>
                <span className="flash-pick-desc">
                  One SoftN web container nesting Excel (.xlsm), Access CRM (XDB SQLite), and Executive BI side by side.
                </span>
                <span className="flash-swf-chips" aria-hidden="true">
                  <code>invoice.xlsm</code>
                  <code>crm.zip</code>
                  <code>analytics.bi.json</code>
                </span>
              </button>

              <p className="flash-rail-label" role="presentation">Standalone Office &amp; BI bundles · zero JS VM</p>

              <div className="flash-pick-grid flash-pick-grid--three" role="presentation">
                {STANDALONE_ITEMS.map((item) => {
                  const isSelected = selected.id === item.id;
                  return (
                    <button
                      key={item.id}
                      id={`office-bi-tab-${item.id}`}
                      type="button"
                      role="tab"
                      aria-selected={isSelected}
                      aria-controls="office-bi-showcase-panel"
                      tabIndex={isSelected ? 0 : -1}
                      className={`flash-pick${isSelected ? ' is-selected' : ''}`}
                      onClick={() => chooseItem(item.id, true)}
                    >
                      <span className="flash-pick-top">
                        <span className={`flash-pill ${item.accent === 'coral' ? 'flash-pill-coral' : 'flash-pill-mint'}`}>
                          {item.category}
                        </span>
                        <span className="flash-size">{item.sizeLabel}</span>
                      </span>
                      <strong className="flash-pick-name">{item.name}</strong>
                      <code className="flash-pick-file">{item.inputFile}</code>
                    </button>
                  );
                })}
              </div>
            </div>

            <p className="flash-license-note">
              Proprietary runtime extensions (<code>LicenseRef-ZIPP-Runtime-Proprietary</code> v1.1 ·{' '}
              <strong>Website Live Pty Ltd</strong>). Free for personal &amp; educational dev/test inside SoftN; SoftN
              Core &amp; ZIPP Core stay Apache-2.0. <a href={RUNTIME_EXTENSIONS_GUIDE_HREF}>Licensing &amp; extensions</a>
            </p>
          </div>

          <div
            className={`flash-stage${expanded ? ' is-expanded' : ''}`}
            id="office-bi-showcase-panel"
            role="tabpanel"
            aria-labelledby={`office-bi-tab-${selected.id}`}
          >
            <div className="flash-stage-bar">
              <div className="flash-stage-id">
                <span className={`flash-status-dot${playing && ready ? ' is-live' : ''}`} aria-hidden="true" />
                <code>{selected.file}.softn</code>
                <span className="flash-stage-runtime">{runtimeLabel}</span>
              </div>
              <div className="flash-stage-tools">
                {playing && (
                  <>
                    <button
                      type="button"
                      className="flash-tool-btn flash-tool-btn-compact"
                      aria-pressed={compactHeight}
                      onClick={() => setCompactHeight((c) => !c)}
                      title="Toggle compact 440px height vs expanded 560px stage"
                    >
                      {compactHeight ? 'Tall view' : 'Compact'}
                    </button>
                    <button
                      type="button"
                      className="flash-tool-btn"
                      aria-pressed={expanded}
                      onClick={() => setExpanded((e) => !e)}
                      title={expanded ? 'Exit full-screen view (Esc)' : 'Expand container to full screen'}
                    >
                      {expanded ? 'Exit full' : 'Full screen'}
                    </button>
                    <button
                      type="button"
                      className="flash-tool-btn"
                      onClick={() => setRunNonce((n) => n + 1)}
                    >
                      Restart
                    </button>
                    <button
                      type="button"
                      className="flash-tool-btn flash-tool-btn-stop"
                      onClick={() => {
                        setUserStopped(true);
                        setExpanded(false);
                        setPlaying(false);
                      }}
                    >
                      Stop
                    </button>
                  </>
                )}
              </div>
            </div>

            <div className={`flash-viewport${compactHeight ? ' is-compact' : ''}`}>
              {!playing ? (
                <div key="office-bi-idle" className="flash-idle">
                  <OfficeBiArtwork item={selected} />
                  <div className="flash-idle-cta">
                    <button
                      type="button"
                      className="cta cta-primary cta-large"
                      onClick={() => {
                        setUserStopped(false);
                        setPlaying(true);
                      }}
                      aria-label={`Launch ${selected.name} right here`}
                    >
                      <PlayGlyph size={14} />
                      Launch {selected.name} right here
                    </button>
                    <span className="flash-idle-hint">
                      Free non-commercial demo · runs in a sandboxed Worker
                    </span>
                  </div>
                </div>
              ) : (
                <React.Fragment key="office-bi-live">
                  <div ref={mountHostRef} className="flash-container-host" />
                  {!ready && !awaitingLicense && !errorMsg && (
                    <div className="flash-overlay-msg" role="status">
                      <span>{statusMsg || 'Starting sandboxed container…'}</span>
                    </div>
                  )}
                  {errorMsg && (
                    <div className="flash-overlay-msg flash-overlay-err" role="alert">
                      <strong>Could not start inline Office / BI preview</strong>
                      <p>{errorMsg}</p>
                      <p className="flash-err-tip">
                        {/not installed|not available|not found|404|catalogue|pack|extension|license|entitlement/i.test(errorMsg) ? (
                          <>
                            The optional proprietary <code>zipp-office</code> or <code>zipp-bi</code> runtime pack may not be installed on this host.
                            You can <a href={bundleUrl} download={`${selected.file}.softn`}>download the .softn bundle</a>{' '}
                            or see the <a href={RUNTIME_EXTENSIONS_GUIDE_HREF}>runtime extensions guide</a> to enable it locally.
                          </>
                        ) : (
                          <>
                            You can retry above, <a href={bundleUrl} download={`${selected.file}.softn`}>download the .softn bundle</a>{' '}
                            to open locally, or check the <a href={RUNTIME_EXTENSIONS_GUIDE_HREF}>runtime extensions guide</a>.
                          </>
                        )}
                      </p>
                      <div className="flash-err-actions">
                        <button type="button" className="cta cta-primary cta-small" onClick={() => setRunNonce((n) => n + 1)}>
                          Try again
                        </button>
                        <button
                          type="button"
                          className="cta cta-small"
                          onClick={() => {
                            setUserStopped(true);
                            setPlaying(false);
                          }}
                        >
                          Close
                        </button>
                      </div>
                    </div>
                  )}
                </React.Fragment>
              )}
            </div>

            <div className="flash-stage-foot">
              <div className="flash-stage-copy">
                <h3>{selected.name}</h3>
                <p>{selected.tagline}</p>
                <p className="flash-controls-line">
                  <span>Controls:</span> {selected.controls}
                </p>
              </div>
              <div className="flash-stage-links">
                <a className="cta cta-small cta-primary" href={links.runtime} aria-label={`Open ${selected.name} in Runtime`}>
                  Open in Runtime <Arrow />
                </a>
                {selected.kind === 'multi' && (
                  <>
                    <a className="cta cta-small" href={links.builder} aria-label={`Inspect ${selected.name} in Builder`}>
                      Builder
                    </a>
                    <a className="cta cta-small" href={links.studio} aria-label={`Edit ${selected.name} in Studio`}>
                      Studio
                    </a>
                  </>
                )}
                <a className="flash-dl-link" href={bundleUrl} download={`${selected.file}.softn`}>
                  Download .softn
                </a>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
