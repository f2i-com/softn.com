/**
 * Toolbar - Main toolbar with actions
 */

import React from 'react';
import { isHostedEditor } from '@softn/editor-shared/hostedEditor';
import { useHostedSaveLabel } from '@softn/editor-shared/useHostedSaveLabel';
import { useProjectStore } from '../../stores/projectStore';
import { useHistoryStore } from '../../stores/historyStore';
import { useCanvasStore } from '../../stores/canvasStore';
import { useInstallPrompt } from './useInstallPrompt';
import { pageInHand, viewsFor } from '../../utils/workspaceViews';
import { withMod } from '../../utils/platformKeys';
import { redoCanvas, undoCanvas } from '../../utils/canvasHistory';
import { isDesktop } from '../../utils/desktop';

// The controls are classes in styles/builder.css (.bl-tool, .bl-seg), which
// can draw hover and focus; these are only the row's own layout.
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
  projectName: {
    fontFamily: 'var(--display)',
    fontWeight: 700,
    fontSize: 15,
    letterSpacing: '-0.02em',
    color: 'var(--paper)',
    maxWidth: 240,
    // The one thing in the row that gives way, and so the last to: the
    // buttons give up their words first (builder.css, .bl-toolbar).
    minWidth: 0,
    flexShrink: 1,
    whiteSpace: 'nowrap',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    padding: '0 4px',
  },
  dirty: {
    fontFamily: 'var(--body)',
    fontSize: 11,
    fontWeight: 500,
    letterSpacing: 0,
    color: 'var(--dim)',
    marginLeft: 8,
    flexShrink: 0,
  },
};

function IconNew() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 1.5H4a1.5 1.5 0 0 0-1.5 1.5v11A1.5 1.5 0 0 0 4 15.5h8a1.5 1.5 0 0 0 1.5-1.5V6L9 1.5z"/>
      <polyline points="9 1.5 9 6 13.5 6"/>
      <line x1="8" y1="9" x2="8" y2="13"/>
      <line x1="6" y1="11" x2="10" y2="11"/>
    </svg>
  );
}

function IconOpen() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M14.5 12.5a1.5 1.5 0 0 1-1.5 1.5H3a1.5 1.5 0 0 1-1.5-1.5V3.5A1.5 1.5 0 0 1 3 2h3.5L8 4h5a1.5 1.5 0 0 1 1.5 1.5v7z"/>
    </svg>
  );
}

function IconSave() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12.5 14.5H3.5a1.5 1.5 0 0 1-1.5-1.5V3a1.5 1.5 0 0 1 1.5-1.5h7l3.5 3.5V13a1.5 1.5 0 0 1-1.5 1.5z"/>
      <polyline points="10.5 1.5 10.5 5 5.5 5 5.5 1.5"/>
      <rect x="5" y="9" width="6" height="4" rx="0.5"/>
    </svg>
  );
}

function IconExport() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M8 2v8" />
      <polyline points="4.5 6.5 8 10 11.5 6.5" />
      <path d="M2.5 10.5v2.5A1.5 1.5 0 0 0 4 14.5h8a1.5 1.5 0 0 0 1.5-1.5v-2.5" />
    </svg>
  );
}

function IconInstall() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <line x1="8" y1="1.5" x2="8" y2="10" />
      <polyline points="4.5 6.5 8 10 11.5 6.5" />
      <path d="M2.5 11.5v1.5A1.5 1.5 0 0 0 4 14.5h8a1.5 1.5 0 0 0 1.5-1.5v-1.5" />
    </svg>
  );
}

/** Sentence-case names for the workspace views, in the order Ctrl+1..4 reach them. */
const VIEW_LABELS: Record<'design' | 'preview' | 'code' | 'data', string> = {
  design: 'Design',
  data: 'Data',
  preview: 'Preview',
  code: 'Code',
};

/** The digit each view answers to; useWorkspaceShortcuts holds the same map. */
const VIEW_KEYS: Record<'design' | 'preview' | 'code' | 'data', number> = { design: 1, data: 2, preview: 3, code: 4 };

function IconUndo() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points="5 3 2 6 5 9" />
      <path d="M2 6h7.5a4 4 0 0 1 0 8H7" />
    </svg>
  );
}

