import type { GameLens } from './lens';

/** Tone curves a lens can choose. Each has its `if` in `curve` of the finishing
 * pass, counted from one. */
export const toneCurves=['filmic','aces','agx','neutral'] as const;
export type ToneCurve=typeof toneCurves[number];

/** Effects that need more than the single pass of the plain lens. */
export function cinematic(lens?:GameLens) {
  return !!lens && (lens.edges==='temporal' || !!lens.motionBlur || !!lens.contactShadows || !!lens.sunScattering ||
    !!lens.toneMapping || !!lens.autoExposure || !!lens.sharpen || !!lens.grain || !!lens.fringe);
}
/** Pictures to draw after the last change, until the average stands still. */
export function settleFrames(lens?:GameLens) {
  if(!lens)return 0;
  return lens.autoExposure ? 90 : lens.edges==='temporal' ? 24 : 0;
}
