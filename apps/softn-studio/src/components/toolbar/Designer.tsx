import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { createStore, useStore } from 'zustand';
import { AuthoringWorkspace } from '@softn/editor-shared/AuthoringWorkspace';
import { editors, installedEditors, type EditorId, type Snapshot } from '@softn/editor-shared/authoring';
import { designerProject, designerRecords } from '../../lib/designerProject';
import { confirmLeaveDraft } from '../../lib/handEdit';
import { useAIStore, useVFSStore, useWorkspaceStore } from '../../stores';
import { Icon } from '../common/Icon';

// Toolbar and mobile menu swap at the breakpoint. Keep the session (including
// the exact file revision used to open the designer) independent of both.
type Session = {
  project: Snapshot;
  trigger: HTMLElement | null;
  id: ReturnType<typeof useWorkspaceStore.getState>['projectId'];
  files: ReturnType<typeof useVFSStore.getState>['files'];
};
const session = createStore<Session | null>(() => null);
const close = () => session.setState(null, true);

export function useDesignerAction(enabled = true) {
  const files = useVFSStore(s => s.files);
  const building = useAIStore(s => s.agentState === 'building');
  const project = useMemo(() => enabled && (files.has(editors.flash.source) || files.has(editors.mqvb.source))
    ? designerProject(files) : null, [enabled, files]);
  const editor = project?.editor;
  const [installed, setInstalled] = useState<EditorId>();
  useEffect(() => {
    setInstalled(undefined);
    if (!editor) return;
    let active = true;
    void installedEditors().then(ids => {
      if (active && ids.includes(editor)) setInstalled(editor);
    }).catch(() => {});
    return () => { active = false; };
  }, [editor]);
  if (!project || !editor || installed !== editor) return null;
  const label = editors[editor].label;
  return {
    label,
    disabled: building,
    title: building ? 'Wait for the agent to finish' : 'Edit this project in ' + label,
    open() {
      if (building || !confirmLeaveDraft()) return;
      const trigger = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      session.setState({ project, files, id: useWorkspaceStore.getState().projectId, trigger }, true);
    },
  };
}

export function DesignerButton() {
  const action = useDesignerAction();
  if (!action) return null;
  return <button type="button" className="st-btn st-btn-sm st-topbar-across" title={action.title}
    aria-label={'Open ' + action.label} aria-haspopup="dialog" disabled={action.disabled} onClick={action.open}>
    <Icon name="edit" size={16} /><span>{action.label}</span>
  </button>;
}

export function DesignerHost() {
  const current = useStore(session);
  useEffect(() => close, []);
  useEffect(() => () => current?.trigger?.focus(), [current]);
  if (!current) return null;
  const { project, files, id } = current;
  function apply(bytes: Uint8Array) {
    const vfs = useVFSStore.getState();
    if (vfs.files !== files || useWorkspaceStore.getState().projectId !== id ||
        useAIStore.getState().agentState === 'building') {
      throw new Error('The project changed in Agent. Export a copy before closing, then reopen the latest project.');
    }
    const changes = designerRecords(bytes, files);
    if (changes.length) vfs.applyTransaction(changes, 'user', undefined, 'Edit in ' + editors[project.editor].label);
    close();
  }
  return createPortal(<AuthoringWorkspace app="studio" project={project} close={close} apply={apply} />, document.body);
}
