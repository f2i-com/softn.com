/**
 * FileNavigator - Tree view for project files and folders
 */

import React, { useState, useCallback, useLayoutEffect, useMemo, useRef } from 'react';
import { strToU8 } from 'fflate';
import { createPortal } from 'react-dom';
import { useFilesStore } from '../../stores/filesStore';
import { askConfirm } from '../../utils/confirm';
import { useProjectStore } from '../../stores/projectStore';
import { blankLogicFile, dockLogicFile, entryFileId, logicLanguageOf } from '../../utils/logicFiles';
import { useShallow } from 'zustand/react/shallow';
import { useSourceFidelity } from '../../utils/useSourceFidelity';
import type { ProjectFileNode } from '../../types/builder';
import { FileGlyph, type FileGlyphKind } from './fileIcons';
import { PANEL_WIDTHS } from '../../hooks/usePanelsThatFit';
import { COMPONENTS_FOLDER, createComponentFile, pageFolderBeside } from '../../utils/componentFile';
import { ASSETS_FOLDER, PICTURE_PATTERN, addAssetFiles, replaceAsset, replacedWords, replacementAccept } from '../../utils/addAssets';
import { flushHeldPage, renameInProject, type RenameOutcome } from '../../utils/renameInProject';
import { toast } from '../../stores/notificationStore';
import { readBuilderBackendFiles, applyBuilderBackendFiles } from '../../utils/backendFiles';

const BackendEditor = React.lazy(() => import('@softn/editor-shared/BackendEditor'));

