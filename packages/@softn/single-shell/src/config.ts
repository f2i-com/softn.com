import { inspectDeclaration } from '@softn/bundle-format/capabilities';
import { sha256Hex } from '@softn/bundle-format/crypto';
import { responseBodyLength, trackLoad } from '@softn/core/web-host';
import type { PermissionConfig } from '@softn/core';
import type { ContainerNeeds, ContainerPart, ZippEngineTier } from '@softn/container/mount';
import { readBoundedBody } from '@softn/runtime-shell/net';
/**
 * Where the app came from, when a directory served this shell for it: the
 * endpoints the runtime reports to and stores through. Both are the same-origin
 * routes the directory API answers for the app (`/api/apps/<slug>/...`), set by
 * the server that rendered the page and never by the bundle.
 */
export interface DirectoryConfig {
  /** `POST` here once the app is up, so the directory counts the run. */
  runs?: string;
  /** The app's own server-side database, `softn.storage.*` in its scripts. */
  storage?: string;
}
export interface SingleConfig {
  version: 1;
  id: string;
  title: string;
  bundle: string;
  permissions?: string;
  loadingText: string;
  theme: 'light' | 'dark';
  sha256?: string;
  permissionMode?: 'prompt' | 'preapproved';
  directory?: DirectoryConfig;
  /**
   * A module the deployment supplies, whose default export returns the
   * backend the app's `softn.backend.call` reaches -- for an app whose
   * actions need something only the host should hold: a key, a connection,
   * a person's consent. See `loadHost` in ./host.
   *
   * Same origin, like the bundle, and set only by whoever controls this
   * configuration. That matters more here than for any other field: the
   * module runs with the page's own authority, outside the sandbox the
   * bundle runs in. The directory builds its configurations from a fixed set
   * of server-chosen fields and never sets this one, so a publisher cannot
   * reach it.
   */
  host?: string;
  /**
   * Optional same-origin URL of a remote multi-user backend host (e.g. `softn-server`
   * running the container's backend inside ZIPP `safe-sandbox`). When set on a v2 Web
   * Container deployment, `/api/*` and WebSocket traffic routes to this server instead
   * of booting an in-browser backend worker.
   */
  backendUrl?: string;
  /**
   * `app` (the default) pins the application to the viewport and lets it
   * scroll inside -- right for an app that lays out its own screen. `page`
   * lets it grow with its content and the document scroll instead -- right
   * for one that reads as a long page, which under `app` gets a second
   * scrollbar beside the document's and a header that scrolls away.
   */
  layout?: 'app' | 'page';
  /**
   * `"allow"` lets the browser fill the app's sign-in fields with the logins saved for this
   * site. For a site that is this app's alone: on one it shares with other pages or apps,
   * the app is given their logins too, and reads them. Left out, no field is filled.
   */
  savedLogins?: 'allow' | 'deny';
  /**
   * URL prefix under which this hosted app's pages live (e.g. `"/play/harborline-studio"`).
   * When set, in-app navigation syncs the browser address bar under `basePath` so reloading,
   * sharing, Back/Forward, and Right-Click -> View Source reflect the exact current page.
   */
  basePath?: string;
  /**
   * Initial virtual route inside the app to boot directly onto (e.g. `"/"`, `"/about.html"`,
   * `"/blog/sandboxed-web.html"`), injected by the server from the requested URL.
   */
  initialPath?: string;
  /**
   * Optional signed Ed25519 commercial entitlement token for proprietary ZIPP
   * runtime extensions (e.g. ZIPP-.NET, ZIPP-Flash, ZIPP-Android, ZIPP-iOS) on
   * licensed self-hosted commercial deployments.
   */
  entitlementToken?: string;
  /**
   * What the server that wrote this configuration found the app will ask the runtime for: it is
   * fetched and started beside the bundle instead of after it. The bundle's own files decide
   * what it runs on, whatever is said here.
   */
  needs?: ContainerNeeds;
}
const PAGE_ENGINES: readonly ZippEngineTier[] = ['lite', 'javascript', 'typescript', 'python'];
const BACKEND_ENGINES: readonly ZippEngineTier[] = ['javascript', 'typescript', 'python', 'php', 'rust'];
const PARTS: readonly ContainerPart[] = ['extras', 'legacy', 'webgl', 'three', 'webgpu', 'idb', 'jsx', 'react', 'vendors'];
/** Only what this shell knows is taken: a hint it does not know costs the app nothing but the hint. */
function parseNeeds(value: unknown): ContainerNeeds | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Invalid configuration');
  const n = value as Record<string, unknown>;
  const engine = PAGE_ENGINES.find((tier) => tier === n.engine);
  const backend = BACKEND_ENGINES.find((tier) => tier === n.backend);
  const parts = Array.isArray(n.parts) ? PARTS.filter((part) => (n.parts as unknown[]).includes(part)) : [];
  return {
    ...(engine ? { engine } : {}),
    ...(backend ? { backend } : {}),
    ...(n.sqlite === true ? { sqlite: true } : {}),
    ...(parts.length > 0 ? { parts } : {}),
  };
}
export function localUrl(value: unknown, base: string): string {
  if (typeof value !== 'string' || !value.trim() || value.length > 2048)
    throw Error('Invalid file location');
  const url = new URL(value, base),
    origin = new URL(base);
  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.origin !== origin.origin ||
    url.username ||
    url.password ||
    url.hash
  )
    throw Error('Files must be on the same origin');
  return url.href;
}
function parseDirectory(value: unknown, base: string): DirectoryConfig | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw Error('Invalid directory configuration');
  const d = value as Record<string, unknown>;
  if (Object.keys(d).some((k) => k !== 'runs' && k !== 'storage'))
    throw Error('Invalid directory configuration');
  return {
    runs: d.runs === undefined ? undefined : localUrl(d.runs, base),
    storage: d.storage === undefined ? undefined : localUrl(d.storage, base),
  };
}
export function parseConfig(input: unknown, base: string): SingleConfig {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw Error('Invalid configuration');
  const c = input as Record<string, unknown>;
  const keys = [
    'version',
    'id',
    'title',
    'bundle',
    'permissions',
    'loadingText',
    'theme',
    'sha256',
    'permissionMode',
    'directory',
    'host',
    'backendUrl',
    'layout',
    'savedLogins',
    'basePath',
    'initialPath',
    'entitlementToken',
    'needs',
  ];
  if (
    Object.keys(c).some((k) => !keys.includes(k)) ||
    c.version !== 1 ||
    typeof c.id !== 'string' ||
    !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(c.id)
  )
    throw Error('Invalid configuration');
  if (typeof c.title !== 'string' || !c.title.trim() || c.title.length > 120)
    throw Error('Invalid application title');
  if (
    c.loadingText !== undefined &&
    (typeof c.loadingText !== 'string' || c.loadingText.length > 160)
  )
    throw Error('Invalid loading text');
  if (c.theme !== undefined && c.theme !== 'light' && c.theme !== 'dark')
    throw Error('Invalid theme');
  if (c.sha256 !== undefined && (typeof c.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(c.sha256)))
    throw Error('Invalid digest');
  if (c.permissionMode !== undefined && c.permissionMode !== 'prompt' && c.permissionMode !== 'preapproved')
    throw Error('Invalid permission mode');
  if (c.permissionMode === 'preapproved' && !c.sha256)
    throw Error('Preapproved deployments require a pinned bundle digest');
  if (c.layout !== undefined && c.layout !== 'app' && c.layout !== 'page')
    throw Error('Invalid layout');
  if (c.savedLogins !== undefined && c.savedLogins !== 'allow' && c.savedLogins !== 'deny')
    throw Error('Invalid saved logins setting');
  let basePath: string | undefined;
  if (c.basePath !== undefined) {
    if (
      typeof c.basePath !== 'string' ||
      c.basePath.length === 0 ||
      c.basePath.length > 256 ||
      !c.basePath.startsWith('/') ||
      c.basePath.startsWith('//') ||
      // eslint-disable-next-line no-control-regex
      /[\\?#\x00-\x1f\x7f]/.test(c.basePath) ||
      /(?:^|\/)\.\.?(?:\/|$)/.test(c.basePath)
    ) {
      throw Error('Invalid base path');
    }
    basePath = c.basePath.length > 1 ? c.basePath.replace(/\/+$/, '') : '/';
  }
  let initialPath: string | undefined;
  if (c.initialPath !== undefined) {
    if (
      typeof c.initialPath !== 'string' ||
      c.initialPath.length === 0 ||
      c.initialPath.length > 512 ||
      !c.initialPath.startsWith('/') ||
      c.initialPath.startsWith('//') ||
      // eslint-disable-next-line no-control-regex
      /[\\\x00-\x1f\x7f]/.test(c.initialPath) ||
      /(?:^|\/)\.\.(?:\/|$)/.test(c.initialPath.split(/[?#]/)[0])
    ) {
      throw Error('Invalid initial path');
    }
    initialPath = c.initialPath;
  }
  let entitlementToken: string | undefined;
  if (c.entitlementToken !== undefined) {
    const isValidEnvelope = (obj: unknown): obj is Record<string, unknown> => {
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return false;
      const rec = obj as Record<string, unknown>;
      return (
        rec.tokenVersion === 1 &&
        rec.algorithm === 'Ed25519' &&
        typeof rec.keyId === 'string' &&
        rec.keyId.trim().length > 0 &&
        typeof rec.payloadBase64Url === 'string' &&
        rec.payloadBase64Url.length > 0 &&
        typeof rec.signature === 'string' &&
        rec.signature.length > 0
      );
    };
    if (typeof c.entitlementToken === 'object' && c.entitlementToken !== null && !Array.isArray(c.entitlementToken)) {
      if (!isValidEnvelope(c.entitlementToken)) {
        throw Error('Invalid entitlement token');
      }
      const serialized = JSON.stringify(c.entitlementToken);
      if (!serialized || serialized.length > 16384) {
        throw Error('Invalid entitlement token');
      }
      entitlementToken = serialized;
    } else if (typeof c.entitlementToken === 'string') {
      const trimmed = c.entitlementToken.trim();
      if (!trimmed || trimmed.length > 16384) {
        throw Error('Invalid entitlement token');
      }
      if (trimmed.startsWith('{')) {
        // Accept JSON-encoded EntitlementTokenEnvelope (compact or formatted with spaces/newlines),
        // rejecting non-whitespace ASCII control characters and re-serializing compactly.
        // eslint-disable-next-line no-control-regex
        if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(trimmed)) {
          throw Error('Invalid entitlement token');
        }
        let parsed: unknown;
        try {
          parsed = JSON.parse(trimmed);
        } catch {
          throw Error('Invalid entitlement token');
        }
        if (!isValidEnvelope(parsed)) {
          throw Error('Invalid entitlement token');
        }
        const compact = JSON.stringify(parsed);
        if (compact.length > 16384) {
          throw Error('Invalid entitlement token');
        }
        entitlementToken = compact;
      } else {
        // eslint-disable-next-line no-control-regex
        if (/[\x00-\x1f\x7f\s]/.test(trimmed)) {
          throw Error('Invalid entitlement token');
        }
        entitlementToken = trimmed;
      }
    } else {
      throw Error('Invalid entitlement token');
    }
  }
  return {
    version: 1,
    id: c.id,
    title: c.title,
    bundle: localUrl(c.bundle, base),
    permissions: c.permissions === undefined ? undefined : localUrl(c.permissions, base),
    loadingText: (c.loadingText as string) ?? 'Loading…',
    theme: (c.theme as 'light' | 'dark') ?? 'dark',
    sha256: c.sha256 as string | undefined,
    permissionMode: (c.permissionMode as SingleConfig['permissionMode']) ?? 'prompt',
    directory: parseDirectory(c.directory, base),
    host: c.host === undefined ? undefined : localUrl(c.host, base),
    backendUrl: c.backendUrl === undefined ? undefined : localUrl(c.backendUrl, base),
    layout: (c.layout as SingleConfig['layout']) ?? 'app',
    savedLogins: (c.savedLogins as SingleConfig['savedLogins']) ?? 'deny',
    ...(basePath !== undefined ? { basePath } : {}),
    ...(initialPath !== undefined ? { initialPath } : {}),
    ...(entitlementToken !== undefined ? { entitlementToken } : {}),
    ...(c.needs !== undefined ? { needs: parseNeeds(c.needs) } : {}),
  };
}
export function parsePermissions(value: unknown): PermissionConfig {
  const report = inspectDeclaration(value);
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    !('permissions' in value) ||
    !value.permissions ||
    typeof value.permissions !== 'object' ||
    Array.isArray(value.permissions) ||
    report.unknown.length ||
    report.malformed.length
  )
    throw Error('Invalid permission declaration');
  return value as PermissionConfig;
}
export async function fetchBytes(
  url: string,
  signal: AbortSignal,
  limit: number,
  // `no-store` for a file an operator may replace in place under the same
  // name. A directory hands out version-addressed bundles whose bytes never
  // change and whose digest the config pins, so those may use the browser's
  // cache: a second visit inside the server's max-age makes no request at all.
  cache: RequestCache = 'no-store',
  // Told whenever something arrives, the answer and then each piece of the
  // body: what a stall deadline is reset by (see stall.ts).
  progress?: () => void,
  // The app's bundle, named for the loading screen's progress (core's
  // load-progress); the small files are not.
  download?: { id: string; name?: string }
): Promise<Uint8Array> {
  const response = await fetch(url, {
    signal,
    credentials: 'same-origin',
    cache,
    redirect: 'error',
  });
  progress?.();
  if (!response.ok) {
    if (response.status === 401 || response.status === 403) {
      throw Error(`Session or access check failed (HTTP ${response.status}). Reload to try again.`);
    }
    throw Error(`Required file could not be loaded (HTTP ${response.status})`);
  }
  const counted = download
    ? trackLoad(download.id, 'bundle', { name: download.name, total: responseBodyLength(response) })
    : undefined;
  // The bound is held against the declared length and then the bytes that
  // arrive (runtime-shell's readBoundedBody, which every host reads with).
  let bytes: Uint8Array | null;
  try {
    bytes = await readBoundedBody(response, limit, {
      onChunk: (size) => {
        progress?.();
        counted?.advance(size);
      },
    });
  } catch (error) {
    counted?.fail();
    throw error;
  }
  if (bytes === null) {
    counted?.fail();
    throw Error('File exceeds size limit');
  }
  counted?.finish();
  return bytes;
}
/**
 * SHA-256, hex. Not crypto.subtle directly: a browser withholds it from a
 * page outside a secure context (a site on plain HTTP at an intranet
 * address), and there no app could open.
 */
export function digest(bytes: Uint8Array): Promise<string> {
  return sha256Hex(bytes);
}