function IconRedo() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polyline points="11 3 14 6 11 9" />
      <path d="M14 6H6.5a4 4 0 0 0 0 8H9" />
    </svg>
  );
}

function IconClear() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2.5 4.5h11" />
      <path d="M6 2.5h4" />
      <path d="M4.5 4.5l.7 8.5a1 1 0 0 0 1 .9h3.6a1 1 0 0 0 1-.9l.7-8.5" />
      <line x1="6.75" y1="7.25" x2="6.75" y2="11.25" />
      <line x1="9.25" y1="7.25" x2="9.25" y2="11.25" />
    </svg>
  );
}

function IconPublish() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="8" cy="8" r="6" />
      <path d="M2.3 8h11.4" />
      <path d="M8 2a9.5 9.5 0 0 1 2.4 6A9.5 9.5 0 0 1 8 14a9.5 9.5 0 0 1-2.4-6A9.5 9.5 0 0 1 8 2z" />
    </svg>
  );
}

function IconKeyboard() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="1.5" y="4" width="13" height="8.5" rx="1.5" />
      <path d="M4 6.75h.01M6.5 6.75h.01M9 6.75h.01M11.5 6.75h.01M4.5 9.75h7" />
    </svg>
  );
}

/** The same tools form a labelled disclosure when the toolbar is short. */
function ProjectTools({ children }: React.PropsWithChildren) {
  const [expanded, setExpanded] = React.useState(false);
  const trigger = React.useRef<HTMLButtonElement>(null);
  const group = React.useRef<HTMLDivElement>(null);
  const id = React.useId();
  const close = () => {
    setExpanded(false);
    trigger.current?.focus();
  };
  React.useEffect(() => {
    if (!expanded) return;
    const outside = (event: Event) => {
      const at = event.target as Node;
      // Safari does not focus a link or a button that is pressed, but what is around it that can be: that is no leaving.
      if (!group.current?.contains(at) && !(event.type === 'focusin' && at.contains(group.current))) setExpanded(false);
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('focusin', outside, true);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('focusin', outside, true);
    };
  }, [expanded]);
  return (
    <div ref={group} className="bl-project-tools" onKeyDown={(event) => {
      if (event.key === 'Escape' && expanded) {
        event.stopPropagation();
        close();
      }
    }}>
      <button type="button" ref={trigger} className="bl-tool bl-tools-toggle" aria-controls={id}
        aria-expanded={expanded} aria-label="More project actions" title="More project actions" onClick={() => setExpanded(!expanded)}>
        <svg width="18" height="18" viewBox="0 0 18 18" fill="currentColor" aria-hidden="true">
          <circle cx="3" cy="9" r="1.5" /><circle cx="9" cy="9" r="1.5" /><circle cx="15" cy="9" r="1.5" />
        </svg>
      </button>
      <div id={id} className="bl-tools-list" onClickCapture={(event) => {
        if (expanded && (event.target as Element).closest('button')) close();
      }}>
        {children}
      </div>
    </div>
  );
}

