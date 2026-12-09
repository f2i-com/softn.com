import React, { useEffect, useRef, useState } from 'react';
import flashCatalog from '../../../../../examples/flash-arcade/catalog.json';
import { exampleLinks } from '../../lib/examples';
import { RUNTIME_EXTENSIONS_GUIDE_HREF } from '../../lib/guides';
import { Arrow, PlayGlyph } from '../glyphs';

interface FlashExampleItem {
  id: string;
  file: string;
  name: string;
  kind: 'multi' | 'standalone';
  badge: string;
  category: string;
  swf?: string;
  tagline: string;
  controls: string;
  entry: string;
  swfCount: number;
  games?: string[];
  sizeLabel: string;
  accent: 'mint' | 'coral';
}

const ITEMS = flashCatalog as FlashExampleItem[];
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

function StageArtwork({ item }: { item: FlashExampleItem }): React.ReactElement {
  if (item.id === 'flash-arcade') {
    return (
      <svg className="flash-art" viewBox="0 0 640 320" fill="none" aria-hidden="true">
        <rect x="24" y="20" width="592" height="280" rx="14" className="flash-art-shell" />
        <rect x="24" y="20" width="592" height="34" rx="14" className="flash-art-bar" />
        <circle cx="44" cy="37" r="4.5" className="flash-art-coral" />
        <circle cx="59" cy="37" r="4.5" className="flash-art-line-fill" />
        <circle cx="74" cy="37" r="4.5" className="flash-art-mint" />
        <rect x="102" y="31" width="132" height="12" rx="6" className="flash-art-muted" />
        <rect x="466" y="29" width="60" height="16" rx="8" className="flash-art-mint-soft" />
        <rect x="534" y="29" width="64" height="16" rx="8" className="flash-art-coral-soft" />
        {/* Left library rail */}
        <rect x="42" y="70" width="128" height="38" rx="7" className="flash-art-card-on" />
        <rect x="42" y="116" width="128" height="34" rx="7" className="flash-art-card" />
        <rect x="42" y="158" width="128" height="34" rx="7" className="flash-art-card" />
        <rect x="42" y="200" width="128" height="34" rx="7" className="flash-art-card" />
        <rect x="54" y="81" width="76" height="7" rx="3.5" className="flash-art-paper" />
        <rect x="54" y="93" width="52" height="5" rx="2.5" className="flash-art-mint" />
        <rect x="54" y="128" width="68" height="6" rx="3" className="flash-art-muted" />
        <rect x="54" y="170" width="64" height="6" rx="3" className="flash-art-muted" />
        <rect x="54" y="212" width="72" height="6" rx="3" className="flash-art-muted" />
        {/* Dual embedded SWF cabinets */}
        <rect x="188" y="70" width="198" height="164" rx="9" className="flash-art-screen" />
        <rect x="188" y="70" width="198" height="22" rx="9" className="flash-art-bar" />
        <rect x="200" y="78" width="84" height="6" rx="3" className="flash-art-mint" />
        <path d="M287 196L299 170L311 196L299 190Z" className="flash-art-mint" />
        <circle cx="240" cy="128" r="10" className="flash-art-coral-stroke" strokeWidth="2.5" />
        <circle cx="332" cy="118" r="8" className="flash-art-coral-stroke" strokeWidth="2.5" />
        <circle cx="294" cy="140" r="6" className="flash-art-coral" />
        <rect x="400" y="70" width="198" height="164" rx="9" className="flash-art-screen" />
        <rect x="400" y="70" width="198" height="22" rx="9" className="flash-art-bar" />
        <rect x="412" y="78" width="84" height="6" rx="3" className="flash-art-coral" />
        <circle cx="499" cy="158" r="44" className="flash-art-mint-stroke" strokeWidth="2.5" />
        <path d="M499 158V128M499 158L522 170" className="flash-art-paper-stroke" strokeWidth="3" strokeLinecap="round" />
        <circle cx="499" cy="158" r="4" className="flash-art-coral" />
        {/* Shared runtime bar */}
        <rect x="188" y="250" width="410" height="32" rx="8" className="flash-art-mint-soft" />
        <path d="M287 234V250M499 234V250" className="flash-art-mint-stroke" strokeWidth="1.75" strokeDasharray="3 3" />
        <rect x="278" y="262" width="230" height="8" rx="4" className="flash-art-mint" />
      </svg>
    );
  }

  if (item.id === 'starfield-shooter') {
    return (
      <svg className="flash-art" viewBox="0 0 640 320" fill="none" aria-hidden="true">
        <rect x="80" y="26" width="480" height="268" rx="14" className="flash-art-screen" />
        <circle cx="150" cy="76" r="2" className="flash-art-muted" />
        <circle cx="220" cy="122" r="1.5" className="flash-art-muted" />
        <circle cx="470" cy="84" r="2" className="flash-art-muted" />
        <circle cx="512" cy="176" r="1.8" className="flash-art-muted" />
        <circle cx="182" cy="214" r="1.5" className="flash-art-muted" />
        <polygon points="222,94 238,86 248,100 240,114 224,110" className="flash-art-coral" />
        <polygon points="376,78 394,74 402,90 390,104 374,96" className="flash-art-coral" />
        <polygon points="444,142 460,136 468,150 456,162 442,156" className="flash-art-coral" />
        <polygon points="184,158 198,152 206,166 196,178 182,172" className="flash-art-coral" />
        <line x1="320" y1="196" x2="320" y2="112" className="flash-art-mint-stroke" strokeWidth="3" strokeDasharray="10 10" strokeLinecap="round" />
        <path d="M320 206L342 252L320 241L298 252Z" className="flash-art-mint" />
      </svg>
    );
  }

  if (item.id === 'brick-breaker') {
    return (
      <svg className="flash-art" viewBox="0 0 640 320" fill="none" aria-hidden="true">
        <rect x="80" y="26" width="480" height="268" rx="14" className="flash-art-screen" />
        {[0, 1, 2, 3, 4, 5].map((col) => (
          <React.Fragment key={col}>
            <rect x={122 + col * 68} y="66" width="58" height="18" rx="4" className="flash-art-coral" />
            <rect x={122 + col * 68} y="92" width="58" height="18" rx="4" className={col === 2 ? 'flash-art-card' : 'flash-art-mint'} />
            <rect x={122 + col * 68} y="118" width="58" height="18" rx="4" className={col === 3 || col === 4 ? 'flash-art-card' : 'flash-art-muted'} />
          </React.Fragment>
        ))}
        <path d="M320 244L390 176L336 132" className="flash-art-mint-stroke" strokeWidth="2" strokeDasharray="5 5" />
        <circle cx="390" cy="176" r="8" className="flash-art-paper" />
        <rect x="266" y="250" width="108" height="14" rx="7" className="flash-art-mint" />
      </svg>
    );
  }

  if (item.id === 'vector-clock') {
    return (
      <svg className="flash-art" viewBox="0 0 640 320" fill="none" aria-hidden="true">
        <rect x="80" y="26" width="480" height="268" rx="14" className="flash-art-screen" />
        <circle cx="320" cy="152" r="84" className="flash-art-card" />
        <circle cx="320" cy="152" r="84" className="flash-art-mint-stroke" strokeWidth="3" />
        <path d="M320 78V90M320 214V226M246 152H258M382 152H394" className="flash-art-paper-stroke" strokeWidth="3" strokeLinecap="round" />
        <path d="M320 152L320 100" className="flash-art-paper-stroke" strokeWidth="4" strokeLinecap="round" />
        <path d="M320 152L364 172" className="flash-art-mint-stroke" strokeWidth="3" strokeLinecap="round" />
        <path d="M320 152L284 186" className="flash-art-coral-stroke" strokeWidth="2" strokeLinecap="round" />
        <circle cx="320" cy="152" r="6" className="flash-art-coral" />
        <rect x="264" y="250" width="112" height="24" rx="12" className="flash-art-coral-soft" />
      </svg>
    );
  }

  return (
    <svg className="flash-art" viewBox="0 0 640 320" fill="none" aria-hidden="true">
      <rect x="80" y="26" width="480" height="268" rx="14" className="flash-art-screen" />
      <circle cx="320" cy="160" r="24" className="flash-art-mint-soft" />
      <circle cx="320" cy="160" r="56" className="flash-art-mint-stroke" strokeWidth="1.5" strokeDasharray="4 8" />
      <circle cx="320" cy="160" r="96" className="flash-art-coral-stroke" strokeWidth="1.25" strokeDasharray="3 11" />
      <circle cx="320" cy="160" r="9" className="flash-art-mint" />
      <circle cx="272" cy="118" r="6" className="flash-art-coral" />
      <circle cx="378" cy="112" r="7" className="flash-art-mint" />
      <circle cx="392" cy="196" r="5.5" className="flash-art-coral" />
      <circle cx="246" cy="198" r="6.5" className="flash-art-mint" />
      <circle cx="324" cy="78" r="4.5" className="flash-art-paper" />
      <circle cx="436" cy="156" r="5" className="flash-art-paper" />
      <circle cx="212" cy="144" r="4.5" className="flash-art-coral" />
      <circle cx="316" cy="242" r="5.5" className="flash-art-mint" />
    </svg>
  );
}

