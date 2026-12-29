/**
 * FileNavigator - Tree view for project files and folders
 */

import React, { useState, useCallback, useLayoutEffect, useMemo, useRef } from 'react';
import { strToU8 } from 'fflate';
import { createPortal } from 'react-dom';
import { useFilesStore } from '../../stores/filesStore';
import { askConfirm } from '../../utils/confirm';
import { useProjectStore } from '../../stores/projectStore';
import { useUnsavedMarks } from '../../stores/deviceCopyStore';
import { blankLogicFile, dockLogicFile, entryFileId, logicLanguageOf } from '../../utils/logicFiles';
import { useShallow } from 'zustand/react/shallow';
import { useSourceFidelity } from '../../utils/useSourceFidelity';
import type { ProjectFileNode } from '../../types/builder';
import { Glyph, fileKind, type GlyphName } from '../../../../shared/fileGlyphs';
import { AddMenu, HideButton, SETTINGS_GROUP, type MenuAction } from '@softn/editor-shared/Workbench';
import { PANEL_WIDTHS } from '../../hooks/usePanelsThatFit';
import { COMPONENTS_FOLDER, createComponentFile, pageFolderBeside } from '../../utils/componentFile';
import { ASSETS_FOLDER, addAssetFiles, replaceAsset, replacedWords, replacementAccept } from '../../utils/addAssets';
import { flushHeldPage, renameInProject, type RenameOutcome } from '../../utils/renameInProject';
import { toast } from '../../stores/notificationStore';
import { applyBuilderApiFiles, applyBuilderBackendFiles, readBuilderApiFiles, readBuilderBackendFiles, readBuilderBinaryFiles } from '../../utils/backendFiles';
import { settingsFilesOf } from '../../utils/settingsFiles';
import '../../styles/files.css';

const BackendEditor = React.lazy(() => import('@softn/editor-shared/BackendEditor'));
const ApiEditor = React.lazy(() => import('@softn/editor-shared/ApiEditor'));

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
    fontSize: 12,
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
  renameInput: {
    flex: 1,
    border: '1px solid var(--line-strong)',
    borderRadius: 4,
    padding: '2px 6px',
    fontSize: 13,
    minWidth: 0,
  },
};

/** Where the menu of a row is open, and what it is of: one of the project's files or folders, or a file kept beside them. */
type ContextMenuState = { x: number; y: number } & ({ nodeId: string } | { extraPath: string });

/** What "+ Add" and a folder's menu make by name. */
type NewKind = 'ui' | 'logic' | 'folder' | 'backend';

/**
 * Backend files kept beside the project's own (`source.extraEntries`), which
 * are shown in the tree with the rest: they were a list of their own under it,
 * and a page and the PHP that serves it were looked for in two places. What
 * else is kept there (a site's other files, and what a package manager
 * installed) is listed under the tree when there is any.
 */
const BACKEND_FOLDER = /^(?:backend|server)\//i;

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

interface TreeRowProps {
  /** What the tree knows the row by. */
  id: string;
  name: string;
  depth: number;
  glyph: GlyphName;
  /** The open file. Not said of a folder. */
  active?: boolean;
  /** A folder, open or closed. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  onSelect?: () => void;
  onRename?: () => void;
  onMenu?: (point: MenuPoint) => void;
  /** In place of the name, while it is being changed. */
  field?: React.ReactNode;
  children?: React.ReactNode;
}

/**
 * A row of the tree. Every one can be reached and pressed from the keyboard:
 * arrows walk the rows, Enter opens, F2 renames, and the menu key (or
 * Shift+F10) opens the menu. Right opens a folder and then goes into it; Left
 * closes it, and from a file or a closed folder goes to the folder it is in.
 * The "..." of the row under the pointer opens the same menu, which had only a
 * right-click: a phone has none.
 */
