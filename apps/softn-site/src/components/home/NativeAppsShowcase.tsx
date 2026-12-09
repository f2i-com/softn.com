import React, { useEffect, useRef, useState } from 'react';
import nativeCatalog from '../../../../../examples/native-apps-suite/catalog.json';
import { exampleLinks } from '../../lib/examples';
import { RUNTIME_EXTENSIONS_GUIDE_HREF } from '../../lib/guides';
import { Arrow, PlayGlyph } from '../glyphs';

type NativePlatform = 'dotnet' | 'android' | 'ios';

interface NativeAppExampleItem {
  id: string;
  file: string;
  name: string;
  platform: NativePlatform | 'hub';
  kind: 'multi' | 'standalone';
  runtimeId: 'multi' | 'zipp-dotnet' | 'zipp-android' | 'zipp-ios';
  format?: string;
  inputFile?: string;
  display?: { width: number; height: number; scale?: number };
  experimental: boolean;
  badge: string;
  category: string;
  tagline: string;
  controls: string;
  highlights?: string[];
  entry: string;
  files?: string[];
  sizeLabel: string;
  accent: 'mint' | 'coral';
}

interface PlatformTabDef {
  id: NativePlatform;
  label: string;
  tag: string;
  accent: 'mint' | 'coral';
}

const PLATFORMS: readonly PlatformTabDef[] = [
  { id: 'dotnet', label: '.NET & VB6', tag: 'ZIPP-.NET', accent: 'mint' },
  { id: 'android', label: 'Android', tag: 'ZIPP-Android', accent: 'mint' },
  { id: 'ios', label: 'iOS', tag: 'Exp. · v0.0.2', accent: 'coral' },
] as const;

const ITEMS = (nativeCatalog as NativeAppExampleItem[]).filter(
  (item): item is NativeAppExampleItem & { platform: NativePlatform } =>
    item.kind === 'standalone' && item.platform !== 'hub'
);
const DEFAULT_ITEM = ITEMS.find((item) => item.id === 'dotnet-budget-studio') ?? ITEMS[0];

/** Status-bar visual tone that matches each mobile app's native top header surface. */
function phoneScreenTone(item: NativeAppExampleItem): 'dark-slate' | 'dark-ios' | 'light' {
  if (item.id === 'android-pocket-pulse') return 'dark-slate';
  if (item.id === 'ios-focus-pulse') return 'dark-ios';
  return 'light';
}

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

function PhoneStatusIcons(): React.ReactElement {
  return (
    <span className="device-status-icons" aria-hidden="true">
      <svg width="15" height="10" viewBox="0 0 15 10" fill="currentColor">
        <rect x="0" y="6.5" width="2.4" height="3.5" rx="0.6" />
        <rect x="3.8" y="4.5" width="2.4" height="5.5" rx="0.6" />
        <rect x="7.6" y="2.2" width="2.4" height="7.8" rx="0.6" />
        <rect x="11.4" y="0" width="2.4" height="10" rx="0.6" />
      </svg>
      <svg width="13" height="10" viewBox="0 0 14 10" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round">
        <path d="M1.2 3.4a8.2 8.2 0 0 1 11.6 0" />
        <path d="M3.5 5.9a5 5 0 0 1 7 0" />
        <circle cx="7" cy="8.5" r="1" fill="currentColor" stroke="none" />
      </svg>
      <svg width="20" height="10" viewBox="0 0 22 10" fill="none">
        <rect x="0.7" y="0.9" width="17.8" height="8.2" rx="2.2" stroke="currentColor" strokeWidth="1.2" opacity="0.75" />
        <rect x="2.4" y="2.4" width="13.5" height="5.2" rx="1" fill="currentColor" />
        <path d="M20 3.3v3.4" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" opacity="0.65" />
      </svg>
    </span>
  );
}

