/* tslint:disable */
/* eslint-disable */

/**
 * Live in-memory `.softn` container archive held in WASM linear memory.
 */
export class SoftNArchive {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    binaryFilesBase64Json(): string;
    /**
     * Compile a legacy SoftN v1 `.ui` entry (along with its imported `.ui` components and
     * `.logic` scripts) into standard HTML + CSS + ES module JavaScript without React.
     * Also returns `.xdb` seed paths so the container can hydrate `softn:db` on first boot.
     */
    compileLegacyUiBundleJson(page_path?: string | null): string;
    deleteFile(path: string): boolean;
    exportZip(): Uint8Array;
    static fromFilesJson(files_json: string, app_id?: string | null): SoftNArchive;
    static fromZip(bytes: Uint8Array | number[]): SoftNArchive;
    /**
     * Return only frontend-safe text files (strips `.env`, `.htpasswd`, `.php`, `.sql`,
     * `manifest.backend.entry`, and dedicated backend folders so untrusted frontend code
     * cannot read backend source or secrets).
     */
    frontendTextFilesJson(): string;
    hasFile(path: string): boolean;
    /**
     * Prepare the entry page (or a navigated page) into a sanitized host seed + extracted scripts.
     * Automatically compiles legacy SoftN v1 `.ui` bundles into HTML + CSS + JS with zero React!
     */
    preparePageJson(page_path: string | null | undefined, policy_json: string): string;
    putTextFile(path: string, content: string): void;
    readBase64(path: string): string | undefined;
    readBytes(path: string): Uint8Array | undefined;
    readFrontendBytes(path: string): Uint8Array | undefined;
    readText(path: string): string | undefined;
    summaryJson(): string;
    textFilesJson(): string;
    validateDomOpsJson(ops_json: string, base_page: string, policy_json: string): string;
}

/**
 * Isolated container-scoped Virtual Cookie Jar.
 */
export class SoftNCookieJar {
    free(): void;
    [Symbol.dispose](): void;
    clear(): void;
    cookieHeader(path: string, now_ms: number, include_http_only: boolean): string;
    listJson(): string;
    constructor();
    setCookie(header: string, path: string, now_ms: number): void;
}

/**
 * Synchronous local XDB collection store running inside WASM linear memory.
 */
export class SoftNXdb {
    free(): void;
    [Symbol.dispose](): void;
    collectionsJson(): string;
    createJson(collection: string, data_json: string, now_ms: number): string;
    delete(id: string): boolean;
    exportSnapshotJson(): string;
    getJson(id: string): string | undefined;
    importSnapshotJson(json: string): void;
    loadXdbJson(json: string, now_ms: number): number;
    constructor();
    queryJson(collection: string): string;
    updateJson(id: string, patch_json: string, now_ms: number): string | undefined;
}

export function capabilitySchemaVersion(): number;

export function checkExternalUrlJson(url: string, policy_json: string, origin_only: boolean): string;

export function checkFrameUrlJson(url: string, policy_json: string): string;

export function compileLegacyUiJson(ui_source: string, ui_path: string): string;

/**
 * Create a `.softn` ZIP from a JSON object `{ "path": "utf8 text" | { "base64": "..." } }`.
 */
export function createZipFromJson(files_json: string): Uint8Array;

export function describeCapabilityJson(name: string): string;

export function evaluateHtaccessJson(htaccess_content: string, dir_prefix: string, req_json: string, known_files_json: string): string;

export function inspectPermissionsJson(perm_json: string): string;

export function inspectZipJson(bytes: Uint8Array | number[]): string;

export function listCapabilitiesJson(): string;

export function matchBackendTargetJson(url: string, backend_config_json: string): string | undefined;

export function mimeTypeFor(path: string): string;

export function nestedPermissionsJson(declared_json: string, outer_json: string): string;

export function resolveModuleSpecifierJson(specifier: string, importer_path: string, import_map_json: string, known_files_json: string): string;

export function resolveVfsPath(input: string, base_path: string): string | undefined;

export function runtimeVersion(): string;

export function sanitizeCssJson(css: string, policy_json: string, base_page: string): string;

export function sha256Hex(bytes: Uint8Array | number[]): string;

export function transformEsModuleJson(source: string, module_url: string): string;

export function transformJsx(source: string): string;