const TreeRow = React.forwardRef<HTMLDivElement, TreeRowProps>(function TreeRow(
  { id, name, depth, glyph, active, open, onOpenChange, onSelect, onRename, onMenu, field, children },
  ref
) {
  const folder = open !== undefined;
  const press = () => (folder ? onOpenChange?.(!open) : onSelect?.());
  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.target !== e.currentTarget) return;
    const row = e.currentTarget;
    if (e.key === 'Enter' || e.key === ' ') {
      press();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      focusFrom(row, e.key === 'ArrowDown' ? 1 : -1);
    } else if (e.key === 'Home' || e.key === 'End') {
      focusFrom(row, e.key === 'Home' ? 'first' : 'last');
    } else if (e.key === 'ArrowRight' && folder) {
      if (!open) onOpenChange?.(true);
      else focusFrom(row, 'child');
    } else if (e.key === 'ArrowLeft') {
      if (folder && open) onOpenChange?.(false);
      else focusFrom(row, 'parent');
    } else if (e.key === 'F2' && onRename) {
      onRename();
    } else if (onMenu && (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey))) {
      const rect = row.getBoundingClientRect();
      onMenu({ clientX: rect.left + 24, clientY: rect.bottom, viaKeyboard: true });
    } else {
      return;
    }
    e.preventDefault();
  };

  return (
    <div
      ref={ref}
      className="wb-file"
      style={{ paddingLeft: 12 + depth * 16 }}
      role="treeitem"
      // The tree's one stop is given out by the tree (FileNavigator, holdStop).
      tabIndex={-1}
      data-file-row={id}
      aria-level={depth + 1}
      aria-selected={folder ? undefined : active}
      data-open={(!folder && active) || undefined}
      aria-expanded={open}
      onClick={press}
      onKeyDown={handleKeyDown}
      onContextMenu={onMenu && ((e) => {
        e.preventDefault();
        onMenu(e);
      })}
    >
      <Glyph name={glyph} />
      {field || <span className="wb-file-name">{name}</span>}
      {children}
      {onMenu && !field && (
        <button
          type="button"
          className="wb-icon"
          tabIndex={-1}
          aria-label={`${name}: actions`}
          title="Actions"
          onClick={(e) => {
            e.stopPropagation();
            const rect = e.currentTarget.getBoundingClientRect();
            onMenu({ clientX: rect.left, clientY: rect.bottom + 2 });
          }}
        >
          <Glyph name="more" />
        </button>
      )}
    </div>
  );
});

interface FileNodeProps {
  node: ProjectFileNode;
  /** Backend files kept beside the project's own: what is in this folder is drawn in it. */
  extras: ExtraRowsProps;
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
  extras,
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
  const [isExpanded, setIsExpanded] = useState(true);
  const [renameValue, setRenameValue] = useState(node.name);
  const unsavedMarks = useUnsavedMarks();
  const rowRef = useRef<HTMLDivElement>(null);
  const { nodes, activeFileId } = useFilesStore((state) => ({
    nodes: state.nodes,
    activeFileId: state.activeFileId,
  }));
  const extraOpen = useProjectStore((state) => state.activeExtraPath !== null);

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

  const folder = node.type === 'folder';