const styles: Record<string, React.CSSProperties> = {
  container: {
    height: '100%',
    display: 'flex',
    flexDirection: 'column',
    background: 'var(--ink-2)',
    border: '1px solid var(--line-soft)',
    borderRadius: 10,
    width: PANEL_WIDTHS.files,
    minWidth: PANEL_WIDTHS.files,
  },
  header: {
    padding: '12px 12px 8px',
    borderBottom: '1px solid var(--line-soft)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  // A panel header, matching Components and Properties: the four panels are
  // peers, so they are set alike. Sections INSIDE a panel (Hierarchy, Data)
  // are smaller and dimmer, in sentence case like everything else.
  title: {
    fontFamily: 'var(--display)',
    fontWeight: 700,
    fontSize: 14,
    letterSpacing: '-0.01em',
    color: 'var(--paper)',
  },
  actions: {
    display: 'flex',
    gap: 4,
  },
  quickCreate: {
    padding: 12,
    borderBottom: '1px solid var(--line-soft)',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'stretch',
    gap: 10,
    background: 'var(--ink)',
  },
  quickCreateTop: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  quickCreateLabel: {
    fontSize: 13,
    fontWeight: 600,
    color: 'var(--paper)',
  },
  quickCreateSub: {
    fontFamily: 'var(--mono)',
    fontSize: 11,
    color: 'var(--dim)',
    marginTop: 2,
  },
  quickCreateInput: {
    borderRadius: 8,
    padding: '8px 10px',
    fontSize: 13,
    fontFamily: 'var(--mono)',
    width: '100%',
    minHeight: 36,
  },
  quickCreateActions: {
    display: 'flex',
    justifyContent: 'stretch',
    gap: 8,
  },
  tree: {
    flex: 1,
    overflow: 'auto',
    padding: '8px 0',
  },
  node: {
    display: 'flex',
    alignItems: 'center',
    minHeight: 26,
    padding: '3px 12px',
    cursor: 'pointer',
    userSelect: 'none',
    fontSize: 13,
    color: 'var(--paper)',
    gap: 6,
  },
  nodeHover: {
    background: 'var(--bl-hover)',
  },
  // The open file: the ink, faintly, with a rule. It was mint, which the
  // brand keeps for something running.
  nodeActive: {
    background: 'var(--bl-select)',
    boxShadow: 'inset 2px 0 0 var(--paper)',
    fontWeight: 500,
  },
  // Unsaved is said by the dot at the row's end; the italic it also had
  // was a slant the brand's faces do not ship, drawn by the browser.
  nodeDirty: {},
  icon: {
    width: 18,
    height: 18,
    textAlign: 'center',
    flexShrink: 0,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
  },
  name: {
    flex: 1,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  // The "Source-only" mark is the badge the source view and the canvas use
  // (.bl-badge[data-tone=warn]), so the three surfaces say one thing.
  contextMenu: {
    position: 'fixed',
    background: 'var(--ink-2)',
    border: '1px solid var(--line)',
    borderRadius: 8,
    boxShadow: 'var(--bl-shadow-pop)',
    padding: '4px',
    minWidth: 170,
    zIndex: 1000,
  },
  menuItem: {
    padding: '7px 10px',
    borderRadius: 5,
    cursor: 'pointer',
    fontSize: 13,
    color: 'var(--paper)',
    display: 'flex',
    alignItems: 'center',
    gap: 8,
  },
  menuIcon: {
    width: 16,
    height: 16,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  menuItemHover: {
    background: 'var(--bl-hover)',
  },
  menuItemDanger: {
    color: 'var(--danger)',
  },
  menuItemDisabled: {
    opacity: 0.45,
    cursor: 'not-allowed',
  },
  error: {
    margin: '8px 12px 0',
    padding: '8px 10px',
    borderRadius: 6,
    fontSize: 12,
    lineHeight: 1.4,
    background: 'var(--bl-danger-soft)',
    color: 'var(--paper)',
    border: '1px solid var(--danger)',
    display: 'flex',
    gap: 8,
    alignItems: 'flex-start',
  },
  errorDismiss: {
    marginLeft: 'auto',
    border: 'none',
    background: 'transparent',
    color: 'inherit',
    cursor: 'pointer',
    padding: 0,
    fontSize: 14,
    lineHeight: 1,
  },
  separator: {
    height: 1,
    background: 'var(--line-soft)',
    margin: '4px 0',
  },
  renameInput: {
    flex: 1,
    border: '1px solid var(--line-strong)',
    borderRadius: 4,
    padding: '2px 6px',
    fontSize: 13,
    minWidth: 0,
  },
};

interface ContextMenuState {
  x: number;
  y: number;
  nodeId: string;
  nodeType: 'file' | 'folder';
}

interface FileNavigatorProps {
  onToggleDock?: () => void;
  onFileOpened?: () => void;
}

/** Where a context menu opens, from a pointer or from a row a key was pressed on. */
interface MenuPoint {
  clientX: number;
  clientY: number;
  viaKeyboard?: boolean;
}

/*
 * The tree is one stop for Tab, and the arrow keys move within it, as in the
 * palette and the Hierarchy. Every row was a stop of its own: twenty-six
 * presses of Tab to get past the files of a project of twenty-six. One row
 * holds the stop: the one last moved to, or the open file's, or the first.
 */

/** The tree's rows, in the order they are shown. */
function rowsOf(tree: Element | null): HTMLElement[] {
  return [...(tree?.querySelectorAll<HTMLElement>('[data-file-row]') ?? [])];
}

/** Give the tree's one stop to `holder`, and take it from every other row. */
function holdStop(rows: HTMLElement[], holder: HTMLElement | undefined): void {
  for (const row of rows) row.tabIndex = row === holder ? 0 : -1;
}

/** How deep a row is: 1 for one at the project's root. */
const levelOf = (row: HTMLElement): number => Number(row.getAttribute('aria-level') ?? 1);

/**
 * Move the focus, and the stop with it, from a row: to the one before or
 * after it as they are shown, the first or the last, the folder it is in,
 * or the first thing in it when it is an open folder.
 */
function focusFrom(row: HTMLElement, to: 1 | -1 | 'first' | 'last' | 'parent' | 'child'): void {
  const rows = rowsOf(row.closest('[role="tree"]'));
  const at = rows.indexOf(row);
  const below = rows[at + 1];
  const next =
    to === 'first' ? rows[0]
    : to === 'last' ? rows[rows.length - 1]
    : to === 'parent' ? rows.slice(0, at).reverse().find((before) => levelOf(before) < levelOf(row))
    : to === 'child' ? (below && levelOf(below) > levelOf(row) ? below : undefined)
    : rows[at + to];
  if (!next) return;
  holdStop(rows, next);
  next.focus();
  next.scrollIntoView?.({ block: 'nearest' });
}

interface FileNodeProps {
  node: ProjectFileNode;
  visualProject: boolean;
  depth: number;
  isActive: boolean;
  onSelect: (id: string) => void;
  onContextMenu: (point: MenuPoint, node: ProjectFileNode) => void;
  onRequestRename: (id: string) => void;
  renamingId: string | null;
  onRename: (id: string, name: string) => void;
  onCancelRename: () => void;
  /** Called when a folder opens or closes, so the tree's stop is on a row that is shown. */
  onRowsChanged: () => void;
}

function FileNode({
  node,
  visualProject,
  depth,
  isActive,
  onSelect,
  onContextMenu,
  onRequestRename,
  renamingId,
  onRename,
  onCancelRename,
  onRowsChanged,
}: FileNodeProps) {
  const [isHovered, setIsHovered] = useState(false);
  const [isExpanded, setIsExpanded] = useState(true);
  const [renameValue, setRenameValue] = useState(node.name);
  const rowRef = useRef<HTMLDivElement>(null);
  const { nodes, activeFileId } = useFilesStore((state) => ({
    nodes: state.nodes,
    activeFileId: state.activeFileId,
  }));

  const isRenaming = renamingId === node.id;

  // The rows a folder holds come and go with it; the one that held the stop may be among them.
  const shownOnce = useRef(false);
  useLayoutEffect(() => {
    if (shownOnce.current) onRowsChanged();
    shownOnce.current = true;
  }, [isExpanded, onRowsChanged]);

  // A rename ended from the keyboard leaves the focus on the row, not on the
  // page: the box it was in is gone. One ended by a click elsewhere leaves it
  // where the click put it.
  const wasRenaming = useRef(false);
  useLayoutEffect(() => {
    const ended = wasRenaming.current && !isRenaming;
    wasRenaming.current = isRenaming;
    if (ended && (document.activeElement === null || document.activeElement === document.body)) rowRef.current?.focus();
  }, [isRenaming]);

  // Which editing mode is safe for a .ui file, shown before it is opened.
  // The source view and the canvas carry the badge for the ACTIVE file;
  // here every row carries it, so the creator can see which files the
  // canvas can write back without opening each one to find out. The
  // verdict is the store's cached one when it has it, otherwise assessed
  // lazily by the hook a moment after the source settles; a file with no
  // source yet (new, unsaved) has nothing to assess and gets no mark.
  const uiFile = useFilesStore((state) =>
    visualProject && node.type === 'file' && node.fileType === 'ui' ? state.uiFiles.get(node.id) : undefined
  );
  const { fidelity } = useSourceFidelity(uiFile);
  const sourceOnly = fidelity !== null && !fidelity.lossless;

  const handleClick = useCallback(() => {
    if (node.type === 'folder') {
      setIsExpanded(!isExpanded);
    } else {
      onSelect(node.id);
    }
  }, [node, isExpanded, onSelect]);

  const handleContextMenu = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      onContextMenu(e, node);
    },
    [node, onContextMenu]
  );

  // The tree was mouse-only: rows were plain divs, so no file could be
  // opened, renamed or deleted from the keyboard. Arrows walk the rows,
  // Enter opens, F2 renames, and the menu key (or Shift+F10) opens the menu.
  // Right opens a folder and then goes into it; Left closes it, and from a
  // file or a closed folder goes to the folder it is in.
  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (e.target !== e.currentTarget) return;
      const row = e.currentTarget;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        handleClick();
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        focusFrom(row, e.key === 'ArrowDown' ? 1 : -1);
      } else if (e.key === 'Home' || e.key === 'End') {
        e.preventDefault();
        focusFrom(row, e.key === 'Home' ? 'first' : 'last');
      } else if (e.key === 'ArrowRight' && node.type === 'folder') {
        e.preventDefault();
        if (!isExpanded) setIsExpanded(true);
        else focusFrom(row, 'child');
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        if (node.type === 'folder' && isExpanded) setIsExpanded(false);
        else focusFrom(row, 'parent');
      } else if (e.key === 'F2') {
        e.preventDefault();
        onRequestRename(node.id);
      } else if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
        e.preventDefault();
        const rect = row.getBoundingClientRect();
        onContextMenu({ clientX: rect.left + 24, clientY: rect.bottom, viaKeyboard: true }, node);
      }
    },
    [handleClick, isExpanded, node, onContextMenu, onRequestRename]
  );

  const handleRenameSubmit = useCallback(() => {
    if (renameValue.trim() && renameValue !== node.name) {
      onRename(node.id, renameValue.trim());
    } else {
      onCancelRename();
    }
  }, [node, renameValue, onRename, onCancelRename]);

  const handleRenameKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === 'Enter') {
        handleRenameSubmit();
      } else if (e.key === 'Escape') {
        onCancelRename();
      }
    },
    [handleRenameSubmit, onCancelRename]
  );

  // Get icon based on file type
  const getIcon = (): FileGlyphKind => {
    if (node.type === 'folder') return isExpanded ? 'folder-open' : 'folder';
    if (node.fileType === 'ui') return 'ui';
    if (node.fileType === 'logic') return 'logic';
    if (node.fileType === 'asset' && PICTURE_PATTERN.test(node.name)) return 'image';
    return 'file';
  };

  const nodeStyle: React.CSSProperties = {
    ...styles.node,
    paddingLeft: 12 + depth * 16,
    ...(isHovered && !isActive ? styles.nodeHover : {}),
    ...(isActive ? styles.nodeActive : {}),
    ...(node.isDirty ? styles.nodeDirty : {}),
  };

  return (
    <>
      <div
        ref={rowRef}
        style={nodeStyle}
        role="treeitem"
        // The tree's one stop is given out by the tree (FileNavigator, holdStop).
        tabIndex={-1}
        data-file-row={node.id}
        aria-level={depth + 1}
        aria-selected={node.type === 'file' ? isActive : undefined}
        aria-expanded={node.type === 'folder' ? isExpanded : undefined}
        onClick={handleClick}
        onKeyDown={handleKeyDown}
        onContextMenu={handleContextMenu}
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
      >
        <span style={styles.icon}>
          <FileGlyph kind={getIcon()} />
        </span>
        {isRenaming ? (
          <input
            type="text"
            aria-label={`New name for ${node.name}`}
            value={renameValue}
            onChange={(e) => setRenameValue(e.target.value)}
            onBlur={handleRenameSubmit}
            onKeyDown={handleRenameKeyDown}
            style={styles.renameInput}
            autoFocus
            onClick={(e) => e.stopPropagation()}
          />
        ) : (
          <span style={styles.name}>{node.name}</span>
        )}
        {sourceOnly && (
          <span
            className="bl-badge"
            data-tone="warn"
            style={{ fontSize: 9.5, padding: '0 5px' }}
            data-fidelity="source-only"
            title={`Source-only: the visual editor cannot write this file back.\n${fidelity.reasons.join('\n')}`}
            aria-label="Source-only file"
          >
            source
          </span>
        )}
        {node.isDirty && <span className="bl-dirty-dot" title="Unsaved changes" role="img" aria-label="Unsaved changes" />}
      </div>

      {node.type === 'folder' && isExpanded && node.children && (
        <>
          {node.children.map((childId) => {
            const childNode = nodes.get(childId);
            if (!childNode) return null;
            return (
              <FileNode
                key={childId}
                node={childNode}
                visualProject={visualProject}
                depth={depth + 1}
                isActive={activeFileId === childId}
                onSelect={onSelect}
                onContextMenu={onContextMenu}
                onRequestRename={onRequestRename}
                renamingId={renamingId}
                onRename={onRename}
                onCancelRename={onCancelRename}
                onRowsChanged={onRowsChanged}
              />
            );
          })}
        </>
      )}
    </>
  );
}

