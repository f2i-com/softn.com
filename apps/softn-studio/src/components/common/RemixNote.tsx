import React, { useEffect, useState } from 'react';
import { fetchRemixParent } from '@softn/editor-shared/directPublish';
import { useWorkspaceStore } from '../../stores';

/**
 * Beside the project's name: which app of the directory it is a copy of. Said
 * only of one that is still listed; where the directory does not answer, that
 * it is a remix is all that is known.
 */
export function RemixNote(): React.ReactElement | null {
  const remixOf = useWorkspaceStore((state) => state.remixOf);
  const [parent, setParent] = useState<Awaited<ReturnType<typeof fetchRemixParent>> | 'asking'>('asking');
  useEffect(() => {
    if (!remixOf) return;
    const controller = new AbortController();
    setParent('asking');
    void fetchRemixParent(remixOf, controller.signal).then((found) => {
      if (!controller.signal.aborted) setParent(found);
    });
    return () => controller.abort();
  }, [remixOf]);
  if (!remixOf || parent === 'asking' || parent === null) return null;
  const text = parent ? `Remix of ${parent.name}` : 'Remix';
  return <span className="st-remix-note" title={text}>{text}</span>;
}
