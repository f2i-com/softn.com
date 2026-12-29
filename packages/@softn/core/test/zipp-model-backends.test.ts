// @vitest-environment node
/**
 * Which backend a local model opens on, with how much context, and what a
 * GPU that refuses it leads to. Node has no GPU, so the ones here are the
 * plain JavaScript runtime under a GPU's name, refusing what the test says.
 */
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

interface Fake { missing?: boolean; refuses?: (context: number) => Error | null }
const gpus: Record<string, Fake> = {};
const asked: string[] = [];

vi.mock('../src/runtime/models/zipp-vendor', async (original) => {
  const real = await original<typeof import('../src/runtime/models/zipp-vendor')>();
  type Prepared = { nodes: Array<{ carry?: string; shape: number[] }> };
  return {
    ...real,
    zippCompute: {
      async createRuntime(options: { backend: string; limits: Record<string, number> }) {
        const fake = gpus[options.backend];
        if (!fake) {
          if (options.backend.startsWith('webg')) throw new Error(`Requested backend unavailable: ${options.backend}`);
          asked.push(options.backend);
          return real.zippCompute.createRuntime(options);
        }
        if (fake.missing) throw new Error(`Requested backend unavailable: ${options.backend}`);
        const runtime = await real.zippCompute.createRuntime({ ...options, backend: 'cpu-js' }) as unknown as {
          info(): object; prepare(program: Prepared, how: object): Promise<unknown>;
        };
        const { info, prepare } = runtime;
        runtime.info = () => ({ ...info.call(runtime), backend: options.backend });
        runtime.prepare = async (program, how) => {
          const cache = program.nodes.find((node) => node.carry !== undefined)!;
          const context = Math.max(...cache.shape);
          asked.push(`${options.backend} ${context}`);
          const refusal = fake.refuses?.(context);
          if (refusal) throw refusal;
          return prepare.call(runtime, program, how);
        };
        return runtime;
      },
    },
  };
});

import { ZippModelRunner, type OpenOptions, type RunnerDeps } from '../src/runtime/models/zipp-model-runner';
import { TINY, tinyQwen3 } from './helpers/tiny-gguf';
import { modelDeps } from './helpers/zipp-model-deps';

let deps: RunnerDeps;
beforeAll(async () => { deps = await modelDeps(); });
afterEach(() => { for (const name of Object.keys(gpus)) delete gpus[name]; asked.length = 0; });

const model = () => new Blob([tinyQwen3({ shape: { ...TINY, context: 4096 } }).bytes as BlobPart]);
const hello = [{ role: 'user', content: 'the theory of the other one' }];
const outOfMemory = (above: number) => (context: number) => (context > above ? new Error('Out of memory') : null);

async function opened(options: OpenOptions) {
  const runner = await ZippModelRunner.open(model(), deps, options);
  try {
    const { text, backend } = await runner.generate(hello, { temperature: 0, maxNewTokens: 6 });
    return { context: runner.info.context, backend, text };
  } finally {
    runner.dispose();
  }
}

describe('the backend a model opens on', () => {
  it('is the first this device has: WebGPU, WebGL2, then the compiled kernels', async () => {
    const cpu = await opened({ context: 512 });
    expect(cpu).toMatchObject({ backend: 'wasm', context: 512 });
    gpus.webgl2 = {};
    expect(await opened({ context: 512 })).toEqual({ ...cpu, backend: 'webgl2' });
    gpus.webgpu = {};
    expect(await opened({ context: 512 })).toEqual({ ...cpu, backend: 'webgpu' });
    gpus.webgpu = { missing: true };
    expect(await opened({ context: 512 })).toEqual({ ...cpu, backend: 'webgl2' });
  });

  it('keeps a GPU that has no memory for the caches asked for, with half of them', async () => {
    gpus.webgpu = { refuses: outOfMemory(1024) };
    expect(await opened({ context: 4096 })).toMatchObject({ backend: 'webgpu', context: 1024 });
    expect(asked.slice(0, 3)).toEqual(['webgpu 4096', 'webgpu 2048', 'webgpu 1024']);
    // By name too: less context is an answer, another backend is not.
    expect(await opened({ backend: 'webgpu', context: 2048 })).toMatchObject({ backend: 'webgpu', context: 1024 });
  });

  it('goes to the compiled kernels, with all the context, when the GPU refuses even that, unless it was asked for by name', async () => {
    gpus.webgpu = { refuses: outOfMemory(0) };
    expect(await opened({ context: 2048 })).toMatchObject({ backend: 'wasm', context: 2048 });
    expect(asked).toEqual(['webgpu 2048', 'webgpu 1024', 'wasm']);
    await expect(opened({ backend: 'webgpu', context: 2048 })).rejects.toThrow('Out of memory');
  });

  it('goes to the compiled kernels when the GPU is gone by the second time it is asked', async () => {
    gpus.webgpu = { refuses: () => { gpus.webgpu.missing = true; return new Error('WebGPU device is unavailable: lost'); } };
    expect(await opened({ context: 2048 })).toMatchObject({ backend: 'wasm', context: 2048 });
  });
});
