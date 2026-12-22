/**
 * Toolbar - Main toolbar with actions
 */

import React from 'react';
import { isHostedEditor } from '@softn/editor-shared/hostedEditor';
import { useHostedSaveLabel } from '@softn/editor-shared/useHostedSaveLabel';
import { useProjectStore } from '../../stores/projectStore';
import { savedMeans, savedWords, useDeviceCopyStore } from '../../stores/deviceCopyStore';
import { useHistoryStore } from '../../stores/historyStore';
import { useCanvasStore } from '../../stores/canvasStore';
import { useInstallPrompt } from './useInstallPrompt';
import { pageInHand, viewsFor } from '../../utils/workspaceViews';
import { withMod } from '../../utils/platformKeys';
import { redoCanvas, undoCanvas } from '../../utils/canvasHistory';
import { isDesktop } from '../../utils/desktop';
import { ActionMenu, type MenuAction } from '@softn/editor-shared/Workbench';
import { Glyph } from '../../../../shared/fileGlyphs';

// The controls are the classes both editors share (@softn/editor-shared's
// workbench.css); these are only the row's own layout.
const styles: Record<string, React.CSSProperties> = {
  toolbar: {
    display: 'flex',
    alignItems: 'center',
    padding: '6px 12px',
    minHeight: 44,
    background: 'var(--ink-2)',
    borderBottom: '1px solid var(--line-soft)',
    gap: 4,
  },
  divider: {
    width: 1,
    height: 20,
    background: 'var(--line)',
    margin: '0 8px',
    flexShrink: 0,
  },
  spacer: {
    flex: 1,
  },
};

/** Sentence-case names for the workspace views, in the order Ctrl+1..4 reach them. */
const VIEW_LABELS: Record<'design' | 'preview' | 'code' | 'data', string> = {
  design: 'Design',
  data: 'Data',
  preview: 'Preview',
  code: 'Code',
};

/** The digit each view answers to; useWorkspaceShortcuts holds the same map. */
const VIEW_KEYS: Record<'design' | 'preview' | 'code' | 'data', number> = { design: 1, data: 2, preview: 3, code: 4 };

interface ToolbarProps {
  view: 'design' | 'preview' | 'code' | 'data';
  onViewChange: (view: 'design' | 'preview' | 'code' | 'data') => void;
  /** To the file on disk; hosted in FormLogic, back to it. */
  onSave: () => void;
  isSaving?: boolean;
  onGame?: () => void;
  onNew: () => void;
  onOpen: () => void;
  onClose?: () => void;
  onShortcuts: () => void;
  /** The dialog that makes the .softn file. */
  onDownload: () => void;
  onRun?: () => void;
  onPublish?: () => void;
  activeFileType?: 'ui' | 'logic' | 'asset' | null;
}