  return (
    <>
      <TreeRow
        ref={rowRef}
        id={node.id}
        name={node.name}
        depth={depth}
        glyph={folder ? (isExpanded ? 'folder-open' : 'folder') : fileKind(node.path).glyph}
        active={isActive}
        open={folder ? isExpanded : undefined}
        onOpenChange={setIsExpanded}
        onSelect={() => onSelect(node.id)}
        onRename={() => onRequestRename(node.id)}
        onMenu={(point) => onContextMenu(point, node)}
        field={isRenaming && (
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
        )}
      >
        {sourceOnly && (
          <span
            className="bl-badge"
            data-tone="warn"
            style={{ padding: '0 5px' }}
            data-fidelity="source-only"
            title={`Source-only: the visual editor cannot write this file back.\n${fidelity.reasons.join('\n')}`}
            aria-label="Source-only file"
          >
            source
          </span>
        )}
        {node.isDirty && unsavedMarks && <span className="bl-dirty-dot" title="Unsaved changes" role="img" aria-label="Unsaved changes" />}
      </TreeRow>

      {folder && isExpanded && (
        <>
          {node.children?.map((childId) => {
            const childNode = nodes.get(childId);
            if (!childNode) return null;
            return (
              <FileNode
                key={childId}
                node={childNode}
                extras={extras}
                visualProject={visualProject}
                depth={depth + 1}
                isActive={!extraOpen && activeFileId === childId}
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
          <ExtraRows {...extras} under={node.path.replace(/^\/+/, '') + '/'} depth={depth + 1} />
        </>
      )}
    </>
  );
}

interface ExtraRowsProps {
  /** Every backend file kept beside the project's own, by path. */
  paths: string[];
  /** The folders the project has of its own, by path: what is in one of those is drawn there. */
  folders: ReadonlySet<string>;
  /** The folder whose files these are, with its slash; '' for the project itself. */
  under: string;
  depth: number;
  activePath: string | null;
  onSelect: (path: string) => void;
  onContextMenu: (point: MenuPoint, path: string) => void;
  onRowsChanged: () => void;
}

/** The backend files in one folder, and the folders in it that only they make. */
function ExtraRows(props: ExtraRowsProps) {
  const { paths, folders, under, depth, activePath, onSelect, onContextMenu } = props;
  const inside = paths.filter((path) => path.startsWith(under)).map((path) => path.slice(under.length));
  const made = [...new Set(inside.filter((name) => name.includes('/')).map((name) => name.slice(0, name.indexOf('/'))))]
    .filter((name) => !folders.has(under + name));
  return (
    <>
      {made.map((name) => <ExtraFolder key={name} {...props} under={`${under}${name}/`} name={name} />)}
      {inside.filter((name) => !name.includes('/')).map((name) => (
        <TreeRow
          key={name}
          id={`extra:${under}${name}`}
          name={name}
          depth={depth}
          glyph={fileKind(under + name).glyph}
          active={activePath === under + name}
          onSelect={() => onSelect(under + name)}
          onMenu={(point) => onContextMenu(point, under + name)}
        />
      ))}
    </>
  );
}

function ExtraFolder({ name, ...props }: ExtraRowsProps & { name: string }) {
  const [open, setOpen] = useState(true);
  const shownOnce = useRef(false);
  const { onRowsChanged } = props;
  useLayoutEffect(() => {
    if (shownOnce.current) onRowsChanged();
    shownOnce.current = true;
  }, [open, onRowsChanged]);
  return (
    <>
      <TreeRow id={`extra:${props.under}`} name={name} depth={props.depth} glyph={open ? 'folder-open' : 'folder'} open={open} onOpenChange={setOpen} />
      {open && <ExtraRows {...props} depth={props.depth + 1} />}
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

/** A file kept beside the tree, by its whole path. */
function ExtraRow({ path, depth = 0, open, onOpen, onDelete }: { path: string; depth?: number; open: boolean; onOpen: (path: string) => void; onDelete?: (path: string) => void }) {
  return (
    <div className="wb-file" style={{ paddingLeft: 12 + depth * 16 }} data-extra-file={path} data-open={open || undefined} title={path}>
      <Glyph name={fileKind(path).glyph} />
      <button type="button" className="bl-file-path" aria-current={open || undefined} onClick={() => onOpen(path)}>{path}</button>
      {onDelete && (
        <button type="button" className="wb-icon" aria-label={`Delete ${path}`} title="Delete" onClick={() => onDelete(path)}>
          <Glyph name="delete" size={14} />
        </button>
      )}
    </div>
  );
}

/** Files that are there and are seldom opened, under one name and closed to begin with. */
function FileGroup({ name, paths, open, onOpenChange, activePath, onSelect }: {
  name: string; paths: string[]; open: boolean; onOpenChange: (open: boolean) => void; activePath: string | null; onSelect: (path: string) => void;
}) {
  return (
    <>
      <button type="button" className="wb-file" data-group="" aria-expanded={open} onClick={() => onOpenChange(!open)}>
        <Glyph name="chevron" size={12} />
        {name}
      </button>
      {open && paths.map((path) => <ExtraRow key={path} path={path} depth={1} open={activePath === path} onOpen={onSelect} />)}
    </>
  );
}

export function FileNavigator({ onToggleDock, onFileOpened }: FileNavigatorProps) {
  const [backendFor, setBackendFor] = useState<string | null>(null);
  const [apiFor, setApiFor] = useState<string | null>(null);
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
  const [showVendorExtras, setShowVendorExtras] = useState(false);
  const permissions = useProjectStore((state) => state.permissions);
  const settingsFiles = useMemo(() => settingsFilesOf(permissions), [permissions]);
  const [showSettings, setShowSettings] = useState(false);

  const { extraBackend, extraOther, extraVendor } = useMemo(() => {
    const backend: string[] = [];
    const other: string[] = [];
    const vendor: string[] = [];
    for (const p of [...retainedSource.extraEntries.keys()].sort((a, b) => a.localeCompare(b))) {
      if (/(?:^|\/)(?:vendor|node_modules)\//i.test(p)) vendor.push(p);
      else (BACKEND_FOLDER.test(p) ? backend : other).push(p);
    }
    return { extraBackend: backend, extraOther: other, extraVendor: vendor };
  }, [retainedSource.extraEntries]);
  const folderPaths = useMemo(
    () => new Set([...nodes.values()].filter((node) => node.type === 'folder').map((node) => node.path.replace(/^\/+/, ''))),
    [nodes]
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
  // A web project's own files hold its backend, as they do when it is opened (bundleLoader.ts);
  // FormLogic's server code, and all of a classic project's, is kept beside them.
  const createBackendFile = useCallback((rawPath: string) => {
    const path = rawPath.replace(/^\/+/, '').replace(/\/+/g, '/');
    const at = path.lastIndexOf('/');
    if (projectFormat !== 'web' || at < 0 || !BACKEND_FOLDER.test(path) || /^server\/.*\.(?:logic|sql)$/i.test(path)) {
      createExtraFile(path);
      return;
    }
    createFile(path.slice(0, at), path.slice(at + 1), 'logic');
    openExtraFile(null);
  }, [projectFormat, createExtraFile, createFile, openExtraFile]);

  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [quickCreateType, setQuickCreateType] = useState<NewKind | null>(null);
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
  const shownId = activeExtraPath === null ? activeFileId : `extra:${activeExtraPath}`;
  const openedId = useRef(shownId);
  const syncStop = useCallback(() => {
    const rows = rowsOf(treeRef.current);
    const rowFor = (id: string | null) => (id ? rows.find((row) => row.dataset.fileRow === id) : undefined);
    holdStop(rows, rowFor(lastFocusedId.current) ?? rowFor(openedId.current) ?? rows[0]);
  }, []);
  // After every drawing: rows come and go with files made, deleted and renamed.
  useLayoutEffect(() => {
    if (openedId.current !== shownId) {
      openedId.current = shownId;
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

  const openMenu = useCallback((point: MenuPoint, of: { nodeId: string } | { extraPath: string }) => {
    menuOpenerRef.current = point.viaKeyboard && document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setContextMenu({ x: point.clientX, y: point.clientY, ...of });
  }, []);
  const handleContextMenu = useCallback((point: MenuPoint, node: ProjectFileNode) => openMenu(point, { nodeId: node.id }), [openMenu]);

  const closeContextMenu = useCallback(() => {
    setContextMenu(null);
    const opener = menuOpenerRef.current;
    menuOpenerRef.current = null;
    if (opener?.isConnected) opener.focus();
  }, []);

  // Escape closes the menu and not the sheet the panel is in on a phone, which listens on the document.
  React.useEffect(() => {
    if (!contextMenu) return;
    const leave = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      closeContextMenu();
    };
    window.addEventListener('keydown', leave, true);
    return () => window.removeEventListener('keydown', leave, true);
  }, [contextMenu, closeContextMenu]);

  // A menu opened from the keyboard takes focus, so its items can be reached.
  React.useEffect(() => {
    if (!contextMenu || !menuOpenerRef.current) return;
    menuRef.current?.querySelector<HTMLElement>('[role="menuitem"]:not([aria-disabled="true"])')?.focus();
  }, [contextMenu]);

  const handleMenuKeyDown = useCallback((e: React.KeyboardEvent<HTMLDivElement>) => {
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]')];
    const index = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'Tab') {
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
    (type: Exclude<NewKind, 'backend'>) => {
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

  const handleQuickCreateStart = useCallback((type: NewKind, parentPath?: string) => {
    setFileError(null);
    setQuickCreateType(type);
    // A backend file is asked for by its whole path, begun with the folder such files are in.
    const paths = [...useFilesStore.getState().nodes.values()].map((node) => node.path.replace(/^\/+/, '')).concat(extraBackend);
    const inServer = paths.some((path) => /^server\//i.test(path)) && !paths.some((path) => /^backend\//i.test(path));
    setQuickCreateName(type === 'backend' ? (inServer ? 'server/' : 'backend/') : '');
    setQuickCreateAs('page');
    setQuickCreateParentPath(parentPath || null);
  }, [extraBackend]);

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
    if (!quickCreateType || quickCreateType === 'backend') return '';
    if (quickCreateParentPath) return quickCreateParentPath;
    const beside = resolveDefaultParentPath(quickCreateType);
    if (projectFormat === 'web' || quickCreateType !== 'ui') return beside;
    return quickCreateAs === 'component' ? COMPONENTS_FOLDER : pageFolderBeside(beside);
  }, [quickCreateType, quickCreateParentPath, quickCreateAs, projectFormat, resolveDefaultParentPath]);

  const handleQuickCreateSubmit = useCallback(() => {
    if (!quickCreateType) return;
    const trimmed = quickCreateName.trim();
    if (!trimmed || (quickCreateType === 'backend' && trimmed.endsWith('/'))) return;

    const parentPath = quickCreateFolder();
    // A refused name keeps the form open, with the reason under it.
    const created = attempt(() => {
      if (quickCreateType === 'folder') {
        createFolder(parentPath, trimmed);
      } else if (quickCreateType === 'backend') {
        createBackendFile(trimmed);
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
    createBackendFile,
    openExtraFile,
    handleQuickCreateCancel,
    onFileOpened,
    attempt,
    logicExtension,
    projectFormat,
  ]);

  /** The file or folder the open menu is of. */
  const menuNode = contextMenu && 'nodeId' in contextMenu ? nodes.get(contextMenu.nodeId) : undefined;
  const createInside = (type: NewKind) => {
    const folder = menuNode?.path;
    closeContextMenu();
    handleQuickCreateStart(type, folder);
  };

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

  const addAssetsInside = () => {
    const folder = menuNode?.path ?? ASSETS_FOLDER;
    closeContextMenu();
    pickAssets(folder);
  };

  // Another file from the person's computer in place of a picture or other
  // asset, under the path it has, so the pages that ask for it go on finding
  // it (utils/addAssets.ts, replaceAsset). It was delete, then add again
  // under a name that had to come out the same.
  const replaceInput = useRef<HTMLInputElement>(null);
  const replacingId = useRef<string | null>(null);
  const handleReplaceStart = () => {
    const node = menuNode;
    if (!node) return;
    closeContextMenu();
    replacingId.current = node.id;
    const input = replaceInput.current;
    if (!input) return;
    // The picker is asked for the kind of file the name says.
    input.accept = replacementAccept(node.path);
    input.click();
  };
  const takeReplacement = useCallback(async (file: File | undefined) => {
    const id = replacingId.current;
    if (!file || !id) return;
    const result = await replaceAsset(id, file);
    // What is refused is said here, where it was asked; what was done, as a save is.
    setFileError(result.outcome === 'refused' ? result.reason : null);
    const said = replacedWords(result, file.name);
    if (said) (result.outcome === 'replaced' ? toast.success : toast.info)(said);
  }, []);

  const handleRenameStart = () => {
    setRenamingId(menuNode?.id ?? null);
    closeContextMenu();
  };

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

  const handleDeleteExtra = async (path: string) => {
    closeContextMenu();
    if (await askConfirm(`Delete file "${path}"?`, { title: 'Delete file', confirmLabel: 'Delete', danger: true })) deleteExtraEntry(path);
  };

  const handleDelete = async () => {
    const node = menuNode;
    if (!node) return;
    const nodeId = node.id;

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
  };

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
    const isFolder = menuNode?.type === 'folder';
    const extraPath = 'extraPath' in contextMenu ? contextMenu.extraPath : null;
    if (!menuNode && extraPath === null) return null;
    // The entry file and the logic it links, found as export finds them:
    // they used to be recognised by the ids a new project gives them, so an
    // opened app's entry file offered Delete, and export then refused the app.
    const deleteRefused = menuNode ? deletionRefusedReason(menuNode.id) : null;
    const item = (label: string, glyph: GlyphName, onSelect: () => void, more: { action?: string; title?: string; danger?: boolean; refused?: boolean } = {}) => (
      <button
        type="button"
        className="wb-menu-item"
        role="menuitem"
        tabIndex={-1}
        data-action={more.action}
        data-tone={more.danger ? 'danger' : undefined}
        title={more.title}
        aria-disabled={more.refused || undefined}
        onClick={more.refused ? undefined : onSelect}
      >
        <Glyph name={glyph} />
        <span className="wb-menu-label">{label}</span>
      </button>
    );

    return (
      <div
        ref={menuRef}
        className="wb-menu"
        role="menu"
        aria-label={`${menuNode?.name ?? extraPath} actions`}
        style={{
          position: 'fixed',
          zIndex: 1000,
          left: Math.max(8, Math.min(contextMenu.x, window.innerWidth - 220)),
          // A folder's menu is six items long: kept whole above the window's foot.
          top: Math.min(contextMenu.y, window.innerHeight - (isFolder ? 240 : 130)),
        }}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleMenuKeyDown}
      >
        {isFolder && (
          <>
            {item(pageAction, 'page', () => createInside('ui'))}
            {item(codeAction, 'logic', () => createInside('logic'))}
            {item('New folder', 'folder', () => createInside('folder'))}
            {item('Add a picture or file', 'picture', addAssetsInside, { action: 'add-assets-here' })}
            <div className="wb-menu-rule" role="separator" />
          </>
        )}
        {menuNode && item('Rename', 'rename', handleRenameStart)}
        {menuNode?.fileType === 'asset' &&
          item('Replace…', 'add', handleReplaceStart, { action: 'replace-asset', title: 'Put another file in its place, under the same name' })}
        {extraPath !== null
          ? item('Delete', 'delete', () => void handleDeleteExtra(extraPath), { danger: true })
          : item('Delete', 'delete', () => void handleDelete(), deleteRefused ? { refused: true, title: deleteRefused } : { danger: true })}
      </div>
    );
  };

  // One labelled button in place of the seven that stood over the files: six drawings and "API",
  // one of them the drawing app.js has, and a "+" of its own under the tree for the backend.
  const add: MenuAction[] = [
    { id: 'add-page', label: 'Page', icon: <Glyph name="page" />, title: pageAction, onSelect: () => handleQuickCreateStart('ui') },
    { id: 'add-code', label: 'Code file', icon: <Glyph name="logic" />, title: codeAction, onSelect: () => handleQuickCreateStart('logic') },
    { id: 'add-assets', label: 'Picture or other file', icon: <Glyph name="picture" />, onSelect: () => pickAssets(ASSETS_FOLDER) },
    { id: 'add-folder', label: 'Folder', icon: <Glyph name="folder" />, onSelect: () => handleQuickCreateStart('folder') },
    { id: 'add-backend-file', label: 'Backend file', icon: <Glyph name="server" />, group: true, onSelect: () => handleQuickCreateStart('backend') },
    { id: 'edit-api', label: 'App tables and API', icon: <Glyph name="data" />, onSelect: () => setApiFor(backendProject) },
    { id: 'edit-backend', label: 'FormLogic tables and API', icon: <Glyph name="data" />, onSelect: () => setBackendFor(backendProject) },
  ];
  const extras: ExtraRowsProps = {
    paths: extraBackend, folders: folderPaths, under: '', depth: 0, activePath: activeExtraPath, onRowsChanged: syncStop,
    onSelect: (path) => {
      openExtraFile(path);
      onFileOpened?.();
    },
    onContextMenu: (point, path) => openMenu(point, { extraPath: path }),
  };
  const newTitle = { ui: pageAction, logic: codeAction, folder: 'New folder', backend: 'New backend file' };

  return (
    <div style={styles.container}>
      {apiFor === backendProject && createPortal(<React.Suspense fallback={null}><ApiEditor
        readFiles={readBuilderApiFiles} readBinaryFiles={readBuilderBinaryFiles} applyFiles={applyBuilderApiFiles} onClose={() => setApiFor(null)}
      /></React.Suspense>, document.getElementById('root') ?? document.body)}
      {backendFor === backendProject && createPortal(<React.Suspense fallback={null}><BackendEditor
        readFiles={readBuilderBackendFiles} applyFiles={applyBuilderBackendFiles} onClose={() => setBackendFor(null)}
      /></React.Suspense>, document.getElementById('root') ?? document.body)}
      <div className="wb-panel-head">
        <h2 className="wb-panel-title">Files</h2>
        <div className="wb-panel-tools">
          <AddMenu items={add} />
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
          {onToggleDock && <HideButton panel="files" onHide={onToggleDock} />}
        </div>
      </div>
      {quickCreateType && (
        <div style={styles.quickCreate}>
          <div style={styles.quickCreateTop}>
            <div>
              <div style={styles.quickCreateLabel}>
                {newTitle[quickCreateType]}
              </div>
              {quickCreateType !== 'backend' && (
                <div style={styles.quickCreateSub}>
                  {`in ${quickCreateFolder()}/`}
                </div>
              )}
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
            aria-label={quickCreateType === 'folder' ? 'Folder name' : quickCreateType === 'backend' ? 'Backend file path' : 'File name'}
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
                : quickCreateType === 'backend'
                  ? 'backend/index.php'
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
      {/* One list to scroll: the tree, and what is kept beside it. */}
      <div className="bl-file-list">
        <div
          ref={treeRef}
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
                extras={extras}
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
          <ExtraRows {...extras} />
        </div>
        <section className="bl-file-others" data-extra-files-section="" aria-label="Other files">
          {extraOther.length > 0 && <h3 className="bl-eyebrow">Other files</h3>}
          {extraOther.map((path) => (
            <ExtraRow key={path} path={path} open={activeExtraPath === path} onOpen={extras.onSelect} onDelete={handleDeleteExtra} />
          ))}
          {extraVendor.length > 0 && (
            <FileGroup name="Dependencies" paths={extraVendor} open={showVendorExtras} onOpenChange={setShowVendorExtras} activePath={activeExtraPath} onSelect={extras.onSelect} />
          )}
          <FileGroup name={SETTINGS_GROUP} paths={settingsFiles} open={showSettings} onOpenChange={setShowSettings} activePath={activeExtraPath} onSelect={extras.onSelect} />
        </section>
      </div>
      {renderContextMenu()}
    </div>
  );
}
