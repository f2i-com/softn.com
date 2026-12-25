import { withScreens } from '@softn/editor-shared/gameScreens';
import type { GameProject } from '@softn/game';

/** The project ready to play or export, its screens made from their files as they are now. */
export async function projectWithScreens(project: GameProject): Promise<GameProject> {
  const files = project.files && await withScreens(project.files);
  return files === project.files ? project : { ...project, files };
}