export function validateDomOpsJson(ops_json: string, base_page: string, policy_json: string): string;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_softnarchive_free: (a: number, b: number) => void;
    readonly __wbg_softncookiejar_free: (a: number, b: number) => void;
    readonly __wbg_softnxdb_free: (a: number, b: number) => void;
    readonly capabilitySchemaVersion: () => number;
    readonly checkExternalUrlJson: (a: number, b: number, c: number, d: number, e: number) => [number, number];
    readonly checkFrameUrlJson: (a: number, b: number, c: number, d: number) => [number, number];
    readonly compileLegacyUiJson: (a: number, b: number, c: number, d: number) => [number, number];
    readonly createZipFromJson: (a: number, b: number) => [number, number, number, number];
    readonly describeCapabilityJson: (a: number, b: number) => [number, number];
    readonly evaluateHtaccessJson: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => [number, number, number, number];
    readonly inspectPermissionsJson: (a: number, b: number) => [number, number, number, number];
    readonly inspectZipJson: (a: number, b: number) => [number, number, number, number];
    readonly listCapabilitiesJson: () => [number, number];
    readonly matchBackendTargetJson: (a: number, b: number, c: number, d: number) => [number, number, number, number];
    readonly mimeTypeFor: (a: number, b: number) => [number, number];
    readonly nestedPermissionsJson: (a: number, b: number, c: number, d: number) => [number, number, number, number];
    readonly resolveModuleSpecifierJson: (a: number, b: number, c: number, d: number, e: number, f: number, g: number, h: number) => [number, number];
    readonly resolveVfsPath: (a: number, b: number, c: number, d: number) => [number, number];
    readonly runtimeVersion: () => [number, number];
    readonly sanitizeCssJson: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number];
    readonly sha256Hex: (a: number, b: number) => [number, number];
    readonly softnarchive_binaryFilesBase64Json: (a: number) => [number, number];
    readonly softnarchive_compileLegacyUiBundleJson: (a: number, b: number, c: number) => [number, number, number, number];
    readonly softnarchive_deleteFile: (a: number, b: number, c: number) => number;
    readonly softnarchive_exportZip: (a: number) => [number, number, number, number];
    readonly softnarchive_fromFilesJson: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly softnarchive_fromZip: (a: number, b: number) => [number, number, number];
    readonly softnarchive_frontendTextFilesJson: (a: number) => [number, number];
    readonly softnarchive_hasFile: (a: number, b: number, c: number) => number;
    readonly softnarchive_preparePageJson: (a: number, b: number, c: number, d: number, e: number) => [number, number, number, number];
    readonly softnarchive_putTextFile: (a: number, b: number, c: number, d: number, e: number) => [number, number];
    readonly softnarchive_readBase64: (a: number, b: number, c: number) => [number, number];
    readonly softnarchive_readBytes: (a: number, b: number, c: number) => [number, number];
    readonly softnarchive_readFrontendBytes: (a: number, b: number, c: number) => [number, number];
    readonly softnarchive_readText: (a: number, b: number, c: number) => [number, number];
    readonly softnarchive_summaryJson: (a: number) => [number, number];
    readonly softnarchive_textFilesJson: (a: number) => [number, number];
    readonly softnarchive_validateDomOpsJson: (a: number, b: number, c: number, d: number, e: number, f: number, g: number) => [number, number, number, number];
    readonly softncookiejar_clear: (a: number) => void;
    readonly softncookiejar_cookieHeader: (a: number, b: number, c: number, d: number, e: number) => [number, number];
    readonly softncookiejar_listJson: (a: number) => [number, number];
    readonly softncookiejar_new: () => number;
    readonly softncookiejar_setCookie: (a: number, b: number, c: number, d: number, e: number, f: number) => void;
    readonly softnxdb_collectionsJson: (a: number) => [number, number];
    readonly softnxdb_createJson: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number, number, number];
    readonly softnxdb_delete: (a: number, b: number, c: number) => number;
    readonly softnxdb_exportSnapshotJson: (a: number) => [number, number];
    readonly softnxdb_getJson: (a: number, b: number, c: number) => [number, number];
    readonly softnxdb_importSnapshotJson: (a: number, b: number, c: number) => [number, number];
    readonly softnxdb_loadXdbJson: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly softnxdb_new: () => number;
    readonly softnxdb_queryJson: (a: number, b: number, c: number) => [number, number];
    readonly softnxdb_updateJson: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number, number, number];
    readonly transformEsModuleJson: (a: number, b: number, c: number, d: number) => [number, number];
    readonly transformJsx: (a: number, b: number) => [number, number];
    readonly validateDomOpsJson: (a: number, b: number, c: number, d: number, e: number, f: number) => [number, number, number, number];
    readonly __wbindgen_externrefs: WebAssembly.Table;
    readonly __wbindgen_malloc: (a: number, b: number) => number;
    readonly __wbindgen_realloc: (a: number, b: number, c: number, d: number) => number;
    readonly __wbindgen_free: (a: number, b: number, c: number) => void;
    readonly __externref_table_dealloc: (a: number) => void;
    readonly __wbindgen_start: () => void;
}

export type SyncInitInput = BufferSource | WebAssembly.Module;

/**
 * Instantiates the given `module`, which can either be bytes or
 * a precompiled `WebAssembly.Module`.
 *
 * @param {{ module: SyncInitInput }} module - Passing `SyncInitInput` directly is deprecated.
 *
 * @returns {InitOutput}
 */
export function initSync(module: { module: SyncInitInput } | SyncInitInput): InitOutput;

/**
 * If `module_or_path` is {RequestInfo} or {URL}, makes a request and
 * for everything else, calls `WebAssembly.instantiate` directly.
 *
 * @param {{ module_or_path: InitInput | Promise<InitInput> }} module_or_path - Passing `InitInput` directly is deprecated.
 *
 * @returns {Promise<InitOutput>}
 */
export default function __wbg_init (module_or_path?: { module_or_path: InitInput | Promise<InitInput> } | InitInput | Promise<InitInput>): Promise<InitOutput>;
