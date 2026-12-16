import type { GameProject } from '@softn/game';

/** Keep the authored scene and assets intact. An empty lens would still
 * allocate off-screen buffers, so omit the whole pass in light previews. */
export function previewGraphics(project: GameProject): GameProject {
  return { ...project, environment: undefined, lens: undefined, bloom: 0, occlusion: 0, reflectionPlanes: 0 };
}