function NativeIdleArt({ platform }: { platform: NativePlatform }): React.ReactElement {
  if (platform === 'android' || platform === 'ios') {
    return (
      <svg className="native-idle-svg native-idle-svg--phone" viewBox="0 0 200 260" fill="none" aria-hidden="true">
        <rect x="18" y="20" width="164" height="34" rx="10" className="flash-art-card-on" />
        <rect x="18" y="68" width="164" height="52" rx="12" className="flash-art-card" />
        <rect x="18" y="132" width="164" height="52" rx="12" className="flash-art-card" />
        <rect
          x="46"
          y="204"
          width="108"
          height="34"
          rx="17"
          className={platform === 'ios' ? 'flash-art-coral' : 'flash-art-mint'}
        />
      </svg>
    );
  }
  return (
    <svg className="native-idle-svg" viewBox="0 0 520 260" fill="none" aria-hidden="true">
      <rect x="20" y="16" width="480" height="228" rx="12" className="flash-art-shell" />
      <rect x="20" y="16" width="480" height="30" rx="12" className="flash-art-bar" />
      <rect x="38" y="62" width="136" height="162" rx="8" className="flash-art-card" />
      <rect x="188" y="62" width="294" height="74" rx="8" className="flash-art-card-on" />
      <rect x="188" y="148" width="294" height="76" rx="8" className="flash-art-screen" />
    </svg>
  );
}

/**
 * Flagship ZIPP-.NET, ZIPP-Android & experimental ZIPP-iOS showcase band.
 *
 * - `.NET & VB6` renders frameless directly inside its own transparent container
 *   (no outer background box) so the WinForms desktop window floats on the page.
 * - `Android` and `iOS` render edge-to-edge inside realistic phone hardware frames
 *   (punch-hole Android bezel & Dynamic Island iPhone bezel) beside an airy
 *   editorial controls & highlights panel — zero outer rectangular showcase box.
 */
