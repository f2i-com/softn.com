/**
 * TreeView - Component hierarchy tree
 */

import React, { memo, useState, useCallback } from 'react';
import { useCanvasStore } from '../../stores/canvasStore';
import { useHistoryStore } from '../../stores/historyStore';
import { blockHeaderText } from '../../utils/sourceGenerator';
import { elementLabel } from '../../utils/blocks';
import { focusCandidatesAfterDelete, focusFirstDrawn } from '../../utils/focusAfterDelete';
import type { CanvasElement } from '../../types/builder';

const styles: Record<string, React.CSSProperties> = {
  // Its height is the column's to give (App.tsx): the rows scroll inside it.
  container: {
    background: 'var(--ink-2)',
    borderTop: '1px solid var(--line-soft)',
    overflow: 'auto',
    minHeight: 0,
  },
  // A section inside the Properties panel: small and dim, sentence case.
  header: {
    padding: '8px 16px',
    borderBottom: '1px solid var(--line-soft)',
    fontWeight: 600,
    fontSize: 12,
    color: 'var(--dim)',
    position: 'sticky' as const,
    top: 0,
    background: 'var(--ink-2)',
    zIndex: 1,
  },
  tree: {
    padding: '6px 0',
  },
  emptyHint: {
    padding: '2px 16px 10px 28px',
    fontSize: 12,
    lineHeight: 1.5,
    color: 'var(--dim)',
  },
};

interface TreeNodeProps {
  id: string;
  depth: number;
}

// Its height is the class's (.bl-tree-row, builder.css): a line, and a finger's 44 pixels where the pointer is one.
const nodeBaseStyle: React.CSSProperties = {
  display: 'flex',
  alignItems: 'center',
  padding: '2px 8px',
  cursor: 'pointer',
  fontSize: 13,
  color: 'var(--paper)',
  transition: 'background 0.15s',
};

const nodeHoverStyle: React.CSSProperties = {
  background: 'var(--bl-hover)',
};

// The ink, faintly, with a rule. It was mint with dark-blue text, which the
// dark theme could not read and the brand keeps for something running.
const nodeSelectedStyle: React.CSSProperties = {
  background: 'var(--bl-select)',
  boxShadow: 'inset 2px 0 0 var(--paper)',
  fontWeight: 600,
};

/** Move focus to the hierarchy row before or after this one, as shown. */
function focusSiblingRow(row: HTMLElement, step: 1 | -1): void {
  const tree = row.closest('[role="tree"]');
  const rows = [...(tree?.querySelectorAll<HTMLElement>('[data-hierarchy-row]') ?? [])];
  rows[rows.indexOf(row) + step]?.focus();
}

/**
 * One row, and the rows under it. A row reads its own element and whether it
 * is selected, and nothing else, so that a press on one draws two rows and
 * not the whole tree: in a page of a thousand elements each selection drew
 * them all.
 */
const TreeNode = memo(function TreeNode({ id, depth }: TreeNodeProps) {
  const element = useCanvasStore((state) => state.elements.get(id));
  return element ? <TreeRow element={element} depth={depth} /> : null;
});