/**
 * The files at the project's root, by name: a project written as a site keeps
 * its main page and its code there (`index.html`, `main.js`). Only folders are
 * roots in the store, so these were in the project and in no list.
 */
function rootFilesOf(nodes: Map<string, ProjectFileNode>): string[] {
  return [...nodes.values()]
    .filter((node) => node.type === 'file' && !node.parentId)
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((node) => node.id);
}

export function FileNavigator({ onToggleDock, onFileOpened }: FileNavigatorProps) {
  const [backendFor, setBackendFor] = useState<string | null>(null);
  const backendProject = useProjectStore(s => s.projectId);
  const {
    nodes,
    rootFolders,
    activeFileId,
    openFile,
    createFile,
    createFolder,
    deleteFile,
    deleteFolder,
    deletionRefusedReason,
    uiFiles,
    logicFiles,
  } = useFilesStore(
    useShallow((state) => ({
      nodes: state.nodes,
      rootFolders: state.rootFolders,
      activeFileId: state.activeFileId,
      openFile: state.openFile,
      createFile: state.createFile,
      createFolder: state.createFolder,
      deleteFile: state.deleteFile,
      deleteFolder: state.deleteFolder,
      deletionRefusedReason: state.deletionRefusedReason,
      uiFiles: state.uiFiles,
      logicFiles: state.logicFiles,
    }))
  );
  const rootFileIds = useMemo(() => rootFilesOf(nodes), [nodes]);
  const retainedSource = useProjectStore((state) => state.source);
  const projectFormat = useProjectStore((state) => state.projectFormat);
  const activeExtraPath = useProjectStore((state) => state.activeExtraPath);
  const openExtraFile = useProjectStore((state) => state.openExtraFile);
  const setExtraEntry = useProjectStore((state) => state.setExtraEntry);
  const deleteExtraEntry = useProjectStore((state) => state.deleteExtraEntry);
  const [addingExtra, setAddingExtra] = useState(false);
  const [newExtraPath, setNewExtraPath] = useState('');
  const [showVendorExtras, setShowVendorExtras] = useState(false);

  const { extraPrimary, extraVendor } = useMemo(() => {
    const primary: string[] = [];
    const vendor: string[] = [];
    for (const p of [...retainedSource.extraEntries.keys()].sort((a, b) => a.localeCompare(b))) {
      if (/(?:^|\/)(?:vendor|node_modules)\//i.test(p)) vendor.push(p);
      else primary.push(p);
    }
    return { extraPrimary: primary, extraVendor: vendor };
  }, [retainedSource.extraEntries]);

  // Detect embedded v2 container backend (PHP, Rust, JS/TS, Python) declared in manifest.backend
  // or auto-discovered from project backend files so Builder shows & opens it directly.
  const containerBackend = useMemo(() => {
    const manifest = retainedSource.manifest;
    const raw =
      manifest && typeof manifest === 'object' && manifest.backend && typeof manifest.backend === 'object' && !Array.isArray(manifest.backend)
        ? (manifest.backend as { runtime?: unknown; entry?: unknown; mode?: unknown; routes?: unknown })
        : null;
    if (raw && typeof raw.runtime === 'string' && raw.runtime.trim()) {
      const runtime = raw.runtime.trim().toLowerCase();
      const entry = typeof raw.entry === 'string' ? raw.entry.replace(/^\/+/, '') : '';
      const mode = typeof raw.mode === 'string' ? raw.mode : 'api';
      const routes = Array.isArray(raw.routes) ? raw.routes.filter((r): r is string => typeof r === 'string') : [];
      return { runtime, entry, mode, routes };
    }
    const allPaths = [
      ...[...logicFiles.values()].map((f) => f.path.replace(/^\/+/, '')),
      ...extraPrimary,
    ];
    const phpEntry = allPaths.find((p) => /^(?:server\/public\/index\.php|backend\/public\/index\.php|backend\/index\.php|server\/index\.php|index\.php)$/i.test(p))
      ?? allPaths.find((p) => /\.php$/i.test(p));
    if (phpEntry) return { runtime: 'php', entry: phpEntry, mode: 'api', routes: ['/api/'] };
    const rustEntry = allPaths.find((p) => /^(?:server\/src\/main\.rs|backend\/src\/main\.rs|src\/main\.rs)$/i.test(p));
    if (rustEntry) return { runtime: 'rust', entry: rustEntry, mode: 'api', routes: ['/api/'] };
    return null;
  }, [retainedSource.manifest, logicFiles, extraPrimary]);

  const openPathInBuilder = useCallback(
    (targetPath: string) => {
      const clean = targetPath.replace(/^\/+/, '');
      for (const lf of logicFiles.values()) {
        if (lf.path.replace(/^\/+/, '') === clean) {
          openExtraFile(null);
          openFile(lf.id);
          onFileOpened?.();
          return true;
        }
      }
      for (const uf of uiFiles.values()) {
        if (uf.path.replace(/^\/+/, '') === clean) {
          openExtraFile(null);
          openFile(uf.id);
          onFileOpened?.();
          return true;
        }
      }
      if (retainedSource.extraEntries.has(clean)) {
        openExtraFile(clean);
        onFileOpened?.();
        return true;
      }
      return false;
    },
    [logicFiles, uiFiles, retainedSource.extraEntries, openExtraFile, openFile, onFileOpened]
  );

  const pageAction = projectFormat === 'web' ? 'New HTML page' : 'New UI file';
  const codeAction = projectFormat === 'web' ? 'New code file' : 'New logic file';

  // A logic file named without an extension takes the project's language,
  // which is the language of the logic its entry file links: an app's logic
  // is all one language, and the runtime refuses one that mixes them.
  const entryLogic = dockLogicFile(null, uiFiles, logicFiles, entryFileId(uiFiles, retainedSource));
  const hasTypeScript = useMemo(
    () => [...logicFiles.values()].some((f) => /\.(?:tsx?|mts)$/i.test(f.path)),
    [logicFiles]
  );
  const hasPython = useMemo(
    () => [...logicFiles.values()].some((f) => /\.py$/i.test(f.path)),
    [logicFiles]
  );
  const logicExtension =
    projectFormat === 'web'
      ? hasPython
        ? '.py'
        : hasTypeScript
          ? '.ts'
          : '.js'
      : entryLogic && logicLanguageOf(entryLogic.path) === 'python'
        ? '.py'
        : '.logic';

  // What the last file action was refused for, said where it was asked. The
  // store refuses a name that is taken, a .py name Python cannot import, and
  // deleting the entry file or the logic it links.
  const [fileError, setFileError] = useState<string | null>(null);
  const attempt = useCallback((action: () => void): boolean => {
    try {
      action();
      setFileError(null);
      return true;
    } catch (e) {
      setFileError(e instanceof Error ? e.message : String(e));
      return false;
    }
  }, []);

  // A new file among those kept beside the tree, opened. `setExtraEntry` writes over what is at
  // its path, which is what an edit wants and a new file never does.
  const createExtraFile = useCallback((rawPath: string) => {
    const path = rawPath.trim().replace(/^\/+/, '').replace(/\/+/g, '/');
    if (useProjectStore.getState().source.extraEntries.has(path) || useFilesStore.getState().getNodeByPath(path)) {
      throw new Error(`${path} already exists. Choose another name.`);
    }
    openExtraFile(setExtraEntry(path, strToU8(blankLogicFile(path))));
  }, [openExtraFile, setExtraEntry]);

  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [menuHoveredItem, setMenuHoveredItem] = useState<string | null>(null);
  const [quickCreateType, setQuickCreateType] = useState<'ui' | 'logic' | 'folder' | null>(null);
  const [quickCreateName, setQuickCreateName] = useState('');
  // A new UI file is a page of its own, or a component: a page made to be
  // used inside others, with no App around it (utils/componentFile.ts).
  const [quickCreateAs, setQuickCreateAs] = useState<'page' | 'component'>('page');
  const [quickCreateParentPath, setQuickCreateParentPath] = useState<string | null>(null);

  const handleSelect = useCallback(
    (id: string) => {
      openExtraFile(null);
      openFile(id);
      onFileOpened?.();
    },
    [openExtraFile, openFile, onFileOpened]
  );

  // Which row holds the tree's one stop. The row last moved to keeps it
  // while it is shown; opening a file gives it to that file's row; failing
  // both, the first row has it.
  const treeRef = useRef<HTMLDivElement>(null);
  const lastFocusedId = useRef<string | null>(null);
  const openedId = useRef(activeFileId);
  const syncStop = useCallback(() => {
    const rows = rowsOf(treeRef.current);
    const rowFor = (id: string | null) => (id ? rows.find((row) => row.dataset.fileRow === id) : undefined);
    holdStop(rows, rowFor(lastFocusedId.current) ?? rowFor(openedId.current) ?? rows[0]);
  }, []);
  // After every drawing: rows come and go with files made, deleted and renamed.
  useLayoutEffect(() => {
    if (openedId.current !== activeFileId) {
      openedId.current = activeFileId;
      lastFocusedId.current = null;
    }
    syncStop();
  });
  const handleTreeFocus = useCallback((event: React.FocusEvent<HTMLDivElement>) => {
    const row = (event.target as HTMLElement).closest<HTMLElement>('[data-file-row]');
    if (!row) return;
    lastFocusedId.current = row.dataset.fileRow ?? null;
    holdStop(rowsOf(event.currentTarget), row);
  }, []);

  const menuRef = React.useRef<HTMLDivElement | null>(null);
  /** The row a keyboard-opened menu returns focus to. */
  const menuOpenerRef = React.useRef<HTMLElement | null>(null);

  const handleContextMenu = useCallback((point: MenuPoint, node: ProjectFileNode) => {
    menuOpenerRef.current = point.viaKeyboard && document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setContextMenu({
      x: point.clientX,
      y: point.clientY,
      nodeId: node.id,
      nodeType: node.type,
    });
  }, []);

  const closeContextMenu = useCallback(() => {
    setContextMenu(null);
    setMenuHoveredItem(null);
    const opener = menuOpenerRef.current;
    menuOpenerRef.current = null;
    if (opener?.isConnected) opener.focus();
  }, []);

  // A menu opened from the keyboard takes focus, so its items can be reached.
  React.useEffect(() => {
    if (!contextMenu || !menuOpenerRef.current) return;
    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])')?.focus();
  }, [contextMenu]);

  const handleMenuKeyDown = useCallback((e: React.KeyboardEvent<HTMLDivElement>) => {
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    const index = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'Escape' || e.key === 'Tab') {
      e.preventDefault();
      e.stopPropagation();
      closeContextMenu();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      items[(index + step + items.length) % items.length]?.focus();
    } else if ((e.key === 'Enter' || e.key === ' ') && index >= 0) {
      e.preventDefault();
      items[index].click();
    }
  }, [closeContextMenu]);

  const resolveDefaultParentPath = useCallback(
    (type: 'ui' | 'logic' | 'folder') => {
      const activeNode = activeFileId ? nodes.get(activeFileId) : null;
      if (activeNode?.type === 'folder') {
        return activeNode.path;
      }
      // Beside the open file when it is the same kind; a logic file made
      // while a UI file is open belongs with the logic, not in ui/.
      if (activeNode?.type === 'file' && (type === 'folder' || activeNode.fileType === type)) {
        return activeNode.path.split('/').slice(0, -1).join('/');
      }
      if (projectFormat === 'web') return '';
      if (type === 'logic') return 'logic';
      return 'ui';
    },
    [activeFileId, nodes, projectFormat]
  );

  const handleQuickCreateStart = useCallback((type: 'ui' | 'logic' | 'folder', parentPath?: string) => {
    setFileError(null);
    setQuickCreateType(type);
    setQuickCreateName('');
    setQuickCreateAs('page');
    setQuickCreateParentPath(parentPath || null);
  }, []);

  const handleQuickCreateCancel = useCallback(() => {
    setQuickCreateType(null);
    setQuickCreateName('');
    setQuickCreateParentPath(null);
  }, []);

  // Where the file being made will go: one answer, for the form to say and
  // for the file to be made at. A folder asked for from a folder's menu is
  // that folder. Otherwise a component goes with the components, and a
  // page beside the open file, unless that is a component: a page made
  // while one was open landed among the components (pageFolderBeside).
  const quickCreateFolder = useCallback((): string => {
    if (!quickCreateType) return '';
    if (quickCreateParentPath) return quickCreateParentPath;
    const beside = resolveDefaultParentPath(quickCreateType);
    if (projectFormat === 'web' || quickCreateType !== 'ui') return beside;
    return quickCreateAs === 'component' ? COMPONENTS_FOLDER : pageFolderBeside(beside);
  }, [quickCreateType, quickCreateParentPath, quickCreateAs, projectFormat, resolveDefaultParentPath]);

  const handleQuickCreateSubmit = useCallback(() => {
    if (!quickCreateType) return;
    const trimmed = quickCreateName.trim();
    if (!trimmed) return;

    const parentPath = quickCreateFolder();
    // A refused name keeps the form open, with the reason under it.
    const created = attempt(() => {
      if (quickCreateType === 'folder') {
        createFolder(parentPath, trimmed);
      } else if (projectFormat !== 'web' && quickCreateType === 'ui' && quickCreateAs === 'component') {
        // In the folder asked for from a folder's menu, and with the other components otherwise.
        createComponentFile(trimmed, parentPath);
      } else if (quickCreateType === 'ui') {
        const uiName = projectFormat === 'web'
          ? (/\.(?:html?|ui)$/i.test(trimmed) ? trimmed : `${trimmed}.html`)
          : (trimmed.endsWith('.ui') ? trimmed : `${trimmed}.ui`);
        createFile(parentPath, uiName, 'ui');
      } else {
        // Backend & non-frontend files (PHP, Rust, SQL, TOML, YAML, .htaccess, or anything under server/ / backend/)
        // stay directly editable in the main tree for v2 Web Containers (matching bundleLoader.ts),
        // and go into `source.extraEntries` for classic `.ui` projects.
        const isBackendExt =
          /\.(?:php|phtml|rs|go|c|cpp|h|hpp|sql|toml|ya?ml|ini|conf|cfg|sh|bash|zsh)$/i.test(trimmed) ||
          /(?:^|\/)(?:\.htaccess|dockerfile|makefile)$/i.test(trimmed);
        const targetPath = parentPath ? `${parentPath}/${trimmed}` : trimmed;
        if (projectFormat !== 'web' && (isBackendExt || /^(?:server|backend)\//i.test(targetPath))) {
          createExtraFile(targetPath);
          return;
        }
        // `.php`, `.sql`, `.rs`, `.py`, `.ts`, `.js`, `.css`, `.json`, etc. keep their explicit extension when typed.
        const named = projectFormat === 'web'
          ? (isBackendExt || /\.(?:m?js|cjs|tsx?|mts|jsx|vue|py|css|json|md|txt|logic)$/i.test(trimmed) ? trimmed : `${trimmed}${logicExtension}`)
          : (/\.(logic|py)$/i.test(trimmed) ? trimmed : `${trimmed}${logicExtension}`);
        openExtraFile(null);
        createFile(parentPath, named, 'logic');
      }
    });
    if (!created) return;

    handleQuickCreateCancel();
    if (quickCreateType !== 'folder') onFileOpened?.();
  }, [
    quickCreateType,
    quickCreateAs,
    quickCreateName,
    quickCreateFolder,
    createFolder,
    createFile,
    createExtraFile,
    openExtraFile,
    handleQuickCreateCancel,
    onFileOpened,
    attempt,
    logicExtension,
    projectFormat,
  ]);

  const handleNewUIFile = useCallback(() => {
    if (!contextMenu) return;
    const node = nodes.get(contextMenu.nodeId);
    if (!node) return;

    const parentPath =
      node.type === 'folder' ? node.path : node.path.split('/').slice(0, -1).join('/');
    handleQuickCreateStart('ui', parentPath);
    closeContextMenu();
  }, [contextMenu, nodes, handleQuickCreateStart, closeContextMenu]);

  const handleNewLogicFile = useCallback(() => {
    if (!contextMenu) return;
    const node = nodes.get(contextMenu.nodeId);
    if (!node) return;

    const parentPath =
      node.type === 'folder' ? node.path : node.path.split('/').slice(0, -1).join('/');
    handleQuickCreateStart('logic', parentPath);
    closeContextMenu();
  }, [contextMenu, nodes, handleQuickCreateStart, closeContextMenu]);

  const handleNewFolder = useCallback(() => {
    if (!contextMenu) return;
    const node = nodes.get(contextMenu.nodeId);
    if (!node) return;

    const parentPath =
      node.type === 'folder' ? node.path : node.path.split('/').slice(0, -1).join('/');
    handleQuickCreateStart('folder', parentPath);
    closeContextMenu();
  }, [contextMenu, nodes, handleQuickCreateStart, closeContextMenu]);

  // A picture, or any other file the app is to carry, from the person's
  // computer (utils/addAssets.ts). Nothing in the Builder could add one.
  const assetInput = useRef<HTMLInputElement>(null);
  const assetFolder = useRef(ASSETS_FOLDER);
  const pickAssets = useCallback((folder: string) => {
    assetFolder.current = folder;
    assetInput.current?.click();
  }, []);
  const takeAssets = useCallback(
    async (picked: File[]) => {
      if (picked.length === 0) return;
      const { added, refused } = await addAssetFiles(picked, assetFolder.current);
      setFileError(refused.length > 0 ? refused.join(' ') : null);
      // The first of them is opened, so that what was added is seen.
      if (added.length > 0) openFile(added[0].id);
    },
    [openFile]
  );

  const handleAddAssets = useCallback(() => {
    if (!contextMenu) return;
    const node = nodes.get(contextMenu.nodeId);
    if (!node || node.type !== 'folder') return;
    closeContextMenu();
    pickAssets(node.path);
  }, [contextMenu, nodes, closeContextMenu, pickAssets]);

  // Another file from the person's computer in place of a picture or other
  // asset, under the path it has, so the pages that ask for it go on finding
  // it (utils/addAssets.ts, replaceAsset). It was delete, then add again
  // under a name that had to come out the same.
  const replaceInput = useRef<HTMLInputElement>(null);
  const replacingId = useRef<string | null>(null);
  const handleReplaceStart = useCallback(() => {
    if (!contextMenu) return;
    const node = nodes.get(contextMenu.nodeId);
    if (!node || node.fileType !== 'asset') return;
    closeContextMenu();
    replacingId.current = node.id;
    const input = replaceInput.current;
    if (!input) return;
    // The picker is asked for the kind of file the name says.
    input.accept = replacementAccept(node.path);
    input.click();
  }, [contextMenu, nodes, closeContextMenu]);
  const takeReplacement = useCallback(async (file: File | undefined) => {
    const id = replacingId.current;
    if (!file || !id) return;
    const result = await replaceAsset(id, file);
    // What is refused is said here, where it was asked; what was done, as a save is.
    setFileError(result.outcome === 'refused' ? result.reason : null);
    const said = replacedWords(result, file.name);
    if (said) (result.outcome === 'replaced' ? toast.success : toast.info)(said);
  }, []);

  const handleRenameStart = useCallback(() => {
    if (!contextMenu) return;
    setRenamingId(contextMenu.nodeId);
    closeContextMenu();
  }, [contextMenu, closeContextMenu]);

  const handleRename = useCallback(
    (id: string, newName: string) => {
      const node = nodes.get(id);
      if (!node) return;

      // A page names a picture by its path, and that path follows the rename
      // now, as a page's imports and its logic always did (utils/
      // renameInProject.ts): in the pages, in the logic and on the canvas, as
      // one step that Undo takes back. It used to be left as it was, and all
      // this could do was say which pages would not find the picture.
      let outcome: RenameOutcome | null = null;
      attempt(() => {
        outcome = renameInProject(id, newName);
      });
      setRenamingId(null);
      const done = outcome as RenameOutcome | null;
      if (done && done.followed.length > 0) {
        const count = done.followed.length;
        const who = count <= 3 ? done.followed.join(', ') : `${done.followed.slice(0, 2).join(', ')} and ${count - 2} more`;
        toast.success(`${who} ${count === 1 ? 'asks' : 'ask'} for ${node.type === 'folder' ? 'what is in it' : 'it'} as ${done.to} now. Undo gives the old name back.`);
      }
    },
    [nodes, attempt]
  );

  const handleDelete = useCallback(async () => {
    if (!contextMenu) return;
    const nodeId = contextMenu.nodeId;
    const node = nodes.get(nodeId);
    if (!node) return;

    // The pages that use it are named in the question: one that imports a
    // deleted file is left importing nothing, and the export writes it so.
    // Asked of the pages as they are now, the one on the canvas with them.
    flushHeldPage();
    const users = useFilesStore.getState().usersOf(nodeId);
    const left = users.length === 0
      ? ''
      : `\n\n${users.join(', ')} ${users.length === 1 ? 'uses' : 'use'} ${node.type === 'folder' ? 'what is in it' : 'it'}, and will be left pointing at a file that is not there.`;
    const confirmMsg =
      (node.type === 'folder'
        ? `Delete folder "${node.name}" and all its contents?`
        : `Delete file "${node.name}"?`) + left;

    // The menu goes before the question; what is deleted is what was asked about, if it is still there.
    closeContextMenu();
    const yes = await askConfirm(confirmMsg, {
      title: node.type === 'folder' ? 'Delete folder' : 'Delete file', confirmLabel: 'Delete', danger: true,
    });
    if (!yes || !useFilesStore.getState().nodes.has(nodeId)) return;
    attempt(() => {
      if (node.type === 'folder') {
        deleteFolder(nodeId);
      } else {
        deleteFile(nodeId);
      }
    });
  }, [contextMenu, nodes, deleteFile, deleteFolder, closeContextMenu, attempt]);

  // Close context menu when clicking outside
  React.useEffect(() => {
    const handleClickOutside = () => {
      if (contextMenu) {
        closeContextMenu();
      }
    };

    document.addEventListener('click', handleClickOutside);
    return () => document.removeEventListener('click', handleClickOutside);
  }, [contextMenu, closeContextMenu]);

  const renderContextMenu = () => {
    if (!contextMenu) return null;

    const node = nodes.get(contextMenu.nodeId);
    const isFolder = node?.type === 'folder';
    // The entry file and the logic it links, found as export finds them:
    // they used to be recognised by the ids a new project gives them, so an
    // opened app's entry file offered Delete, and export then refused the app.
    const deleteRefused = deletionRefusedReason(contextMenu.nodeId);

    return (
      <div
        ref={menuRef}
        role="menu"
        aria-label={node ? `${node.name} actions` : 'File actions'}
        style={{
          ...styles.contextMenu,
          left: Math.min(contextMenu.x, window.innerWidth - 190),
          // A folder's menu is six items long: kept whole above the window's foot.
          top: Math.min(contextMenu.y, window.innerHeight - (isFolder ? 240 : 200)),
        }}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleMenuKeyDown}
      >
        {isFolder && (
          <>
            <div
              style={{
                ...styles.menuItem,
                ...(menuHoveredItem === 'newUI' ? styles.menuItemHover : {}),
              }}
              onClick={handleNewUIFile}
              role="menuitem"
              tabIndex={-1}
              onMouseEnter={() => setMenuHoveredItem('newUI')}
              onMouseLeave={() => setMenuHoveredItem(null)}
            >
              <span style={styles.menuIcon}>
                <FileGlyph kind="ui" />
              </span>
              {pageAction}
            </div>
            <div
              style={{
                ...styles.menuItem,
                ...(menuHoveredItem === 'newLogic' ? styles.menuItemHover : {}),
              }}
              onClick={handleNewLogicFile}
              role="menuitem"
              tabIndex={-1}
              onMouseEnter={() => setMenuHoveredItem('newLogic')}
              onMouseLeave={() => setMenuHoveredItem(null)}
            >
              <span style={styles.menuIcon}>
                <FileGlyph kind="logic" />
              </span>
              {codeAction}
            </div>
            <div
              style={{
                ...styles.menuItem,
                ...(menuHoveredItem === 'newFolder' ? styles.menuItemHover : {}),
              }}
              onClick={handleNewFolder}
              role="menuitem"
              tabIndex={-1}
              onMouseEnter={() => setMenuHoveredItem('newFolder')}
              onMouseLeave={() => setMenuHoveredItem(null)}
            >
              <span style={styles.menuIcon}>
                <FileGlyph kind="folder" />
              </span>
              New folder
            </div>
            <div
              style={{
                ...styles.menuItem,
                ...(menuHoveredItem === 'addAssets' ? styles.menuItemHover : {}),
              }}
              onClick={handleAddAssets}
              role="menuitem"
              tabIndex={-1}
              data-action="add-assets-here"
              onMouseEnter={() => setMenuHoveredItem('addAssets')}
              onMouseLeave={() => setMenuHoveredItem(null)}
            >
              <span style={styles.menuIcon}>
                <FileGlyph kind="image" />
              </span>
              Add a picture or file
            </div>
            <div style={styles.separator} />
          </>
        )}
        <div
          style={{
            ...styles.menuItem,
            ...(menuHoveredItem === 'rename' ? styles.menuItemHover : {}),
          }}
          onClick={handleRenameStart}
              role="menuitem"
              tabIndex={-1}
          onMouseEnter={() => setMenuHoveredItem('rename')}
          onMouseLeave={() => setMenuHoveredItem(null)}
        >
          Rename
        </div>
        {node?.fileType === 'asset' && (
          <div
            style={{
              ...styles.menuItem,
              ...(menuHoveredItem === 'replace' ? styles.menuItemHover : {}),
            }}
            onClick={handleReplaceStart}
            role="menuitem"
            tabIndex={-1}
            data-action="replace-asset"
            title="Put another file in its place, under the same name"
            onMouseEnter={() => setMenuHoveredItem('replace')}
            onMouseLeave={() => setMenuHoveredItem(null)}
          >
            Replace…
          </div>
        )}
        {deleteRefused ? (
          <div
            style={{ ...styles.menuItem, ...styles.menuItemDisabled }}
            title={deleteRefused}
            role="menuitem"
            tabIndex={-1}
            aria-disabled="true"
          >
            Delete
          </div>
        ) : (
          <div
            style={{
              ...styles.menuItem,
              ...styles.menuItemDanger,
              ...(menuHoveredItem === 'delete' ? styles.menuItemHover : {}),
            }}
            onClick={handleDelete}
              role="menuitem"
              tabIndex={-1}
            onMouseEnter={() => setMenuHoveredItem('delete')}
            onMouseLeave={() => setMenuHoveredItem(null)}
          >
            Delete
          </div>
        )}
      </div>
    );
  };

  return (
    <div style={styles.container}>
      {backendFor === backendProject && createPortal(<React.Suspense fallback={null}><BackendEditor
        readFiles={readBuilderBackendFiles} applyFiles={applyBuilderBackendFiles} onClose={() => setBackendFor(null)}
      /></React.Suspense>, document.getElementById('root') ?? document.body)}
      <div style={styles.header}>
        <span style={styles.title}>Files</span>
        <div style={styles.actions}>
          <button type="button" className="bl-mini" aria-label="FormLogic backend" title="Edit FormLogic tables & API backend" onClick={() => setBackendFor(backendProject)}>API</button>
          <button
            className="bl-mini"
            onClick={() => handleQuickCreateStart('ui')}
            title={pageAction}
            aria-label={pageAction}
          >
            <FileGlyph kind="ui" size={12} />
          </button>
          <button
            className="bl-mini"
            onClick={() => handleQuickCreateStart('logic')}
            title={codeAction}
            aria-label={codeAction}
          >
            <FileGlyph kind="logic" size={12} />
          </button>
          <button
            className="bl-mini"
            onClick={() => handleQuickCreateStart('folder')}
            title="New folder"
            aria-label="New folder"
          >
            <FileGlyph kind="folder" size={12} />
          </button>
          <button
            className="bl-mini"
            onClick={() => pickAssets(ASSETS_FOLDER)}
            title="Add a picture or file"
            aria-label="Add a picture or file"
            data-action="add-assets"
          >
            <FileGlyph kind="image" size={12} />
          </button>
          <input
            ref={assetInput}
            type="file"
            multiple
            hidden
            tabIndex={-1}
            aria-hidden="true"
            data-add-assets-input=""
            onChange={(e) => {
              const picked = [...(e.target.files ?? [])];
              // Emptied, so that the same file can be picked again.
              e.target.value = '';
              void takeAssets(picked);
            }}
          />
          <input
            ref={replaceInput}
            type="file"
            hidden
            tabIndex={-1}
            aria-hidden="true"
            data-replace-asset-input=""
            onChange={(e) => {
              const picked = e.target.files?.[0];
              // Emptied, so that the same file can be picked again.
              e.target.value = '';
              void takeReplacement(picked);
            }}
          />
          {onToggleDock && (
            <button
              className="bl-mini"
              onClick={onToggleDock}
              title="Hide the files panel"
              aria-label="Hide files panel"
            >
              Hide
            </button>
          )}
        </div>
      </div>
      {containerBackend && (
        <div
          data-container-backend-banner=""
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 6,
            padding: '6px 10px',
            borderBottom: '1px solid var(--line-soft)',
            background: 'var(--ink-2)',
            fontSize: 11.5,
          }}
        >
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              minWidth: 0,
              overflow: 'hidden',
            }}
            title={`Sandboxed ${containerBackend.runtime.toUpperCase()} backend (${containerBackend.mode}): ${containerBackend.entry}${containerBackend.routes.length ? ` · routes ${containerBackend.routes.join(', ')}` : ''}`}
          >
            <span
              className="bl-badge"
              data-tone="code"
              style={{ fontSize: 10, padding: '1px 5px', flexShrink: 0, textTransform: 'uppercase' }}
            >
              {containerBackend.runtime}
            </span>
            <span
              style={{
                fontFamily: 'var(--mono)',
                color: 'var(--paper)',
                overflow: 'hidden',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              }}
            >
              {containerBackend.entry || 'backend'}
            </span>
          </span>
          {containerBackend.entry && (
            <button
              type="button"
              className="bl-mini"
              style={{ flexShrink: 0 }}
              onClick={() => {
                if (!openPathInBuilder(containerBackend.entry)) {
                  setAddingExtra(true);
                  setNewExtraPath(containerBackend.entry);
                }
              }}
            >
              Edit
            </button>
          )}
        </div>
      )}
      {quickCreateType && (
        <div style={styles.quickCreate}>
          <div style={styles.quickCreateTop}>
            <div>
              <div style={styles.quickCreateLabel}>
                {quickCreateType === 'folder' ? 'New folder' : quickCreateType === 'ui' ? pageAction : codeAction}
              </div>
              <div style={styles.quickCreateSub}>
                {`in ${quickCreateFolder()}/`}
              </div>
            </div>
            <button className="bl-close" style={{ width: 28, height: 28, fontSize: 18 }} onClick={handleQuickCreateCancel} aria-label="Cancel">
              ×
            </button>
          </div>
          {quickCreateType === 'ui' && projectFormat !== 'web' && (
            <div role="radiogroup" aria-label="Kind of UI file" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4, marginBottom: 8 }}>
              {(['page', 'component'] as const).map((kind) => (
                <button
                  key={kind}
                  type="button"
                  role="radio"
                  aria-checked={quickCreateAs === kind}
                  data-new-file-kind={kind}
                  className={quickCreateAs === kind ? 'bl-btn bl-btn-sm bl-btn-primary' : 'bl-btn bl-btn-sm'}
                  onClick={() => setQuickCreateAs(kind)}
                  title={kind === 'page' ? 'A page of its own, with an App around what it holds' : 'A page made to be used inside other pages: no App of its own'}
                >
                  {kind === 'page' ? 'Page' : 'Component'}
                </button>
              ))}
            </div>
          )}
          <input
            type="text"
            aria-label={quickCreateType === 'folder' ? 'Folder name' : 'File name'}
            style={styles.quickCreateInput}
            value={quickCreateName}
            onChange={(e) => setQuickCreateName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                handleQuickCreateSubmit();
              }
              if (e.key === 'Escape') {
                e.preventDefault();
                handleQuickCreateCancel();
              }
            }}
            placeholder={
              quickCreateType === 'folder'
                ? 'Folder name'
                : quickCreateType === 'ui'
                  ? projectFormat === 'web' ? 'about.html' : 'Component.ui'
                  : `utils${logicExtension}`
            }
            autoFocus
          />
          <div style={styles.quickCreateActions}>
            <button className="bl-btn bl-btn-sm" style={{ flex: 1 }} onClick={handleQuickCreateCancel}>
              Cancel
            </button>
            <button className="bl-btn bl-btn-sm bl-btn-primary" style={{ flex: 1 }} onClick={handleQuickCreateSubmit}>
              Create
            </button>
          </div>
        </div>
      )}
      {fileError && (
        <div style={styles.error} role="alert">
          <span>{fileError}</span>
          <button style={styles.errorDismiss} onClick={() => setFileError(null)} aria-label="Dismiss message">
            ×
          </button>
        </div>
      )}
      <div
        ref={treeRef}
        style={styles.tree}
        key={`tree-${rootFolders.length}-${nodes.size}`}
        role="tree"
        aria-label="Project files"
        onFocus={handleTreeFocus}
      >
        {[...rootFolders, ...rootFileIds].map((folderId) => {
          const folder = nodes.get(folderId);
          if (!folder) return null;
          return (
            <FileNode
              key={folderId}
              node={folder}
              visualProject={projectFormat !== 'web'}
              depth={0}
              isActive={activeExtraPath === null && activeFileId === folderId}
              onSelect={handleSelect}
              onContextMenu={handleContextMenu}
              onRequestRename={setRenamingId}
              renamingId={renamingId}
              onRename={handleRename}
              onCancelRename={() => setRenamingId(null)}
              onRowsChanged={syncStop}
            />
          );
        })}
      </div>
      <div
        data-extra-files-section=""
        style={{
          borderTop: '1px solid var(--line-soft)',
          padding: '8px 0',
          maxHeight: '42%',
          overflow: 'auto',
          flexShrink: 0,
          background: 'var(--ink-2)',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '0 12px 6px',
            gap: 6,
          }}
        >
          <span
            style={{
              fontSize: 11,
              fontWeight: 600,
              letterSpacing: '0.03em',
              textTransform: 'uppercase',
              color: 'var(--dim)',
            }}
          >
            Backend &amp; other files{extraPrimary.length + extraVendor.length > 0 ? ` (${extraPrimary.length + extraVendor.length})` : ''}
          </span>
          <button
            type="button"
            className="bl-mini"
            data-action="add-extra-file"
            title="Add a backend or project file (e.g. server/index.php, server/main.rs, Cargo.toml)"
            aria-label="Add backend or project file"
            onClick={() => {
              setAddingExtra((v) => !v);
              setNewExtraPath('');
            }}
          >
            +
          </button>
        </div>
        {addingExtra && (
          <div style={{ padding: '0 12px 8px', display: 'flex', flexDirection: 'column', gap: 6 }}>
            <input
              type="text"
              aria-label="Backend or project file path"
              style={styles.quickCreateInput}
              placeholder="server/index.php or backend/main.rs"
              value={newExtraPath}
              onChange={(e) => setNewExtraPath(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  const clean = newExtraPath.trim();
                  if (!clean) return;
                  const ok = attempt(() => createExtraFile(clean));
                  if (ok) {
                    setAddingExtra(false);
                    setNewExtraPath('');
                  }
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  setAddingExtra(false);
                  setNewExtraPath('');
                }
              }}
              autoFocus
            />
            <div style={{ display: 'flex', gap: 6 }}>
              <button
                type="button"
                className="bl-btn bl-btn-sm"
                style={{ flex: 1 }}
                onClick={() => {
                  setAddingExtra(false);
                  setNewExtraPath('');
                }}
              >
                Cancel
              </button>
              <button
                type="button"
                className="bl-btn bl-btn-sm bl-btn-primary"
                style={{ flex: 1 }}
                onClick={() => {
                  const clean = newExtraPath.trim();
                  if (!clean) return;
                  const ok = attempt(() => createExtraFile(clean));
                  if (ok) {
                    setAddingExtra(false);
                    setNewExtraPath('');
                  }
                }}
              >
                Create
              </button>
            </div>
          </div>
        )}
        {extraPrimary.length === 0 && extraVendor.length === 0 ? (
          <div style={{ padding: '2px 12px 4px', fontSize: 11.5, color: 'var(--dimmer)' }}>
            PHP, Rust, SQL, TOML &amp; server files appear here.
          </div>
        ) : (
          <div>
            {extraPrimary.map((entryPath) => {
              const isOpen = activeExtraPath === entryPath;
              const ext = entryPath.split('.').pop()?.toUpperCase() ?? '';
              return (
                <div
                  key={entryPath}
                  data-extra-file={entryPath}
                  style={{
                    ...styles.node,
                    ...(isOpen ? styles.nodeActive : {}),
                    fontSize: 12,
                    padding: '2px 8px 2px 12px',
                  }}
                  title={entryPath}
                >
                  <button
                    type="button"
                    onClick={() => openExtraFile(entryPath)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 6,
                      flex: 1,
                      minWidth: 0,
                      border: 'none',
                      background: 'transparent',
                      color: 'inherit',
                      textAlign: 'left',
                      font: 'inherit',
                      cursor: 'pointer',
                      padding: '2px 0',
                    }}
                  >
                    <span style={{ ...styles.name, fontFamily: 'var(--mono)' }}>{entryPath}</span>
                    {ext && ext.length <= 5 && (
                      <span style={{ fontSize: 9.5, fontFamily: 'var(--mono)', color: 'var(--dimmer)', flexShrink: 0 }}>
                        {ext}
                      </span>
                    )}
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete ${entryPath}`}
                    title={`Delete ${entryPath}`}
                    style={{
                      border: 'none',
                      background: 'transparent',
                      color: 'var(--dimmer)',
                      cursor: 'pointer',
                      fontSize: 13,
                      padding: '0 2px',
                      lineHeight: 1,
                    }}
                    onClick={() => {
                      void askConfirm(`Delete "${entryPath}" from this project?`, {
                        title: 'Delete file',
                        confirmLabel: 'Delete',
                        danger: true,
                      }).then((yes) => {
                        if (yes) deleteExtraEntry(entryPath);
                      });
                    }}
                  >
                    ×
                  </button>
                </div>
              );
            })}
            {extraVendor.length > 0 && (
              <div style={{ marginTop: 4 }}>
                <button
                  type="button"
                  onClick={() => setShowVendorExtras((v) => !v)}
                  style={{
                    width: '100%',
                    textAlign: 'left',
                    border: 'none',
                    background: 'transparent',
                    color: 'var(--dim)',
                    fontSize: 11.5,
                    padding: '4px 12px',
                    cursor: 'pointer',
                  }}
                >
                  {showVendorExtras ? '▾' : '▸'} Dependencies ({extraVendor.length} vendor files)
                </button>
                {showVendorExtras &&
                  extraVendor.map((entryPath) => (
                    <div
                      key={entryPath}
                      data-extra-file={entryPath}
                      role="button"
                      tabIndex={0}
                      onClick={() => openExtraFile(entryPath)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || e.key === ' ') {
                          e.preventDefault();
                          openExtraFile(entryPath);
                        }
                      }}
                      style={{
                        ...styles.node,
                        ...(activeExtraPath === entryPath ? styles.nodeActive : {}),
                        paddingLeft: 20,
                        fontSize: 11.5,
                      }}
                      title={entryPath}
                    >
                      <span style={{ ...styles.name, fontFamily: 'var(--mono)' }}>{entryPath}</span>
                    </div>
                  ))}
              </div>
            )}
          </div>
        )}
      </div>
      {renderContextMenu()}
    </div>
  );
}
