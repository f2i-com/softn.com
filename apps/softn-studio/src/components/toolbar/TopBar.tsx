import { isHostedEditor } from '@softn/editor-shared/hostedEditor';
import { useHostedSaveLabel } from '@softn/editor-shared/useHostedSaveLabel';
import React, { useState } from 'react';
import { Glyph } from '../panels/fileGlyphs';
import { DownloadDone } from '../common/DownloadDone';
import { HandoffReady } from '../common/HandoffReady';
import { BuilderReturnNotice } from '../common/BuilderReturnNotice';
import { ProjectActionError } from '../common/ProjectActionError';
import { SaveStatusIndicator } from '../common/SaveStatus';
import { ProjectNameControl } from '../common/ProjectName';
import { useProjectActions } from '../common/ProjectActions';
import { StudioPublishDialog } from '../common/StudioPublishDialog';
import { RemixNote } from '../common/RemixNote';
import { AIStatusPill, useAIReadiness } from '../ai/AIStatusPill';
import { useWorkspaceStore } from '../../stores';
import { useBuilderReturnNotice } from '../../lib/builderFlip';
import { GameEditorButton } from './GameEditor';
import { DesignerButton } from './Designer';

interface TopBarProps {
  onBackToDashboard?: () => void;
}

/**
 * The desktop bar: the project's name, whether it is saved, and its three
 * ways out. The actions come from `useProjectActions`, which the mobile
 * menu shares, so the two never disagree about when Run may go.
 */
export const TopBar: React.FC<TopBarProps> = ({ onBackToDashboard }) => {
  const actions = useProjectActions();
  const { projectName, hasFiles, preparing, ready } = actions;
  const [publishOpen, setPublishOpen] = useState(false);

  const hosted = isHostedEditor();
  const aiReady = useAIReadiness().state === 'ready';
  const aiPanelOpen = useWorkspaceStore((state) => state.leftPanel === 'ai' && state.leftPanelExpanded);
  // The host's own name for saving back to it, so the two buttons agree.
  const saveLabel = useHostedSaveLabel() ?? 'Review changes';
  // What coming back from the Builder brought in, said once and until it is dismissed.
  const { notice: returned, dismiss: dismissReturned } = useBuilderReturnNotice();

  return (
    <>
    <div className="st-topbar">
      <div className="st-topbar-left">
        {/* The product bar above has the mark and says Agent: this is only the way back. */}
        {!hosted && <button type="button" onClick={onBackToDashboard} className="wb-tool" title="Agent’s start page" aria-label="Home">
          <Glyph name="back" />
          Home
        </button>}
        {!hosted && <span className="st-topbar-divider" aria-hidden="true" />}
        <div className="st-project">
          {/* The product bar above already says Studio; only a hosted editor,
              which has no product bar, needs to say whose editor this is. */}
          {hosted && <span className="st-project-eyebrow">Agent</span>}
          <ProjectNameControl name={projectName} fallback="Untitled app" hosted={hosted} textClassName="st-project-name" />
          <RemixNote />
        </div>
      </div>

      <div className="st-topbar-right">
        {/* Which provider and model the AI uses, or what it is missing —
            always a button to the setup. A hosted editor's AI is its host's.
            While the AI panel shows what is missing, its card has the button. */}
        {!hosted && (aiReady || !aiPanelOpen) && <AIStatusPill />}
        {/* Save project: where the project stands in this browser's storage.
            It stays on screen in every state, and carries Download .softn when
            a save has failed. */}
        <SaveStatusIndicator />
        {!hosted && <GameEditorButton />}
        {!hosted && <DesignerButton />}
        {/* The way across to the visual editor, with the project: this tab goes there, and Back to
            Studio there brings the changes into this project as one step. Only where there is a
            Builder beside this Studio (lib/builderFlip.ts). */}
        {actions.builderOffered && <button
          type="button"
          onClick={actions.openInBuilder}
          disabled={!actions.canOpenInBuilder}
          aria-busy={actions.openingBuilder}
          className="wb-tool st-topbar-across"
          data-action="open-in-builder"
          title={hasFiles ? 'Open in Builder: change this project by hand in the visual editor, and bring the changes back with Back to Agent' : 'No files to open in Builder'}
        >
          <Glyph name="page" />
          <span>{actions.openingBuilder ? 'Opening…' : 'Open in Builder'}</span>
        </button>}
        {/* The theme switch is in the product bar above, shared with every
            other SoftN app; a second one here would be a second opinion. */}
        <button
          type="button"
          onClick={actions.exportBundle}
          disabled={!actions.canExport}
          className="wb-tool"
          title={hasFiles ? (hosted ? 'Download the editable project as a ZIP' : 'Download this app as a .softn file') : 'There are no files to download'}
        >
          <Glyph name="download" />
          <span>{hosted ? 'Download ZIP' : 'Download .softn'}</span>
        </button>
        <button
          type="button"
          onClick={hosted ? actions.publish : () => setPublishOpen(true)}
          disabled={!actions.canPublish}
          aria-busy={preparing === 'publish'}
          className={hosted ? 'wb-primary' : 'wb-tool'}
          title={actions.describe('publish', hosted ? 'Return your changes to FormLogic' : 'Publish this app, for anyone to open')}
        >
          <Glyph name="publish" />
          <span>{preparing === 'publish' ? 'Preparing…' : hosted ? saveLabel : 'Publish'}</span>
        </button>
        {/* Run is the one to press first: it is the only way to see the app
            with the capabilities the preview does not grant. */}
        {!hosted && <button
          type="button"
          onClick={actions.run}
          disabled={!actions.canRun}
          aria-busy={preparing === 'runtime'}
          className="wb-primary"
          title={actions.describe('runtime', 'Run this app in Runtime')}
        >
          <Glyph name="run" />
          <span>{preparing === 'runtime' ? 'Preparing…' : 'Run'}</span>
        </button>}
      </div>
    </div>
    <DownloadDone className="st-topbar-notice" onPublish={!hosted && actions.canPublish ? () => setPublishOpen(true) : undefined} />
    {/* The ready link, or why Run, Publish or the download failed: a strip of its own under the bar, at
        its right end, by the button that made it, and next after it for the Tab key. It used to
        hang over the canvas, on the preview's own buttons (Refresh, Reset data, Expand, Code),
        until it was dismissed; in the flow it moves the work area down instead. */}
    {(ready || actions.error) && (
      <div className="st-topbar-notice">
        {actions.error ? <ProjectActionError message={actions.error} onDismiss={actions.dismissError} />
          : ready && <HandoffReady ready={ready} onDone={actions.dismissReady} compact />}
      </div>
    )}
    {returned && !ready && !actions.error && (
      <div className="st-topbar-notice">
        <BuilderReturnNotice text={returned.text} failed={returned.failed} onDismiss={dismissReturned} />
      </div>
    )}
    {!hosted && (
      <StudioPublishDialog
        isOpen={publishOpen}
        onClose={() => setPublishOpen(false)}
      />
    )}
    </>
  );
};
