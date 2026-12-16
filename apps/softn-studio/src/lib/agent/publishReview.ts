import { isHostedEditor } from '@softn/editor-shared/hostedEditor';
import { useWorkspaceStore } from '../../stores/workspaceStore';
import type { VFSFile } from '../../types/studio';

// A saved chat or model reply cannot recreate a publish button. Only the
// checked, in-memory revision of the current project has an offer.
export type PublishReviewFiles = Map<string, VFSFile>;
const reviews = new WeakMap<PublishReviewFiles, { runId: string; projectId: string | null; name: string }>();

export function offerPublishReview(runId: string, files: PublishReviewFiles): void {
  const { projectId, projectName: name } = useWorkspaceStore.getState();
  reviews.set(files, { runId, projectId, name });
}

export function canReviewPublish(runId: string, files: PublishReviewFiles): boolean {
  const offer = reviews.get(files);
  const { projectId, projectName } = useWorkspaceStore.getState();
  return !isHostedEditor() && offer?.runId === runId && offer.projectId === projectId && offer.name === projectName;
}

export function dismissPublishReview(files: PublishReviewFiles): void {
  reviews.delete(files);
}
