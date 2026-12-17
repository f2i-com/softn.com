import { mountSoftNContainer, SoftNContainerError, type SoftNContainerHandle } from '@softn/container/mount';
import { manifestRunsInContainer } from '@softn/bundle-format/engine';
import { containerRuntimeUrl } from '@softn/runtime-shell/singleContainerHost';
import type { Capability } from '@softn/bundle-format/capabilities';
import { declaredThemeMode } from './appTheme';
import { createBackendQueue, BACKEND_UNREADABLE } from './backendQueue';
import {
  buildContainerSource,
  createBinaryAppOfferHandler,
  createPortBackendTransport,
  FRAME_EMBEDS,
  frameBackendCall,
  grantedContainerCapabilities,
  isContainerBundle,
  type ContainerBackendTransport,
} from './containerBridge';
import { normalizeHost, outsideAddress } from './links';
import { readPlace, writePlace } from './place';
import { grantedPermissions } from './permissions';
import { installAppStorage, STORAGE_LIMITS, STORAGE_PROTOCOL, storageLimits } from './storage';
import zippSource from '../../../packages/@softn/core/wasm-zipp/SOURCE.json';

const target = document.getElementById('root')!;
let port: MessagePort | undefined;
let container: SoftNContainerHandle | undefined;
let hostBackend: ContainerBackendTransport | undefined;
let narrator: ReturnType<typeof import('./narratorHost').narratorHost> | undefined;
let store: ReturnType<typeof installAppStorage> | undefined;
let closed = false;
const mountAbort = new AbortController();
const post = (message: unknown) => port?.postMessage(message);
const calls = createBackendQueue({ post, maxInFlight: 4, maxQueued: 32, timeoutMs: 35_000 });
const saves = createBackendQueue({ post, maxInFlight: 1, maxQueued: STORAGE_LIMITS.outstanding,
  timeoutMs: STORAGE_LIMITS.deadline, firstId: 1_000_000_000 });

function close() {
  if (closed) return;
  closed = true;
  mountAbort.abort();
  narrator?.dispose();
  container?.dispose();
  container = undefined;
  hostBackend?.dispose();
  hostBackend = undefined;
  store?.dispose();
  calls.dispose(BACKEND_UNREADABLE);
  saves.dispose(BACKEND_UNREADABLE);
  port?.close();
}
window.addEventListener('pagehide', event => { if (!event.persisted) close(); });

