import { createRenderer, disposeGameRenderer } from '@softn/game';
import type { softwarePreview } from './softwarePreview';

export type Profile = 'standard' | 'mobile' | 'compatibility';
export type Failure = { stage: 'context' | 'renderer' | 'scene' | 'frame' | 'lost' | 'software'; detail: string };
export type GraphicsState =
  | { mode: 'webgl'; profile: Profile }
  | { mode: 'map'; failure: Failure }
  | { mode: 'software'; failure?: Failure };

export type ViewportLifetime = (
  | { profile: Profile; renderer: ReturnType<typeof createRenderer> }
  | { profile: 'software'; renderer: ReturnType<typeof softwarePreview> }
) & {
  cleanup: (dispose: () => void) => void;
  fail: (stage: Failure['stage'], error?: unknown) => void;
};

export function initialProfile(): Profile {
  return matchMedia('(pointer: coarse)').matches ? 'mobile' : 'standard';
}

/** Let a phone that lost its graphics process open the editor directly,
 * without probing the GPU first. This flag only affects the editor. */
export function initialGraphics(): GraphicsState {
  if (new URLSearchParams(window.location.search).get('graphics') === 'software') return { mode: 'software' };
  return { mode: 'webgl', profile: initialProfile() };
}

export function browserBlocked(failure: Failure): boolean {
  return failure.stage === 'context' && /context loss and was blocked/i.test(failure.detail);
}

export function retryProfile(profile: Profile, failure: Failure): Profile | undefined {
  // Chromium refuses new contexts after repeated GPU resets. Changing the
  // requested attributes cannot clear a browser block.
  if (profile !== 'compatibility' && failure.stage !== 'scene' && !browserBlocked(failure)) return 'compatibility';
}

/** Keep cleanup available even when only part of the scene was mounted. */
export function startViewport(canvas: HTMLCanvasElement, profile: Profile | 'software',
  mount: (lifetime: ViewportLifetime) => void, onFailure: (failure: Failure) => void) {
  const disposers: Array<() => void> = [];
  const cleanup = (dispose: () => void) => { disposers.push(dispose); };
  let active = true;
  let creationError = '';
  const reason = (event: Event) => { creationError = (event as WebGLContextEvent).statusMessage; };
  const fail: ViewportLifetime['fail'] = (stage, error) => {
    if (!active) return;
    active = false;
    const message = creationError || (error instanceof Error ? error.message : '');
    onFailure({ stage: profile === 'software' ? 'software' : stage, detail: message?.replace(/\s+/g, ' ').trim().slice(0, 240) || '' });
  };
  function lost(event: Event) {
    event.preventDefault();
    fail('lost');
  }
  if (profile === 'software') {
    void import('./softwarePreview').then(({ softwarePreview }) => {
      if (!active) return;
      const renderer = softwarePreview(canvas);
      cleanup(() => renderer.dispose());
      mount({ profile, renderer, cleanup, fail });
    }).catch(error => fail('software', error));
  } else {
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
        if (profile !== 'standard') renderer.shadowMap.enabled = false;
        stage = 'scene';
        mount({ profile, renderer, cleanup, fail });
      }
    } catch (error) {
      fail(stage, error);
    }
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