export function Toolbar({
  view,
  onViewChange,
  onSave,
  isSaving = false,
  onGame,
  onNew,
  onOpen,
  onClose,
  onShortcuts,
  onDownload,
  onRun,
  onPublish,
  activeFileType,
}: ToolbarProps) {
  const { name, isDirty, projectFormat, remixOf, remixName } = useProjectStore();
  const kept = useDeviceCopyStore();
  const { canUndo, canRedo } = useHistoryStore();
  const hosted = isHostedEditor();
  const { canInstall, promptInstall } = useInstallPrompt();
  // Hosted, the host's own name for saving back to it, so its button and this one agree.
  const saveLabel = useHostedSaveLabel() ?? 'Save';

  const pageHeld = useCanvasStore((state) => state.pageId !== null);

  const views = viewsFor(activeFileType, projectFormat);
  const viewLabel = (v: 'design' | 'preview' | 'code' | 'data') =>
    projectFormat === 'web' && v === 'design' ? 'Code' : VIEW_LABELS[v];
  // The history is the canvas's, so the two buttons are offered where the
  // canvas's page is worked on: in Design, with the page open or a logic
  // file in the middle while the panels hold the page. In Data they were
  // live, and took an element off a page that was not on the screen while
  // the collection just added stayed.
  const canvasShown = projectFormat !== 'web' && pageInHand(view, activeFileType, pageHeld);
  const undoable = canvasShown && canUndo();
  const redoable = canvasShown && canRedo();
  const elsewhere = view === 'code' ? 'steps the canvas, in Design; the code editor has its own' : 'steps the canvas, in Design';
  // With a logic file open, the keys in its editor are the editor's.
  const keys = (key: string) => (activeFileType === 'ui' ? withMod(key) : `${withMod(key)} outside the code editor`);

  const openTitle = `${hosted ? 'Open a project ZIP' : isDesktop() ? 'Open a .softn file' : 'Open a .softn, .zip or .game.json file'} (${withMod('O')})`;
  // What a short row has no room for is in the menu, under the word it had: Publish first, then on a
  // phone New and Open (builder.css shows an item where its button is not). Close project is apart
  // from both, at the end: "Clear" was a button beside New and Open, and looked like one of them.
  const download = hosted ? 'Download ZIP' : 'Download .softn';
  const writesFiles = !hosted && (isDesktop() || 'showSaveFilePicker' in window);
  const words = hosted ? (isDirty ? 'Unsaved' : '') : savedWords(kept, isDirty);
  const more: MenuAction[] = [
    { id: 'new', label: 'New', icon: <Glyph name="new-file" />, keys: withMod('N'), when: 'phone', onSelect: onNew },
    { id: 'open', label: 'Open', icon: <Glyph name="folder" />, keys: withMod('O'), when: 'phone', onSelect: onOpen },
    // Where a page can write no file, Ctrl+S downloads one, and that has its button.
    ...(writesFiles ? [{ id: 'save', label: kept.file ? 'Save to the same file' : 'Save to a file', title: kept.file ? `Write your changes to ${kept.file}` : undefined, icon: <Glyph name="save" />, keys: withMod('S'), disabled: isSaving ? 'Saving…' : null, onSelect: onSave }] : []),
    ...(onPublish ? [{ id: 'publish', label: 'Publish', icon: <Glyph name="publish" />, when: 'short' as const, onSelect: onPublish }] : []),
    { id: 'shortcuts', label: 'Keyboard shortcuts', icon: <Glyph name="keyboard" />, keys: '?', when: 'keyboard', onSelect: onShortcuts },
    ...(!hosted && canInstall ? [{ id: 'install', label: 'Install Builder as an app', icon: <Glyph name="install" />, onSelect: promptInstall }] : []),
    ...(onClose ? [{ id: 'close', label: 'Close project', icon: <Glyph name="close" />, group: true, onSelect: onClose }] : []),
  ];

  return (
    <div className="bl-toolbar" data-panel="Toolbar" style={styles.toolbar} role="toolbar" aria-label="Project">
      {/* The product bar above already says this is Builder; this row is the
          project's, and its name is the page's heading. Under it is what it is
          a copy of, and where it is kept (stores/deviceCopyStore.ts). */}
      <div className="bl-project">
        <h1 data-project-name="" title={name}>{name}</h1>
        {(remixOf || words) && (
          <p>
            {remixOf && <span data-remix-of={remixOf}>Remix of {remixName ?? remixOf}</span>}
            {words && <span data-saved={hosted ? undefined : kept.copy} data-dirty={isDirty || undefined} title={hosted ? undefined : savedMeans(kept, isDirty)}>{words}</span>}
          </p>
        )}
      </div>

      {projectFormat !== 'web' && (
        <>
          <div style={styles.divider} data-toolbar-divider="" />

          {/* The words of these two are put out of sight first where the row is
              short (data-compact, builder.css); the name each has is said
              either way. */}
          <button className="wb-tool" data-compact="1" data-tool="undo" aria-label="Undo" onClick={undoCanvas} disabled={!undoable} title={canvasShown ? `Undo (${keys('Z')})` : `Undo ${elsewhere}`}>
            <Glyph name="undo" /> <span className="wb-tool-label">Undo</span>
          </button>

          <button className="wb-tool" data-compact="1" data-tool="redo" aria-label="Redo" onClick={redoCanvas} disabled={!redoable} title={canvasShown ? `Redo (${keys('Y')})` : `Redo ${elsewhere}`}>
            <Glyph name="redo" /> <span className="wb-tool-label">Redo</span>
          </button>
        </>
      )}

      <div style={styles.spacer} data-toolbar-spacer="" />

      {views.length > 1 && (
        <>
          <div className="wb-tabs" role="group" aria-label="Workspace view" data-tool="views">
            {views.map((v) => (
              <button
                key={v}
                aria-pressed={view === v}
                onClick={() => onViewChange(v)}
                title={`${viewLabel(v)} (${withMod(String(VIEW_KEYS[v]))})`}
              >
                {viewLabel(v)}
              </button>
            ))}
          </div>
          <div style={styles.spacer} data-toolbar-spacer="" />
        </>
      )}

      {onGame && (
        <button className="wb-tool" data-compact="2" data-tool="game" aria-label="Open Game Studio" aria-haspopup="dialog" title="Open Game Studio" onClick={onGame}>
          <Glyph name="game" /> <span className="wb-tool-label">Game Studio</span>
        </button>
      )}
      <button className="wb-tool" data-compact="2" data-tool="new" aria-label="New" onClick={onNew} title={`New app (${withMod('N')})`}>
        <Glyph name="new-file" /> <span className="wb-tool-label">New</span>
      </button>

      <button className="wb-tool" data-compact="2" data-tool="open" aria-label="Open" onClick={onOpen} title={openTitle}>
        <Glyph name="folder" /> <span className="wb-tool-label">Open</span>
      </button>

      <ActionMenu label="More project actions" title="More" className="wb-tool wb-tool-more" align="end" items={more}>
        <Glyph name="more" />
      </ActionMenu>

      <div style={styles.divider} data-toolbar-divider="" />
      {hosted && (
        <button className="wb-tool" data-compact="3" data-tool="save" aria-label={isSaving ? 'Saving…' : saveLabel} onClick={onSave} disabled={isSaving} aria-busy={isSaving} title={`Save (${withMod('S')})`}>
          <Glyph name="save" /> <span className="wb-tool-label">{isSaving ? 'Saving…' : saveLabel}</span>
        </button>
      )}
      <button className="wb-tool" data-compact="3" data-tool="download" aria-label={download} aria-haspopup="dialog" onClick={onDownload} title={`${download} (${withMod('Shift+E')})`}>
        <Glyph name="download" /> <span className="wb-tool-label">{download}</span>
      </button>
      {onPublish && (
        <button className="wb-tool" data-tool="publish" aria-label="Publish" onClick={onPublish} title="Publish it on SoftN, for others to find and use">
          <Glyph name="publish" /> <span className="wb-tool-label">Publish</span>
        </button>
      )}
      {!hosted && !isDesktop() && onRun && (
        <button className="wb-primary" data-tool="run" aria-label="Run" onClick={onRun} title="Run it in Runtime, as others will">
          <Glyph name="run" />
          Run
        </button>
      )}
    </div>
  );
}