function TreeRow({ element, depth }: { element: CanvasElement; depth: number }) {
  const [isExpanded, setIsExpanded] = useState(true);
  const [isHovered, setIsHovered] = useState(false);

  const isSelected = useCanvasStore((state) => state.selectedIds.includes(element.id));
  // With nothing selected, Tab comes to the first row.
  const isFirstStop = useCanvasStore((state) => depth === 0 && state.selectedIds.length === 0);
  const { selectElement, deleteElement } = useCanvasStore.getState();
  const hasChildren = element.children.length > 0;

  const handleClick = useCallback(
    (e: React.MouseEvent) => {
      e.stopPropagation();
      selectElement(element.id, e.shiftKey);
    },
    [element.id, selectElement]
  );

  const handleToggle = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    setIsExpanded((prev) => !prev);
  }, []);

  /** Delete this element, and put the focus on the row beside it rather than on the document's body. */
  const deleteRow = useCallback(
    (row: HTMLElement | null) => {
      const tree = row?.closest<HTMLElement>('[role="tree"]') ?? null;
      const { elements, rootId } = useCanvasStore.getState();
      const candidates = focusCandidatesAfterDelete(elements, [element.id]);
      useHistoryStore.getState().push(elements, rootId);
      deleteElement(element.id);
      focusFirstDrawn(candidates, (id) => tree?.querySelector<HTMLElement>(`[data-hierarchy-row="${id}"]`) ?? null);
    },
    [element.id, deleteElement]
  );

  const handleDelete = useCallback(
    (e: React.MouseEvent<HTMLElement>) => {
      e.stopPropagation();
      if (element.parentId) deleteRow(e.currentTarget.closest<HTMLElement>('[data-hierarchy-row]'));
    },
    [element.parentId, deleteRow]
  );

  // Rows walk like the canvas tree: arrows move, Enter selects (Shift adds),
  // left and right fold, Delete removes. They were mouse-only before.
  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (e.target !== e.currentTarget) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        selectElement(element.id, e.shiftKey);
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        focusSiblingRow(e.currentTarget, e.key === 'ArrowDown' ? 1 : -1);
      } else if (e.key === 'ArrowLeft' && hasChildren && isExpanded) {
        e.preventDefault();
        setIsExpanded(false);
      } else if (e.key === 'ArrowRight' && hasChildren && !isExpanded) {
        e.preventDefault();
        setIsExpanded(true);
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && element.parentId) {
        e.preventDefault();
        e.stopPropagation();
        deleteRow(e.currentTarget);
      }
    },
    [element.id, element.parentId, hasChildren, isExpanded, selectElement, deleteRow]
  );

  const nodeStyle: React.CSSProperties = {
    ...nodeBaseStyle,
    paddingLeft: 8 + depth * 16,
    ...(isHovered && !isSelected ? nodeHoverStyle : {}),
    ...(isSelected ? nodeSelectedStyle : {}),
  };

  return (
    <div>
      <div
        style={nodeStyle}
        className="bl-tree-row"
        role="treeitem"
        tabIndex={isSelected || isFirstStop ? 0 : -1}
        data-hierarchy-row={element.id}
        aria-level={depth + 1}
        aria-selected={isSelected}
        aria-expanded={hasChildren ? isExpanded : undefined}
        onKeyDown={handleKeyDown}
        onClick={handleClick}
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
      >
        {hasChildren ? (
          <button
            type="button"
            tabIndex={-1}
            onClick={handleToggle}
            aria-label={isExpanded ? 'Collapse' : 'Expand'}
            className="bl-tree-toggle"
            style={{ transform: isExpanded ? 'rotate(90deg)' : undefined }}
          >
            ›
          </button>
        ) : (
          // As wide as the button a row with children has, whatever that is under a finger.
          <span className="bl-tree-toggle" />
        )}

        {/* A block is named by its header line — `#if (open)`, `#each (item in
            items)` — so the tree reads as the source does; a bare `#if` said
            nothing about which branch this was. */}
        <span
          style={{
            flex: 1,
            marginLeft: 4,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            ...(element.block ? { fontFamily: 'var(--mono)', fontWeight: 400, color: 'var(--coral)' } : {}),
          }}
          data-tree-label={element.block ? 'block' : 'component'}
        >
          {blockHeaderText(element) ?? elementLabel(element)}
        </span>

        {/* On the row the pointer is over, and on the selected one: a finger hovers over nothing. */}
        {element.parentId && (isHovered || isSelected) && (
          <button
            type="button"
            tabIndex={-1}
            onClick={handleDelete}
            className="bl-tree-delete"
            title="Delete (Del)"
            aria-label={`Delete ${elementLabel(element)}`}
          >
            ×
          </button>
        )}
      </div>

      {hasChildren && isExpanded && (
        <div>
          {element.children.map((childId) => <TreeNode key={childId} id={childId} depth={depth + 1} />)}
        </div>
      )}
    </div>
  );
}

interface TreeViewProps {
  /**
   * Under Properties the tree is a section that folds to its heading, so the
   * properties can have the column: given, the heading is the button that
   * folds it.
   */
  collapsed?: boolean;
  onToggle?: () => void;
  /** In a sheet of its own, on a phone: the way to put the sheet away. */
  onClose?: () => void;
}

export function TreeView({ collapsed = false, onToggle, onClose }: TreeViewProps) {
  const rootId = useCanvasStore((state) => state.rootId);
  // The page's own <App> is the tree's root, not one of its elements.
  const count = useCanvasStore((state) => state.elements.size - 1);
  const drawn = useCanvasStore((state) => state.elements.has(state.rootId));
  const empty = useCanvasStore((state) => !state.elements.get(state.rootId)?.children.length);

  if (!drawn) return null;

  return (
    <div style={styles.container} className="bl-section">
      {onToggle ? (
        <button type="button" className="bl-section-head" onClick={onToggle} aria-expanded={!collapsed} data-section="hierarchy">
          <span id="builder-hierarchy-title">Hierarchy</span>
          <span className="bl-section-count">{count}</span>
          <span className="bl-section-chevron" aria-hidden="true">›</span>
        </button>
      ) : (
        <div style={styles.header} className={onClose ? 'bl-section-bar' : undefined}>
          <span id="builder-hierarchy-title">Hierarchy</span>
          {onClose && (
            <button type="button" className="bl-mini" onClick={onClose} aria-label="Hide hierarchy">
              Hide
            </button>
          )}
        </div>
      )}
      {!collapsed && (
      <div style={styles.tree} role="tree" aria-labelledby="builder-hierarchy-title">
        <TreeNode id={rootId} depth={0} />
        {/* A tree of one node says nothing about how to grow it. */}
        {empty && (
          <div style={styles.emptyHint} data-tree-empty>
            Empty so far. Add a component to the page, and it appears here.
          </div>
        )}
      </div>
      )}
    </div>
  );
}
