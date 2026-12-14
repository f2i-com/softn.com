// @vitest-environment node
import { describe, expect, it } from 'vitest';
import initWasm, { Engine, zippInstanceUsage, zippProfile } from '../wasm-zipp/zipp_wasm.js';
import { ZippWasmAdapter } from '../src/runtime/zipp-wasm-adapter';

// Uses the shipped binary via setup-wasm.ts, not a mocked Engine. Memory-page
// capacity and process RSS are high-water measurements, not live allocations.
describe('shipped ZIPP lifecycle through the Softn adapter', () => {
  it('retains long strings without keeping every intermediate fragment alive', () => {
    const engine = new Engine();
    try {
      engine.initScript(`
        var retained = [];
        function build(n) {
          var a = '', b = '';
          for (var i = 0; i < n; i++) {
            a += 'x';
            b = 'y' + b;
          }
          retained.push(a, b);
        }
        function read() { return retained.join(''); }
      `);
      const before = engine.resourceUsage().heapBytes;
      // Reading the strings can flatten them. Measure the guest heap first.
      for (let i = 0; i < 60; i++) engine.callFunction('build', [10_000]);
      const growth = engine.resourceUsage().heapBytes - before;
      // Allow collection timing to vary. v0.0.48 used over 80 MiB here.
      expect(growth).toBeLessThan(48 * 1024 * 1024);
      const pair = 'x'.repeat(10_000) + 'y'.repeat(10_000);
      expect(engine.callFunction('read', [])).toBe(pair.repeat(60));
    } finally {
      engine.dispose();
      engine.free();
    }
  });

  it('leaves a single Symbol intact when sorting in app logic', async () => {
    const adapter = await ZippWasmAdapter.create();
    try {
      await adapter.initializeScript(`
        function single() {
          const value = Symbol('only');
          return [value].sort()[0] === value && [value].toSorted()[0] === value;
        }
      `);
      expect(adapter.callFunction('single', [])).toBe(true);
    } finally {
      adapter.dispose();
    }
  });

  it('accounts for an initialized engine disposal exactly once', async () => {
    const before = zippInstanceUsage();
    const adapter = await ZippWasmAdapter.create();
    await adapter.initializeScript('var ready = true;');
    adapter.dispose();
    adapter.dispose();
    const after = zippInstanceUsage();
    expect(after.enginesCreated - before.enginesCreated).toBe(1);
    expect(after.enginesDisposed - before.enginesDisposed).toBe(1);
    expect(adapter.initialized).toBe(false);
  });

  for (const dynamic of [false, true]) {
    it(`disposes 200 working engines ${dynamic ? 'with' : 'without'} dynamic eval`, async () => {
      const { memory } = await initWasm();
      const before = zippInstanceUsage();
      const pagesBefore = memory.buffer.byteLength;
      const rssBefore = process.memoryUsage().rss;
      for (let i = 0; i < 200; i++) {
        const adapter = await ZippWasmAdapter.create();
        try {
          await adapter.initializeScript('var n = 0; function tick() { n++; return n; }');
          expect(adapter.callFunction('tick', [])).toBe(1);
          if (dynamic) expect(adapter.evalSync('n + 1')).toBe(2);
        } finally {
          adapter.dispose();
        }
      }
      const after = zippInstanceUsage();
      expect(after.enginesCreated - before.enginesCreated).toBe(200);
      expect(after.enginesDisposed - before.enginesDisposed).toBe(200);
      // B313 removed these disposed-program totals: the Program is owned.
      expect(after).not.toHaveProperty('programBytecodeBytes');
      // What the disposed engines' dynamic code came to: freed with each
      // engine and counted in the instance's running totals as it goes (the
      // `retained*` names are 0.0.29's deprecated aliases of these).
      const disposedBytes = after.disposedDynamicFunctionBytes - before.disposedDynamicFunctionBytes;
      if (dynamic) expect(disposedBytes).toBeGreaterThan(0);
      else expect(disposedBytes).toBe(0);
      console.info('ZIPP lifecycle measurement', {
        profile: JSON.parse(zippProfile()).version,
        dynamic,
        cycles: 200,
        disposedDynamicFunctionBytes: disposedBytes,
        wasmCapacityGrowthBytes: memory.buffer.byteLength - pagesBefore,
        processRssGrowthBytes: process.memoryUsage().rss - rssBefore,
      });
    });
  }
});
