/* tslint:disable */
/* eslint-disable */

/**
 * Live in-memory `.softn` container archive held in WASM linear memory.
 */
export class SoftNArchive {
    private constructor();
    free(): void;
    [Symbol.dispose](): void;
    /**
     * Compile a legacy SoftN v1 `.ui` entry (along with its imported `.ui` components and
     * `.logic` scripts) into standard HTML + CSS + ES module JavaScript without React.
     * Also returns `.xdb` seed paths so the container can hydrate `softn:db` on first boot.
     */
    compileLegacyUiBundleJson(page_path?: string | null): string;
    static fromFilesJson(files_json: string, app_id?: string | null): SoftNArchive;
    hasFile(path: string): boolean;
    readText(path: string): string | undefined;
}

export function compileLegacyUiJson(ui_source: string, ui_path: string): string;

export function runtimeVersion(): string;

export type InitInput = RequestInfo | URL | Response | BufferSource | WebAssembly.Module;

export interface InitOutput {
    readonly memory: WebAssembly.Memory;
    readonly __wbg_softnarchive_free: (a: number, b: number) => void;
    readonly compileLegacyUiJson: (a: number, b: number, c: number, d: number) => [number, number, number, number];
    readonly runtimeVersion: () => [number, number];
    readonly softnarchive_compileLegacyUiBundleJson: (a: number, b: number, c: number) => [number, number, number, number];
    readonly softnarchive_fromFilesJson: (a: number, b: number, c: number, d: number) => [number, number, number];
    readonly softnarchive_hasFile: (a: number, b: number, c: number) => number;
    readonly softnarchive_readText: (a: number, b: number, c: number) => [number, number];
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
