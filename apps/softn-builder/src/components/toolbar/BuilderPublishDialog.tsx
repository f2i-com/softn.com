import React, { useCallback } from 'react';
import { PublishModal, type EditorBundleBuild } from '@softn/editor-shared/PublishModal';
import { useProjectStore } from '../../stores/projectStore';
import { toast } from '../../stores/notificationStore';
import { buildProjectBundle, bundleFileName } from '../../utils/buildProjectBundle';

export function BuilderPublishDialog({
  isOpen,
  onClose,
  onFallbackHandoff,
}: {
  isOpen: boolean;
  onClose: () => void;
  onFallbackHandoff?: () => void;
}): React.ReactElement | null {
  const { name, description, projectId } = useProjectStore();

  const buildBuilderBundle = useCallback(async (): Promise<EditorBundleBuild> => {
    const bytes = await buildProjectBundle();
    const currentName = useProjectStore.getState().name;
    return { bytes, fileName: bundleFileName(currentName) };
  }, []);

  return (
    <PublishModal
      isOpen={isOpen}
      onClose={onClose}
      // The open project's own id, which it has until another is opened or the page is loaded again. Its name is
      // no key: every project called "Notes" was offered the first one's listing to replace.
      projectKey={`builder:${projectId}`}
      projectName={name || 'My App'}
      projectDescription={description || ''}
      buildBundle={buildBuilderBundle}
      onOpenFullPublishPage={onFallbackHandoff}
      onPublished={(app, isUpdate) => {
        toast.success(
          isUpdate
            ? `Published ${app.name} v${app.version} to SoftN.`
            : `Published ${app.name} to SoftN!`,
        );
      }}
    />
  );
}