/**
 * Interactive ZIPP-Flash showcase band on the landing page.
 *
 * Auto-plays by default in real browsers (whenever `Worker` is available) by
 * lazy-importing `@softn/container/mount` and booting the selected app inside
 * an isolated Web Worker container in free non-commercial demo mode
 * (`personal-noncommercial`, compact inline `LicenseRef-ZIPP-Runtime-Proprietary`
 * v1.0 disclosure bar, no modal popup). Visitors can switch games, restart, or
 * stop the container at any time.
 */
export function FlashShowcase({ autoPlay }: { autoPlay?: boolean } = {}): React.ReactElement {
  const [selectedId, setSelectedId] = useState<string>(() => {
    if (typeof window === 'undefined') return MULTI_ITEM.id;
    const param = new URLSearchParams(window.location.search).get('flash');
    return ITEMS.find((item) => item.id === param)?.id ?? MULTI_ITEM.id;
  });
  const [playing, setPlaying] = useState<boolean>(() =>
    autoPlay !== undefined ? autoPlay : typeof Worker !== 'undefined'
  );
  const [runNonce, setRunNonce] = useState(0);
  const [compactHeight, setCompactHeight] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [awaitingLicense, setAwaitingLicense] = useState(false);
  const [ready, setReady] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const mountHostRef = useRef<HTMLDivElement | null>(null);
  const mountGenRef = useRef(0);
  const handleRef = useRef<{ setTheme?: (t: 'light' | 'dark') => void } | null>(null);
  const prevDisposeRef = useRef<Promise<void>>(Promise.resolve());

  const selected = ITEMS.find((item) => item.id === selectedId) ?? MULTI_ITEM;
  const bundleUrl = `/examples/${selected.file}.softn`;
  const links = exampleLinks(bundleUrl, `/?flash=${selected.id}#flash-showcase`);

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
        // Clear any leftover imperative DOM from a previous container before mounting the next one.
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
          appId: `softn-site-flash-${selected.id}`,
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
            setErrorMsg(err.message || 'Could not start the Flash container.');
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
        setPlaying(true);
      }
      return;
    }
    if (resumeIfStopped && !playing) {
      setErrorMsg(null);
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

  return (
    <section className="band flash-band" id="flash-showcase" aria-labelledby="flash-showcase-heading">
      <div className="wrap">
        <div className="band-head flash-band-head">
          <p className="eyebrow">Runtime extensions · ZIPP-Flash</p>
          <h2 className="band-title" id="flash-showcase-heading">
            Run Flash apps standalone — or embedded inside a bigger SoftN app.
          </h2>
          <p className="band-sub">
            Running live in an isolated Web Worker — no setup needed. Explore our multi-game <strong>Flash Arcade</strong>{' '}
            (four <code>.swf</code> games bundled inside one <code>.softn</code> web app, including side-by-side dual cabinets
            sharing one signed <code>zipp-flash</code> pack) or switch to any standalone Flash example on the left.
          </p>
        </div>

        <div className="flash-layout">
          <div className="flash-rail">
            <div ref={railRef} className="flash-rail-tabs" role="tablist" aria-label="Flash examples" onKeyDown={onRailKeyDown}>
              <button
                type="button"
                id={`flash-tab-${MULTI_ITEM.id}`}
                role="tab"
                aria-selected={selected.id === MULTI_ITEM.id}
                aria-controls="flash-showcase-panel"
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
                  Full HTML/JS arcade portal nesting all 4 SWFs with live switching &amp; Dual Cabinet mode.
                </span>
                <span className="flash-swf-chips" aria-hidden="true">
                  {MULTI_ITEM.games?.map((swf) => (
                    <code key={swf}>{swf.replace('.swf', '')}</code>
                  ))}
                </span>
              </button>

              <p className="flash-rail-label" role="presentation">Standalone SWF bundles · zero JS VM</p>

              <div className="flash-pick-grid" role="presentation">
                {STANDALONE_ITEMS.map((item) => {
                  const isSelected = selected.id === item.id;
                  return (
                    <button
                      key={item.id}
                      id={`flash-tab-${item.id}`}
                      type="button"
                      role="tab"
                      aria-selected={isSelected}
                      aria-controls="flash-showcase-panel"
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
                      <code className="flash-pick-file">{item.swf}</code>
                    </button>
                  );
                })}
              </div>
            </div>

            <p className="flash-license-note">
              Proprietary runtime extension (<code>LicenseRef-ZIPP-Runtime-Proprietary</code> v1.0 ·{' '}
              <strong>Website Live Pty Ltd</strong>). Free for personal &amp; educational dev/test inside SoftN; SoftN
              Core &amp; ZIPP Core stay Apache-2.0. <a href={RUNTIME_EXTENSIONS_GUIDE_HREF}>Licensing &amp; extensions</a>
            </p>
          </div>

          <div className={`flash-stage${expanded ? ' is-expanded' : ''}`} id="flash-showcase-panel" role="tabpanel" aria-labelledby={`flash-tab-${selected.id}`}>
            <div className="flash-stage-bar">
              <div className="flash-stage-id">
                <span className={`flash-status-dot${playing && ready ? ' is-live' : ''}`} aria-hidden="true" />
                <code>{selected.file}.softn</code>
                <span className="flash-stage-runtime">
                  {selected.kind === 'multi' ? 'ZIPP-Lite + shared zipp-flash' : 'zipp-flash (direct SWF)'}
                </span>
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
                <div key="flash-idle" className="flash-idle">
                  <StageArtwork item={selected} />
                  <div className="flash-idle-cta">
                    <button
                      type="button"
                      className="cta cta-primary cta-large"
                      onClick={() => setPlaying(true)}
                      aria-label={`Play ${selected.name} right here`}
                    >
                      <PlayGlyph size={14} />
                      Play {selected.name} right here
                    </button>
                    <span className="flash-idle-hint">
                      Free non-commercial demo · runs in a sandboxed Worker
                    </span>
                  </div>
                </div>
              ) : (
                <React.Fragment key="flash-live">
                  <div ref={mountHostRef} className="flash-container-host" />
                  {!ready && !awaitingLicense && !errorMsg && (
                    <div className="flash-overlay-msg" role="status">
                      <span>{statusMsg || 'Starting sandboxed container…'}</span>
                    </div>
                  )}
                  {errorMsg && (
                    <div className="flash-overlay-msg flash-overlay-err" role="alert">
                      <strong>Could not start inline Flash preview</strong>
                      <p>{errorMsg}</p>
                      <p className="flash-err-tip">
                        {/not installed|not available|not found|404|catalogue|pack|extension|license|entitlement/i.test(errorMsg) ? (
                          <>
                            The optional proprietary <code>zipp-flash</code> runtime pack may not be installed or enabled on this host.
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
                        <button type="button" className="cta cta-small" onClick={() => setPlaying(false)}>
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