window.addEventListener('message', async event => {
  if (closed || port || event.source !== parent || event.data?.type !== 'formlogic:init' || !event.ports[0]) return;
  const data = event.data;
  port = event.ports[0];
  let shown = false;
  let pendingNavigate: string | null = null;
  let pendingPlace: string | null = null;
  let lastPostedPlace: string | null = null;
  const emitPlace = (place: string) => {
    if (closed) return;
    if (!shown) {
      pendingPlace = place;
      return;
    }
    if (place === lastPostedPlace) return;
    lastPostedPlace = place;
    post({ type: 'place', place });
  };
  const navigateToPlace = (raw: string) => {
    const parsed = readPlace(raw);
    if (!parsed || !container) return;
    const basePage = parsed.file ?? container.manifest.main;
    const targetUrl = parsed.section
      ? `${basePage.startsWith('/') ? basePage : `/${basePage}`}#${encodeURIComponent(parsed.section)}`
      : basePage;
    void container.navigate(targetUrl).catch(() => {});
  };
  port.onmessage = ({ data }) => {
    if (data?.type === 'formlogic:dispose') { close(); return; }
    if (data?.type === 'formlogic:update') {
      if (!closed) post({ type: 'updated', id: data.id, outcome: 'reopen' });
      return;
    }
    if (data?.type === 'formlogic:navigate' && typeof (data.to ?? data.place) === 'string') {
      const targetStr = String(data.to ?? data.place);
      if (container) navigateToPlace(targetStr);
      else pendingNavigate = targetStr;
      return;
    }
    // Only settle in-flight backend/storage calls for untyped reply packets (never for typed
    // parent control messages that happen to carry a numeric `id`).
    if (data?.type !== undefined) return;
    if (!calls.settle(data?.id, data?.result)) saves.settle(data?.id, data?.result);
  };
  port.onmessageerror = () => { calls.failInFlight(BACKEND_UNREADABLE); saves.failInFlight(BACKEND_UNREADABLE); };
  try {
    if (self.origin !== 'null' || parent === window || !data.native || data.engine !== 'web-container') {
      throw new Error('Open this app from its sandboxed FormLogic frame.');
    }
    const clientEntries = new Map<string, string>();
    for (const [path, content] of Object.entries(data.client ?? {})) {
      if (typeof content === 'string') clientEntries.set(path, content);
    }
    const manifestJson = clientEntries.get('manifest.json');
    const parsedManifest = manifestJson ? JSON.parse(manifestJson.replace(/^\uFEFF/, '')) : null;
    const runsInContainer = parsedManifest
      ? manifestRunsInContainer(parsedManifest) || isContainerBundle(parsedManifest, clientEntries)
      : isContainerBundle(null, clientEntries);
    if (!runsInContainer) throw new Error('This project requires the classic SoftN renderer.');
    // Every file under its own path: the media and the archives the app's page nests among them.
    const source = buildContainerSource(clientEntries, data.assets, {
      allowLocalBackend: data.containerBackend !== 'host',
      manifest: parsedManifest,
    });
    const lane = data.storageLane === true ? saves : calls;
    store = installAppStorage(data.storage ?? {}, (input, lifecycle) => lane.call('nativeStorage', input, lifecycle),
      { acknowledged: data.storageProtocol === STORAGE_PROTOCOL, limits: storageLimits(data.storageLimits) });
    const runtimeUrl = containerRuntimeUrl();
    let ownHost = '';
    try { ownHost = normalizeHost(new URL(runtimeUrl).hostname); } catch { ownHost = ''; }
    let full: Promise<WebAssembly.Module> | undefined;
    const fullEngine = () => full ??= calls.call('containerEngine', { sha256: zippSource.sha256 }).then(async answer => {
      if (closed) throw new Error('App closed.');
      const reply = answer as { result?: ArrayBuffer; error?: string };
      if (!(reply?.result instanceof ArrayBuffer)) throw new Error(String(reply?.error || 'The full app engine is unavailable.'));
      const compiled = await WebAssembly.compile(reply.result);
      if (closed) throw new Error('App closed.');
      return compiled;
    }).catch(err => {
      full = undefined;
      throw err;
    });
    const pythonEngine = () => {
      if (data.python !== true) throw new Error('Python is unavailable under the host’s selected engine.');
      return fullEngine();
    };
    const permissions = grantedPermissions(data.permissions);
    const grantedCaps = grantedContainerCapabilities(permissions) as Capability[];
    const allowFiles = permissions.permissions.files?.enabled === true;
    // When FormLogic hosts the container's embedded backend (PHP/Rust/Python/JS/TS + SQLite)
    // multi-user on its server, route all backend HTTP traffic over the authenticated MessagePort.
    hostBackend = data.containerBackend === 'host'
      ? createPortBackendTransport((action, input) => calls.call(action, input))
      : undefined;
    type ErrorPacket = {
      phase: 'load' | 'runtime';
      reason: string;
      file?: string;
      line?: number;
      column?: number;
      snippet?: string;
      stack?: string;
    };
    const bootErrors: ErrorPacket[] = [];
    const buildErrorPacket = (error: unknown, phase: 'load' | 'runtime'): ErrorPacket => {
      const reason = (error instanceof Error ? error.message : String(error)).slice(0, 600);
      if (error instanceof SoftNContainerError) {
        return {
          phase,
          reason,
          ...(error.file ? { file: error.file } : {}),
          ...(error.line !== undefined ? { line: error.line } : {}),
          ...(error.column !== undefined ? { column: error.column } : {}),
          ...(error.snippet ? { snippet: error.snippet.slice(0, 1200) } : {}),
          ...(error.guestStack ? { stack: error.guestStack.slice(0, 2000) } : {}),
        };
      }
      const stack = error instanceof Error && typeof error.stack === 'string' ? error.stack.slice(0, 2000) : undefined;
      return { phase, reason, ...(stack ? { stack } : {}) };
    };
    const initialPlace = readPlace(data.place);
    const validPlaceFile =
      initialPlace?.file &&
      /\.html?$/i.test(initialPlace.file) &&
      Object.prototype.hasOwnProperty.call(source, initialPlace.file)
        ? initialPlace.file
        : null;
    let initialMainFile: string | null = null;
    let pendingInitialSection = initialPlace?.section && (initialPlace.file === null || validPlaceFile !== null) ? initialPlace.section : null;
    const rawExt =
      data && typeof (data as { extensionRuntime?: unknown }).extensionRuntime === 'object' && (data as { extensionRuntime?: unknown }).extensionRuntime !== null
        ? ((data as { extensionRuntime: Record<string, unknown> }).extensionRuntime)
        : null;
    const runtimeOrigin = (() => {
      try {
        return new URL(runtimeUrl).origin;
      } catch {
        return undefined;
      }
    })();
    const resolvedUsageMode: import('@softn/container').ExtensionUsageMode =
      rawExt?.usageMode === 'personal-noncommercial' ||
      rawExt?.usageMode === 'educational' ||
      rawExt?.usageMode === 'commercial-evaluation' ||
      rawExt?.usageMode === 'commercial-dev' ||
      rawExt?.usageMode === 'commercial-production'
        ? rawExt.usageMode
        : 'commercial-production';
    const formlogicExtensionRuntime: import('@softn/container').ExtensionHostOptions = {
      hostKind: 'formlogic',
      usageMode: resolvedUsageMode,
      ...(typeof rawExt?.allowedOrigin === 'string' && rawExt.allowedOrigin
        ? { allowedOrigin: rawExt.allowedOrigin }
        : runtimeOrigin && runtimeOrigin !== 'null'
          ? { allowedOrigin: runtimeOrigin }
          : {}),
      ...(typeof rawExt?.hostname === 'string' && rawExt.hostname ? { hostname: rawExt.hostname } : ownHost ? { hostname: ownHost } : {}),
      ...(() => {
        if (typeof rawExt?.catalogueUrl !== 'string' || !rawExt.catalogueUrl) return {};
        try {
          const parsedCat = new URL(rawExt.catalogueUrl, runtimeUrl);
          const basePrefix = new URL('./', runtimeUrl).href;
          const docBase = new URL('./', document.baseURI).href;
          const siblingExtPrefix = new URL('../extensions/', docBase).href;
          if (
            parsedCat.origin === runtimeOrigin &&
            (parsedCat.href.startsWith(basePrefix) || parsedCat.href.startsWith(siblingExtPrefix))
          ) {
            return { catalogueUrl: parsedCat.href };
          }
        } catch {
          // ignore invalid or out-of-policy catalogueUrl
        }
        return {};
      })(),
      ...(rawExt?.entitlementToken !== undefined
        ? { entitlementToken: rawExt.entitlementToken as import('@softn/container').ExtensionHostOptions['entitlementToken'] }
        : {}),
      ...(Array.isArray(rawExt?.trustedEntitlementKeys)
        ? { trustedEntitlementKeys: rawExt.trustedEntitlementKeys as import('@softn/container').ExtensionHostOptions['trustedEntitlementKeys'] }
        : {}),
      ...(Array.isArray(rawExt?.revokedKeyIds)
        ? { revokedKeyIds: rawExt.revokedKeyIds.filter((k): k is string => typeof k === 'string') }
        : {}),
      ...(typeof rawExt?.expectedIssuer === 'string' && rawExt.expectedIssuer ? { expectedIssuer: rawExt.expectedIssuer } : {}),
      ...(typeof rawExt?.offline === 'boolean' ? { offline: rawExt.offline } : {}),
      ...(typeof rawExt?.allowExperimental === 'boolean' ? { allowExperimental: rawExt.allowExperimental } : {}),
      ...(typeof rawExt?.tenantId === 'string' ? { tenantId: rawExt.tenantId } : {}),
      ...(typeof rawExt?.userId === 'string' ? { userId: rawExt.userId } : {}),
      ...(Array.isArray(rawExt?.hostAllowedCapabilities)
        ? { hostAllowedCapabilities: rawExt.hostAllowedCapabilities.filter((c): c is string => typeof c === 'string') }
        : {}),
      ...(typeof rawExt?.showLicenseNotice === 'boolean' ? { showLicenseNotice: rawExt.showLicenseNotice } : {}),
      ...(typeof rawExt?.requireLicenseAcceptance === 'boolean' ? { requireLicenseAcceptance: rawExt.requireLicenseAcceptance } : {}),
      ...(typeof rawExt?.preAcceptedLicense === 'boolean' ? { preAcceptedLicense: rawExt.preAcceptedLicense } : {}),
    };
    if (data.narratorHost === 1) {
      const { narratorHost } = await import('./narratorHost');
      if (closed) return;
      narrator = narratorHost(calls, () => container, runtimeUrl, fullEngine);
    }
    const backendCall = frameBackendCall((action, input) => calls.call(action, input), {
      allowOfferBundle: false,
      allowOfferStatus: permissions.permissions?.['app-deploy']?.enabled === true,
    });
    container = await mountSoftNContainer(target, {
      source, signal: mountAbort.signal, appId: data.appId, runtimeUrl, storage: store.storage,
      hostName: 'formlogic',
      extensionRuntime: formlogicExtensionRuntime,
      // No frames of other sites here, and the app's own nested apps & dynamic previews as anywhere (containerBridge.ts).
      ...FRAME_EMBEDS,
      ...(hostBackend ? { backendTransport: hostBackend } : {}),
      onOfferApp: createBinaryAppOfferHandler((action, input) => calls.call(action, input)),
      initialPage: validPlaceFile ?? undefined,
      ...(pendingInitialSection
        ? {
            initialPath: `/${validPlaceFile ?? ''}${pendingInitialSection ? `#${encodeURIComponent(pendingInitialSection)}` : ''}`,
          }
        : {}),
      onPageChange: (page, manifest) => {
        initialMainFile = manifest.main;
        const section = pendingInitialSection;
        pendingInitialSection = null;
        emitPlace(writePlace({ file: page === manifest.main ? null : page, section }));
      },
      onRouteChange: (urlPath) => {
        try {
          const parsed = new URL(urlPath || '/', 'https://app.softn.local/');
          const rawFile = parsed.pathname.replace(/^\/+/, '');
          const file = !rawFile || rawFile === initialMainFile || /^index\.html?$/i.test(rawFile) ? null : rawFile;
          const rawHash = parsed.hash.replace(/^#/, '');
          const section = rawHash ? decodeURIComponent(rawHash) : null;
          emitPlace(writePlace({ file, section }));
        } catch {
          // Ignore malformed virtual routes
        }
      },
      onExternalLink: href => {
        if (closed || !shown) return;
        const clean = outsideAddress(href);
        if (!clean) return;
        try {
          if (ownHost && normalizeHost(new URL(clean).hostname) === ownHost) return;
        } catch {
          return;
        }
        post({ type: 'link', href: clean });
      },
      engineWasm: { javascript: fullEngine, python: pythonEngine, 'python-torch': pythonEngine },
      hostThree: () => import('three'),
      hostGltfLoader: () => import('three/examples/jsm/loaders/GLTFLoader.js'),
      permissionMode: 'deny', permissionsOverride: permissions,
      initialGrantedCapabilities: grantedCaps, downloads: allowFiles ? 'ask' : 'deny',
      theme: (() => {
        const declared = declaredThemeMode(parsedManifest) ?? (parsedManifest && typeof parsedManifest === 'object' ? (parsedManifest as { theme?: unknown }).theme : undefined);
        if (declared === 'light' || declared === 'dark') return declared;
        return data.dark === true ? 'dark' : 'light';
      })(),
      // Uploads, the app's own routes and FormLogic's page calls (wallet, listening).
      // Direct `formlogicOfferBundle` offers are blocked here so every deployment goes through
      // `@softn/container`'s `onOfferApp` path (enforcing `app-deploy`, ZIP validation, and real SHA-256).
      backendCall: (action, input) => narrator && action.startsWith('narrator')
        ? narrator.call(action, input) : backendCall(action, input),
      onStatus: (status) => {
        if (!closed && status.phase === 'awaiting-license') {
          post({
            type: 'status',
            phase: status.phase,
            message: status.message,
            percent: status.percent,
            detail: status.detail,
          });
        }
      },
      onConsole: (level, text) => {
        const safeText = String(text).slice(0, 1200);
        try {
          if (level === 'error') console.error('[SoftN App]', safeText);
          else if (level === 'warn') console.warn('[SoftN App]', safeText);
          // eslint-disable-next-line no-console
          else console.debug('[SoftN App]', safeText);
        } catch { /* ignore */ }
        if (!closed) {
          post({ type: 'console', level, text: safeText });
          if (level === 'error' && safeText.startsWith('[backend]')) {
            const packet: ErrorPacket = { phase: 'runtime', reason: safeText.slice(0, 600) };
            if (shown) post({ type: 'error', ...packet });
            else if (bootErrors.length < 8) bootErrors.push(packet);
          }
        }
      },
      onError: error => {
        const packet = buildErrorPacket(error, 'runtime');
        if (shown) post({ type: 'error', ...packet });
        else if (bootErrors.length < 8) bootErrors.push(packet);
      },
    });
    if (closed) { container.dispose(); return; }
    narrator?.mounted();
    shown = true;
    post({ type: 'shown' });
    if (pendingPlace !== null) {
      const queuedPlace = pendingPlace;
      pendingPlace = null;
      emitPlace(queuedPlace);
    }
    if (pendingNavigate !== null) {
      const queuedNav = pendingNavigate;
      pendingNavigate = null;
      navigateToPlace(queuedNav);
    }
    for (const packet of bootErrors) {
      post({ type: 'error', ...packet });
    }
  } catch (error) {
    if (closed) return;
    const reason = error instanceof Error ? error.message.slice(0, 600) : 'The web app could not be opened.';
    target.textContent = reason;
    const extra = error instanceof SoftNContainerError
      ? {
          ...(error.file ? { file: error.file } : {}),
          ...(error.line !== undefined ? { line: error.line } : {}),
          ...(error.column !== undefined ? { column: error.column } : {}),
          ...(error.snippet ? { snippet: error.snippet.slice(0, 1200) } : {}),
          ...(error.guestStack ? { stack: error.guestStack.slice(0, 2000) } : {}),
        }
      : {};
    post({ type: 'error', phase: 'load', reason, ...extra });
  }
});

parent.postMessage({ type: 'formlogic:ready', nativeProtocol: 1, webContainer: 1, narratorHost: 1, containerBackend: 1, places: 1, navigate: 1, links: 1, shown: 1, mediaBytes: 1, binaryAppOffer: 1, dynamicPreview: 1, storageProtocol: STORAGE_PROTOCOL }, '*');