interface ToolbarProps {
  view: 'design' | 'preview' | 'code' | 'data';
  onViewChange: (view: 'design' | 'preview' | 'code' | 'data') => void;
  onSave: () => void;
  isSaving?: boolean;
  onGame?: () => void;
  onNew: () => void;
  onOpen: () => void;
  onClear?: () => void;
  onShortcuts: () => void;
  onExport: () => void;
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
  onClear,
  onShortcuts,
  onExport,
  onRun,
  onPublish,
  activeFileType,
}: ToolbarProps) {
  const { name, isDirty, projectFormat } = useProjectStore();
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

  return (
    <div className="bl-toolbar" data-panel="Toolbar" style={styles.toolbar} role="toolbar" aria-label="Project">
      {/* The product bar above already says this is Builder; this row is the
          project's. */}
      <span style={styles.projectName} data-project-name="" title={isDirty ? `${name} — unsaved changes` : name}>
        {name}
      </span>
      {isDirty && (
        <span style={styles.dirty} data-dirty="true">
          Unsaved
        </span>
      )}

      {projectFormat !== 'web' && (
        <>
          <div style={styles.divider} data-toolbar-divider="" />

          {/* The words of these two, and of New and Open, are put out of sight
              where the row is short (data-compact, builder.css); the name each
              has is said either way. */}
          <button className="bl-tool" data-compact="1" data-tool="undo" aria-label="Undo" onClick={undoCanvas} disabled={!undoable} title={canvasShown ? `Undo (${keys('Z')})` : `Undo ${elsewhere}`}>
            <IconUndo /> <span className="bl-tool-label">Undo</span>
          </button>

          <button className="bl-tool" data-compact="1" data-tool="redo" aria-label="Redo" onClick={redoCanvas} disabled={!redoable} title={canvasShown ? `Redo (${keys('Y')})` : `Redo ${elsewhere}`}>
            <IconRedo /> <span className="bl-tool-label">Redo</span>
          </button>
        </>
      )}

      <div style={styles.spacer} data-toolbar-spacer="" />

      {views.length > 1 && (
        <div className="bl-seg" role="group" aria-label="Workspace view" data-tool="views">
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
      )}

      <div style={styles.spacer} data-toolbar-spacer="" />

      <ProjectTools>
        {onGame && (
          <button className="bl-tool bl-open-game" aria-label="Open Game Studio" aria-haspopup="dialog" title="Open Game Studio" onClick={onGame}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
              <path d="m12 2 9 5v10l-9 5-9-5V7l9-5Zm-9 5 9 5 9-5m-9 5v10"/>
            </svg>
            <span className="bl-tool-label">Game Studio</span>
          </button>
        )}
        <button className="bl-tool" data-compact="2" aria-label="New" onClick={onNew} title={`New app (${withMod('N')})`}>
          <IconNew /> <span className="bl-tool-label">New</span>
        </button>

        <button className="bl-tool" data-compact="2" aria-label="Open" onClick={onOpen} title={`${hosted ? 'Open a project ZIP' : isDesktop() ? 'Open a .softn file' : 'Open a .softn, .zip or .game.json file'} (${withMod('O')})`}>
          <IconOpen /> <span className="bl-tool-label">Open</span>
        </button>

        {onClear && (
          <button className="bl-tool" data-compact="2" data-tool="clear" aria-label="Clear" onClick={onClear} title="Clear builder workspace and remove saved session">
            <IconClear /> <span className="bl-tool-label">Clear</span>
          </button>
        )}

        {!hosted && onPublish && (
          <button className="bl-tool" data-compact="3" data-tool="publish" aria-label="Publish" onClick={onPublish} title="Publish directly to the SoftN directory">
            <IconPublish /> <span className="bl-tool-label">Publish</span>
          </button>
        )}

        {!hosted && canInstall && (
          <button className="bl-tool" data-compact="3" aria-label="Install" onClick={promptInstall} title="Install SoftN Builder as an app">
            <IconInstall /> <span className="bl-tool-label">Install</span>
          </button>
        )}

        <button className="bl-tool" data-tool="shortcuts" onClick={onShortcuts} title="Keyboard shortcuts (?)" aria-label="Keyboard shortcuts">
          <IconKeyboard /> <span className="bl-tools-caption">Keyboard shortcuts</span>
        </button>
      </ProjectTools>

      <div style={styles.divider} data-toolbar-divider="" />
      <button className="bl-tool" data-compact="3" data-tool="save" aria-label={isSaving ? 'Saving…' : saveLabel} onClick={onSave} disabled={isSaving} aria-busy={isSaving} title={`Save (${withMod('S')})`}>
        <IconSave /> <span className="bl-tool-label">{isSaving ? 'Saving…' : saveLabel}</span>
      </button>
      <button className="bl-tool" data-compact="3" data-tool="export" aria-label="Export" onClick={onExport} title={`${hosted ? 'Export project ZIP' : 'Export, run or publish'} (${withMod('Shift+E')})`}>
        <IconExport /> <span className="bl-tool-label">Export</span>
      </button>
      {!hosted && !isDesktop() && onRun && (
        <button className="bl-btn bl-btn-primary" data-tool="run" aria-label="Run" onClick={onRun} title="Run in the universal player">
          <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true"><path d="M3.5 2.5v11L13 8z" /></svg>
          Run
        </button>
      )}
    </div>
  );
}