export function NativeAppsShowcase({ autoPlay }: { autoPlay?: boolean } = {}): React.ReactElement {
  const [selectedId, setSelectedId] = useState<string>(() => {
    if (typeof window === 'undefined') return DEFAULT_ITEM.id;
    const param = new URLSearchParams(window.location.search).get('native');
    return ITEMS.find((item) => item.id === param)?.id ?? DEFAULT_ITEM.id;
  });
  const [lastByPlatform, setLastByPlatform] = useState<Partial<Record<NativePlatform, string>>>(() => ({
    dotnet: 'dotnet-budget-studio',
    android: 'android-pocket-pulse',
    ios: 'ios-focus-pulse',
  }));
  const [playing, setPlaying] = useState<boolean>(() => {
    if (autoPlay !== undefined) return autoPlay;
    if (typeof window === 'undefined' || typeof Worker === 'undefined') return false;
    const params = new URLSearchParams(window.location.search);
    return Boolean(params.get('native')) || window.location.hash === '#native-apps-showcase';
  });
  const [userStopped, setUserStopped] = useState(false);
  const [runNonce, setRunNonce] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [awaitingLicense, setAwaitingLicense] = useState(false);
  const [ready, setReady] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const sectionRef = useRef<HTMLElement | null>(null);
  const mountHostRef = useRef<HTMLDivElement | null>(null);
  const tablistRef = useRef<HTMLDivElement | null>(null);
  const mountGenRef = useRef(0);
  const handleRef = useRef<{ setTheme?: (t: 'light' | 'dark') => void } | null>(null);
  const prevDisposeRef = useRef<Promise<void>>(Promise.resolve());

  const selected = ITEMS.find((item) => item.id === selectedId) ?? DEFAULT_ITEM;
  const activePlatform = selected.platform;
  const platformItems = ITEMS.filter((item) => item.platform === activePlatform);
  const isPhone = activePlatform === 'android' || activePlatform === 'ios';
  const isDesktop = activePlatform === 'dotnet';
  const bundleUrl = `/examples/${selected.file}.softn`;
  const links = exampleLinks(bundleUrl, `/?native=${selected.id}#native-apps-showcase`);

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
      { rootMargin: '220px 0px' }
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
          appId: `softn-site-native-${selected.id}`,
          signal: ac.signal,
          theme: readDocumentTheme(),
          permissionMode: 'deny',
          nestedApps: 'allow',
          persistStorage: true,
          extensionRuntime: {
            hostKind: 'softn',
            usageMode: 'personal-noncommercial',
            requireLicenseAcceptance: false,
            allowExperimental: selected.experimental,
            showLicenseNotice: false,
            compactLicenseNotice: true,
            frameless: true,
            resourceLimits: { dispatchTimeoutMs: 20000 },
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
            setErrorMsg(err.message || 'Could not start the runtime extension container.');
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
  }, [playing, bundleUrl, selected.id, selected.file, selected.kind, selected.experimental, runNonce]);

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
    const target = ITEMS.find((item) => item.id === id);
    if (!target) return;
    setLastByPlatform((prev) => ({ ...prev, [target.platform]: target.id }));
    const same = target.id === selected.id;
    if (!same) {
      setSelectedId(target.id);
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

  const choosePlatform = (platform: NativePlatform) => {
    const remembered = lastByPlatform[platform];
    const nextItem =
      ITEMS.find((item) => item.id === remembered && item.platform === platform) ??
      ITEMS.find((item) => item.platform === platform);
    if (nextItem) chooseItem(nextItem.id);
  };

  const onPlatformKeyDown = (ev: React.KeyboardEvent<HTMLDivElement>) => {
    const target = ev.target as HTMLElement | null;
    if (!target || target.getAttribute('role') !== 'tab') return;
    const idx = PLATFORMS.findIndex((p) => p.id === activePlatform);
    if (idx === -1) return;
    let next = -1;
    if (ev.key === 'ArrowRight' || ev.key === 'ArrowDown') next = (idx + 1) % PLATFORMS.length;
    else if (ev.key === 'ArrowLeft' || ev.key === 'ArrowUp') next = (idx - 1 + PLATFORMS.length) % PLATFORMS.length;
    else if (ev.key === 'Home') next = 0;
    else if (ev.key === 'End') next = PLATFORMS.length - 1;
    if (next === -1) return;
    ev.preventDefault();
    choosePlatform(PLATFORMS[next].id);
    const tabs = tablistRef.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    tabs?.[next]?.focus();
  };

  const launchLive = () => {
    setErrorMsg(null);
    setUserStopped(false);
    setPlaying(true);
  };

  const stopLive = () => {
    setExpanded(false);
    setUserStopped(true);
    setPlaying(false);
  };

  const runtimeChipLabel =
    selected.runtimeId === 'zipp-dotnet'
      ? 'zipp-dotnet · v0.0.2'
      : selected.runtimeId === 'zipp-android'
        ? 'zipp-android · v0.0.2'
        : 'zipp-ios · v0.0.2 (exp.)';

  const statusOverlay = (
    <>
      {playing && !ready && !errorMsg && !awaitingLicense && (
        <div className="flash-overlay-msg" role="status" aria-live="polite">
          <span>{statusMsg ?? `Starting ${selected.name}…`}</span>
        </div>
      )}
      {playing && errorMsg && (
        <div className="flash-overlay-msg flash-overlay-err" role="alert">
          <strong>Runtime extension did not start</strong>
          <p>{errorMsg}</p>
          <p className="flash-err-tip">
            In local dev run <code>npm run sync:extensions</code>, or{' '}
            <a href={links.runtime}>open in SoftN Runtime</a>.
          </p>
          <div className="flash-err-actions">
            <button
              type="button"
              className="cta cta-small cta-primary"
              onClick={() => {
                setErrorMsg(null);
                setRunNonce((n) => n + 1);
              }}
            >
              Retry
            </button>
            <button type="button" className="cta cta-small" onClick={stopLive}>
              Close
            </button>
          </div>
        </div>
      )}
    </>
  );

  const idleOverlay = (
    <div className="native-idle">
      <NativeIdleArt platform={activePlatform} />
      <div className="flash-idle-cta">
        <button type="button" className="cta cta-primary" onClick={launchLive}>
          <PlayGlyph /> Launch {selected.name}
        </button>
        <span className="flash-idle-hint">
          {selected.inputFile ?? `${selected.file}.softn`} · {selected.sizeLabel} · local sandbox
        </span>
      </div>
    </div>
  );

  const licenseNote = (
    <p className="native-license-note">
      Proprietary runtime extensions (<code>LicenseRef-ZIPP-Runtime-Proprietary</code> · Website Live Pty Ltd):
      free for personal &amp; educational dev/test in SoftN; commercial deployment requires a licence via{' '}
      <a href="https://formlogic.com/" target="_blank" rel="noopener noreferrer">
        FormLogic
      </a>
      .{' '}
      <a href={RUNTIME_EXTENSIONS_GUIDE_HREF}>Licensing &amp; extensions</a>
    </p>
  );

  return (
    <section
      ref={sectionRef}
      className="band native-band"
      id="native-apps-showcase"
      aria-labelledby="native-apps-showcase-heading"
    >
      <div className="wrap">
        <div className="band-head native-band-head">
          <p className="eyebrow">Runtime extensions · ZIPP-.NET, ZIPP-Android &amp; ZIPP-iOS</p>
          <h2 className="band-title" id="native-apps-showcase-heading">
            Run desktop .NET WinForms, Android APKs &amp; iOS apps right in the browser.
          </h2>
          <p className="band-sub">
            Compiled WebAssembly runtimes isolated inside dedicated Workers and closed Shadow DOM. Switch platforms
            below to try our custom C# WinForms studio, SQLite-backed Android app, and ARM64 UIKit focus timer — zero
            plugins, zero servers.
          </p>
        </div>

        {/* Clean segmented platform bar + inline app switcher */}
        <div className="native-controls-bar">
          <div
            ref={tablistRef}
            className="native-platform-tabs"
            role="tablist"
            aria-label="Choose a native runtime platform"
            onKeyDown={onPlatformKeyDown}
          >
            {PLATFORMS.map((plat) => {
              const active = plat.id === activePlatform;
              return (
                <button
                  key={plat.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  tabIndex={active ? 0 : -1}
                  className={`native-platform-tab${active ? ' is-selected' : ''}${plat.accent === 'coral' ? ' is-coral' : ''}`}
                  onClick={() => choosePlatform(plat.id)}
                >
                  <span className="native-platform-label">{plat.label}</span>
                  <span className="native-platform-tag">{plat.tag}</span>
                </button>
              );
            })}
          </div>

          {!isPhone && platformItems.length > 1 && (
            <div className="native-app-chips" role="group" aria-label={`Choose a ${activePlatform} app`}>
              {platformItems.map((item) => {
                const isSel = item.id === selected.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-pressed={isSel}
                    className={`native-app-chip${isSel ? ' is-selected' : ''}`}
                    onClick={() => chooseItem(item.id, true)}
                  >
                    <span>{item.name}</span>
                    <span className="native-app-chip-meta">{item.sizeLabel}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Stage 1: Frameless .NET WinForms desktop container (NO outer dark box) */}
        {isDesktop && (
          <div
            className={`native-desktop-stage${expanded ? ' is-expanded' : ''}`}
            role="tabpanel"
            aria-label={`${selected.name} desktop stage`}
          >
            <div className="native-float-bar">
              <div className="native-float-id">
                <span className={`flash-status-dot${playing && ready ? ' is-live' : ''}`} aria-hidden="true" />
                <code>{selected.inputFile ?? `${selected.file}.softn`}</code>
                <span className="flash-stage-runtime">{runtimeChipLabel}</span>
              </div>
              <div className="flash-stage-tools">
                {playing ? (
                  <>
                    <button
                      type="button"
                      className="flash-tool-btn"
                      aria-pressed={expanded}
                      onClick={() => setExpanded((e) => !e)}
                    >
                      {expanded ? 'Exit full' : 'Full screen'}
                    </button>
                    <button
                      type="button"
                      className="flash-tool-btn"
                      onClick={() => {
                        setErrorMsg(null);
                        setRunNonce((n) => n + 1);
                      }}
                    >
                      Restart
                    </button>
                    <button
                      type="button"
                      className="flash-tool-btn flash-tool-btn-stop"
                      onClick={stopLive}
                    >
                      Stop
                    </button>
                  </>
                ) : (
                  <button type="button" className="cta cta-small cta-primary" onClick={launchLive}>
                    <PlayGlyph /> Launch live
                  </button>
                )}
              </div>
            </div>

            <div className="native-desktop-viewport">
              {playing ? (
                <>
                  <div ref={mountHostRef} className="native-runtime-host native-desktop-host" />
                  {statusOverlay}
                </>
              ) : (
                idleOverlay
              )}
            </div>

            {!expanded && (
              <div className="native-editorial-strip">
                <div className="native-editorial-copy">
                  <div className="native-editorial-head">
                    <span className="flash-pill flash-pill-mint">{selected.badge}</span>
                    <h3>{selected.name}</h3>
                  </div>
                  <p>{selected.tagline}</p>
                  {selected.highlights && selected.highlights.length > 0 && (
                    <ul className="native-highlights native-highlights--inline">
                      {selected.highlights.map((h) => (
                        <li key={h}>{h}</li>
                      ))}
                    </ul>
                  )}
                  <p className="flash-controls-line">
                    <span>Controls:</span> {selected.controls}
                  </p>
                  {licenseNote}
                </div>
                <div className="native-editorial-actions">
                  <a href={links.runtime} className="cta cta-small cta-primary">
                    Open in Runtime <Arrow />
                  </a>
                  <a href={bundleUrl} download={`${selected.file}.softn`} className="flash-dl-link">
                    Download .softn ({selected.sizeLabel})
                  </a>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Stage 2: Realistic Android & iOS Phone Bezel + Airy Editorial Column */}
        {isPhone && (
          <div
            className={`native-phone-layout${expanded ? ' is-expanded' : ''}`}
            role="tabpanel"
            aria-label={`${selected.name} mobile device showcase`}
          >
            {expanded && (
              <div className="native-expanded-bar">
                <div className="native-float-id">
                  <span className={`flash-status-dot${playing && ready ? ' is-live' : ''}`} aria-hidden="true" />
                  <code>{selected.inputFile ?? `${selected.file}.softn`}</code>
                  <span className="flash-stage-runtime">{runtimeChipLabel}</span>
                </div>
                <div className="flash-stage-tools">
                  <button
                    type="button"
                    className="flash-tool-btn"
                    onClick={() => {
                      setErrorMsg(null);
                      setRunNonce((n) => n + 1);
                    }}
                  >
                    Restart
                  </button>
                  <button
                    type="button"
                    className="flash-tool-btn"
                    aria-pressed={true}
                    onClick={() => setExpanded(false)}
                  >
                    Exit full
                  </button>
                </div>
              </div>
            )}

            <div className="native-phone-col">
              <div
                className={`device-phone ${activePlatform === 'ios' ? 'device-phone--ios' : 'device-phone--android'}`}
                data-platform={activePlatform}
              >
                <span className="device-hw-btn device-hw-btn--vol-up" aria-hidden="true" />
                <span className="device-hw-btn device-hw-btn--vol-down" aria-hidden="true" />
                <span className="device-hw-btn device-hw-btn--power" aria-hidden="true" />

                <div className="device-phone-glass" data-screen-tone={phoneScreenTone(selected)}>
                  <div className="device-statusbar" aria-hidden="true">
                    <span className="device-status-time">9:41</span>
                    {activePlatform === 'ios' ? (
                      <span className="device-dynamic-island">
                        <span className="device-island-lens" />
                      </span>
                    ) : (
                      <span className="device-punchhole" />
                    )}
                    <PhoneStatusIcons />
                  </div>

                  <div className="device-screen-viewport">
                    {playing ? (
                      <>
                        <div ref={mountHostRef} className="native-runtime-host native-phone-host" />
                        {statusOverlay}
                      </>
                    ) : (
                      idleOverlay
                    )}
                  </div>

                  <div className="device-home-bar" aria-hidden="true">
                    <span className="device-home-pill" />
                  </div>
                </div>
              </div>
            </div>

            {!expanded && (
              <div className="native-phone-editorial">
                <div className="native-editorial-eyebrow">
                  <span className={`flash-pill flash-pill-${selected.accent}`}>{selected.badge}</span>
                  <span className="native-file-pill">
                    <span className={`flash-status-dot${playing && ready ? ' is-live' : ''}`} aria-hidden="true" />
                    <code>{selected.inputFile ?? `${selected.file}.softn`}</code>
                  </span>
                </div>

                <h3 className="native-phone-title">{selected.name}</h3>
                <p className="native-phone-tagline">{selected.tagline}</p>

                {selected.highlights && selected.highlights.length > 0 && (
                  <ul className="native-highlights">
                    {selected.highlights.map((h) => (
                      <li key={h}>{h}</li>
                    ))}
                  </ul>
                )}

                {selected.experimental && (
                  <p className="native-exp-callout">
                    <strong>Experimental research runtime ({runtimeChipLabel}):</strong> runs only authorised,
                    unencrypted ARM64 binaries targeting our clean-room Foundation/UIKit subset — no App Store DRM
                    decryption and zero Apple SDK code.
                  </p>
                )}

                {platformItems.length > 1 && (
                  <div className="native-phone-picker">
                    <span className="native-picker-label">
                      Try another {activePlatform === 'ios' ? 'iOS' : 'Android'} app
                    </span>
                    <div className="native-app-chips" role="group" aria-label={`Choose an ${activePlatform} app`}>
                      {platformItems.map((item) => {
                        const isSel = item.id === selected.id;
                        return (
                          <button
                            key={item.id}
                            type="button"
                            aria-pressed={isSel}
                            className={`native-app-chip${isSel ? ' is-selected' : ''}${item.accent === 'coral' ? ' is-coral' : ''}`}
                            onClick={() => chooseItem(item.id, true)}
                          >
                            <span>{item.name}</span>
                            <span className="native-app-chip-meta">{item.sizeLabel}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                <p className="flash-controls-line">
                  <span>Controls:</span> {selected.controls}
                </p>

                <div className="native-phone-actions">
                  {playing ? (
                    <>
                      <button
                        type="button"
                        className="flash-tool-btn"
                        aria-pressed={expanded}
                        onClick={() => setExpanded(true)}
                      >
                        Full screen
                      </button>
                      <button
                        type="button"
                        className="flash-tool-btn"
                        onClick={() => {
                          setErrorMsg(null);
                          setRunNonce((n) => n + 1);
                        }}
                      >
                        Restart
                      </button>
                      <button
                        type="button"
                        className="flash-tool-btn flash-tool-btn-stop"
                        onClick={stopLive}
                      >
                        Stop
                      </button>
                    </>
                  ) : (
                    <button type="button" className="cta cta-small cta-primary" onClick={launchLive}>
                      <PlayGlyph /> Launch live
                    </button>
                  )}
                  <a href={links.runtime} className="cta cta-small cta-primary">
                    Open in Runtime <Arrow />
                  </a>
                  <a href={bundleUrl} download={`${selected.file}.softn`} className="flash-dl-link">
                    Download .softn ({selected.sizeLabel})
                  </a>
                </div>

                {licenseNote}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
