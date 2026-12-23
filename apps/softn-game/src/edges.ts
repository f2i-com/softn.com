import type { GameLens, GameProject } from '@softn/game';

type Look = Pick<GameProject, 'bloom' | 'occlusion' | 'lens'>;
const effects = (p: Look) => !!(p.bloom || p.occlusion || p.lens);

/** What the Edges choice shows. Older projects have a switch in its place. */
export const edgeChoice = (lens?: GameLens): 'off' | NonNullable<GameLens['edges']> => lens?.edges ?? (lens?.antialias ? 'fast' : 'off');

/** The renderer smooths edges by itself until an effect takes over the picture.
 * Keep them smooth when an author turns on the first effect, and hand them back
 * to the renderer when the last one goes. */
export function keepEdgesSmooth(before: Look, fields: Partial<GameProject>): Partial<GameProject> {
  const after = { ...before, ...fields }, { lens } = after;
  if (!effects(before) && effects(after) && lens?.edges === undefined && lens?.antialias === undefined)
    return { ...fields, lens: { ...lens, edges: 'fast' } };
  if (effects(before) && lens?.edges === 'fast' && !after.bloom && !after.occlusion &&
      Object.entries(lens).every(([key, value]) => key === 'edges' || !value))
    return { ...fields, lens: undefined };
  return fields;
}
