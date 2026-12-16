import { createRenderer, disposeGameRenderer } from '@softn/game';

export type Profile = 'standard' | 'mobile' | 'compatibility';
export type Failure = { stage: 'context' | 'renderer' | 'scene' | 'frame' | 'lost'; detail: string };
export interface ViewportLifetime {
  renderer: ReturnType<typeof createRenderer>;
  cleanup: (dispose: () => void) => void;
  fail: (stage: Failure['stage'], error?: unknown) => void;
}

export function initialProfile(): Profile {
  return matchMedia('(pointer: coarse)').matches ? 'mobile' : 'standard';
}

export function retryProfile(profile: Profile, failure: Failure): Profile | undefined {
  // A project/controls error is not a GPU diagnosis. A genuine renderer
  // failure gets one automatic attempt on a fresh canvas, never a loop.
  if (profile !== 'compatibility' && failure.stage !== 'scene') return 'compatibility';
}

/** Keep cleanup available even when only part of the scene was mounted. */
export function startViewport(canvas: HTMLCanvasElement, profile: Profile,
  mount: (lifetime: ViewportLifetime) => void, onFailure: (failure: Failure) => void) {
  const disposers: Array<() => void> = [];
  const cleanup = (dispose: () => void) => { disposers.push(dispose); };
  let active = true;
  let creationError = '';
  const reason = (event: Event) => { creationError = (event as WebGLContextEvent).statusMessage; };
  const fail: ViewportLifetime['fail'] = (stage, error) => {
    if (!active) return;
    active = false;
    const message = error instanceof Error ? error.message : creationError;
    onFailure({ stage, detail: message?.replace(/\s+/g, ' ').trim().slice(0, 240) || '' });
  };
  function lost(event: Event) {
    event.preventDefault();
    fail('lost');
  }
  canvas.addEventListener('webglcontextcreationerror', reason);
  canvas.addEventListener('webglcontextlost', lost);
  let stage: Failure['stage'] = 'context';
  try {
    // Three r170 tries a default context when the requested attributes fail
    // but then throws even if the second request succeeded. Negotiate once
    // ourselves and pass the actual context into the shared renderer.
    const context = canvas.getContext('webgl2', {
      alpha: profile !== 'compatibility', antialias: profile === 'standard',
      depth: true, stencil: false, failIfMajorPerformanceCaveat: false,
      powerPreference: profile === 'compatibility' ? 'low-power' : 'default',
    });
    if (!context) fail('context');
    else {
      cleanup(() => {
        if (!context.isContextLost()) context.getExtension('WEBGL_lose_context')?.loseContext();
      });
      stage = 'renderer';
      const renderer = createRenderer(canvas, false, { context, pixelRatio: profile === 'standard' ? undefined : 1 });
      cleanup(() => disposeGameRenderer(renderer));
      if (profile === 'compatibility') renderer.shadowMap.enabled = false;
      stage = 'scene';
      mount({ renderer, cleanup, fail });
    }
  } catch (error) {
    fail(stage, error);
  }
  return () => {
    active = false;
    canvas.removeEventListener('webglcontextcreationerror', reason);
    canvas.removeEventListener('webglcontextlost', lost);
    for (const dispose of disposers.reverse()) {
      // A lost driver may reject cleanup calls. Still disconnect observers,
      // stop animation and release the rest of the resource owners.
      try { dispose(); } catch (error) { console.warn('3D viewport cleanup failed', error); }
    }
  };
}
