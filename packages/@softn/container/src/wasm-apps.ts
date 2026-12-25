/**
 * `softn.wasm` in a web app: the WebAssembly modules it ships, run as a classic app's are
 * (@softn/core, runtime/host-calls/wasm.ts): each in a worker of its own, which reaches nothing
 * of the page, the device or the network, within the same limits of memory, time and number.
 * A chunk of its own, fetched at an app's first call.
 *
 * A module comes from the app's own files, or from bytes the app holds. An address is refused:
 * a web app fetches it first, as far as its network permission goes, and hands over the bytes.
 */
import { AppWasm } from '../../core/src/runtime/host-calls/wasm';
import type { WasmHost } from '../../core/src/runtime/wasm/wasm-host';

export const WASM_OPS = ['load', 'call', 'run', 'read', 'write', 'release', 'releaseAll'] as const;
type WasmOp = (typeof WASM_OPS)[number];

const refuseAddress = (): never => {
  throw new Error('A web app’s module is read from its own files: fetch the address first and give its bytes as { base64 }');
};

/** Fetches what starts a module, so that an installed app has it without a connection. */
export async function preloadWasmHost(): Promise<void> {
  await import('../../core/src/runtime/wasm/wasm-host');
}

export class WebAppWasm {
  private closed = false;
  private readonly host: AppWasm;

  /**
   * @param readFile One of the app's own files, as its page may read it; null where it has none.
   * @param peers The hosts of the app this one is nested in, and of the others there: one app's limits are for them all.
   */
  constructor(readFile: (path: string) => Uint8Array | null, peers?: Set<WasmHost>) {
    this.host = new AppWasm(
      { checkPermission: refuseAddress, checkNetHost: refuseAddress, disposed: () => this.closed },
      async (path) => {
        const bytes = readFile(path);
        // The archive's own copy, whichever calls use it. A part of a larger buffer is copied: handed to a worker it would take all of that along.
        return bytes && bytes.byteLength !== bytes.buffer.byteLength ? bytes.slice() : bytes;
      },
      () => undefined,
      peers
    );
  }

  async call(op: string, args: readonly unknown[]): Promise<unknown> {
    if (this.closed) return { error: 'The app has closed' };
    if (!(WASM_OPS as readonly string[]).includes(op)) return { error: `softn.wasm has no "${op}"` };
    try {
      return await this.host[op as WasmOp]({ args: args.map((arg) => String(arg ?? '')) });
    } catch (error) {
      return { error: error instanceof Error ? error.message : String(error) };
    }
  }

  dispose(): void {
    this.closed = true;
    this.host.dispose();
  }
}
