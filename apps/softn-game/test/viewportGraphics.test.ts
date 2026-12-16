import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRenderer, disposeGameRenderer } from '@softn/game';
import { initialProfile, retryProfile, startViewport, type Failure } from '../src/viewportGraphics';

vi.mock('@softn/game', () => ({
  createRenderer: vi.fn(() => ({ shadowMap: { enabled: true } })),
  disposeGameRenderer: vi.fn(),
}));

function surface() {
  const release = vi.fn();
  const context = { isContextLost: () => false, getExtension: () => ({ loseContext: release }) };
  const getContext = vi.fn((): typeof context | null => context);
  const canvas = Object.assign(new EventTarget(), { getContext }) as unknown as HTMLCanvasElement;
  return { canvas, release, context, getContext };
}

afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

describe('editor graphics setup and recovery', () => {
  it.each([false, true])('negotiates a single explicit context, coarse pointer = %s', mobile => {
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: mobile && query === '(pointer: coarse)' }));
    const { canvas, getContext, context, release } = surface();
    const failure = vi.fn();
    const dispose = startViewport(canvas, initialProfile(), ({ renderer }) => {
      expect(renderer).toMatchObject({ shadowMap: { enabled: !mobile } });
    }, failure);
    expect(getContext).toHaveBeenCalledExactlyOnceWith('webgl2', expect.objectContaining({
      antialias: !mobile, alpha: true, failIfMajorPerformanceCaveat: false,
    }));
    expect(createRenderer).toHaveBeenCalledWith(canvas, false, { context, pixelRatio: mobile ? 1 : undefined });
    dispose();
    canvas.dispatchEvent(new Event('webglcontextlost'));
    expect(release).toHaveBeenCalledOnce();
    expect(disposeGameRenderer).toHaveBeenCalledOnce();
    expect(failure).not.toHaveBeenCalled();
  });

  it('preserves the browser error, retries once with an opaque surface and keeps shadow targets disabled', () => {
    const first = surface(), second = surface();
    const failure = vi.fn<(error: Failure) => void>();
    first.getContext.mockImplementation(() => {
      first.canvas.dispatchEvent(Object.assign(new Event('webglcontextcreationerror'), { statusMessage: 'Allocation failed.' }));
      return null;
    });
    const mount = vi.fn();
    startViewport(first.canvas, 'mobile', mount, failure)();
    expect(mount).not.toHaveBeenCalled();
    const error = failure.mock.calls[0][0];
    expect(error).toEqual({ stage: 'context', detail: 'Allocation failed.' });
    const next = retryProfile('mobile', error)!;
    expect(next).toBe('compatibility');
    expect(retryProfile(next, error)).toBeUndefined();
    startViewport(second.canvas, next, ({ renderer }) => {
      expect(renderer).toMatchObject({ shadowMap: { enabled: false } });
    }, failure)();
    expect(second.getContext).toHaveBeenCalledWith('webgl2', expect.objectContaining({
      antialias: false, alpha: false, powerPreference: 'low-power',
    }));
    expect(failure).toHaveBeenCalledOnce();
  });

  it('does not request another context when the browser blocks this page', () => {
    const detail = 'Web page caused context loss and was blocked';
    const { canvas, getContext } = surface();
    getContext.mockImplementation(() => {
      canvas.dispatchEvent(Object.assign(new Event('webglcontextcreationerror'), { statusMessage: detail }));
      return null;
    });
    const failure = vi.fn<(error: Failure) => void>();
    startViewport(canvas, 'mobile', vi.fn(), failure)();
    const error = failure.mock.calls[0][0];
    expect(error).toEqual({ stage: 'context', detail });
    expect(retryProfile('mobile', error)).toBeUndefined();
  });

  it('releases the context when renderer initialization throws', () => {
    const { canvas, release } = surface();
    vi.mocked(createRenderer).mockImplementationOnce(() => { throw new Error('GPU capability unavailable'); });
    const failure = vi.fn();
    startViewport(canvas, 'standard', vi.fn(), failure)();
    expect(failure).toHaveBeenCalledWith({ stage: 'renderer', detail: 'GPU capability unavailable' });
    expect(release).toHaveBeenCalledOnce();
  });

  it('reports scene failures separately and unwinds a partially mounted scene', () => {
    const { canvas, release } = surface();
    const cleanup = vi.fn(), failure = vi.fn();
    startViewport(canvas, 'mobile', lifetime => {
      lifetime.cleanup(cleanup);
      throw new Error('Unexpected model');
    }, failure)();
    expect(failure).toHaveBeenCalledWith({ stage: 'scene', detail: 'Unexpected model' });
    expect(retryProfile('mobile', failure.mock.calls[0][0])).toBeUndefined();
    expect(cleanup).toHaveBeenCalledOnce();
    expect(disposeGameRenderer).toHaveBeenCalledOnce();
    expect(release).toHaveBeenCalledOnce();
  });

  it('handles a lost context only once and ignores a late frame error after teardown', () => {
    const { canvas } = surface();
    const failure = vi.fn();
    let lateFrame: () => void = () => {};
    const dispose = startViewport(canvas, 'standard', lifetime => {
      lateFrame = () => lifetime.fail('frame', new Error('GPU already gone'));
    }, failure);
    canvas.dispatchEvent(new Event('webglcontextlost'));
    canvas.dispatchEvent(new Event('webglcontextlost'));
    dispose();
    lateFrame();
    expect(failure).toHaveBeenCalledExactlyOnceWith({ stage: 'lost', detail: '' });
    expect(retryProfile('standard', failure.mock.calls[0][0])).toBe('compatibility');
  });
});
