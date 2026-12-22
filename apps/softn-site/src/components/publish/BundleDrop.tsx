import React, { useEffect, useRef, useState } from 'react';
import { formatBytes } from '../../lib/format';
import { droppedFiles } from '../../lib/dropped';
import { backendName } from '../../lib/trust';
import type { SelectionItem } from '../../lib/selection';

/**
 * A drop target for one .softn or, with `many`, several or a folder of them,
 * showing the chosen item as far as its inspection has got.
 */
export function BundleDrop({ item, onFiles, many = false }: { item: SelectionItem | null; onFiles: (files: File[]) => void; many?: boolean }): React.ReactElement {
  const inputRef = useRef<HTMLInputElement>(null);
  const folderRef = useRef<HTMLInputElement>(null);
  const otherRef = useRef<HTMLButtonElement>(null);
  /** The button that opened the picker is gone once a file is chosen: its focus goes to the one in its place. */
  const pressed = useRef(false);
  const [dragging, setDragging] = useState(false);
  const file = item?.file ?? null;
  const info = item?.info ?? null;
  const folderInputAttrs = { webkitdirectory: '', directory: '' } as React.InputHTMLAttributes<HTMLInputElement>;
  useEffect(() => {
    if (file && pressed.current) otherRef.current?.focus({ preventScroll: true });
    pressed.current = false;
  }, [file]);
  const choose = (input: React.RefObject<HTMLInputElement>) => (e: React.MouseEvent) => {
    e.stopPropagation();
    pressed.current = true;
    input.current?.click();
  };

  return (
    <div
      className={`dropzone ${dragging ? 'over' : ''} ${file ? 'has-file' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        // The page-wide drop must not take these too.
        e.stopPropagation();
        setDragging(false);
        // A folder is opened for the bundles in it; its entries are taken
        // now, while the drop is being handled.
        void droppedFiles(e.dataTransfer).then((files) => {
          if (files.length > 0) onFiles(files);
        });
      }}
      onClick={(e) => {
        if ((e.target as HTMLElement | null)?.closest('button')) return;
        inputRef.current?.click();
      }}
    >
      <input
        ref={inputRef}
        type="file"
        accept=".softn,application/zip,application/octet-stream"
        multiple={many}
        hidden
        aria-label="App files"
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          if (files.length > 0) onFiles(files);
          e.target.value = '';
        }}
      />
      <input
        ref={folderRef}
        type="file"
        multiple
        hidden
        aria-label="Folder of app files"
        {...folderInputAttrs}
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          if (files.length > 0) onFiles(files);
          e.target.value = '';
        }}
      />
      {file && item ? (
        <div className="dropzone-file">
          {info?.iconDataUrl ? (
            <img className="dropzone-icon" src={info.iconDataUrl} alt="" />
          ) : (
            <span className="dropzone-icon dropzone-icon-letter" aria-hidden="true">
              {((info?.name || file.name).trim().charAt(0) || '?').toUpperCase()}
            </span>
          )}
          <div className="dropzone-meta">
            <strong>{file.name}</strong> · {formatBytes(file.size)}
            <div className="muted" role="status">
              {item.status === 'inspecting' && 'Reading…'}
              {item.status === 'ready' && info && (
                <>
                  {info.name} v{info.version} · {info.files} {info.files === 1 ? 'file' : 'files'}
                  {info.backendRuntime && ` · ${backendName(info.backendRuntime)} backend`}
                </>
              )}
            </div>
            {item.status === 'rejected' && (
              <div className="form-error" role="alert">
                {item.error}
              </div>
            )}
          </div>
          <button ref={otherRef} type="button" className="cta cta-small dropzone-replace" onClick={choose(inputRef)}>
            Choose another
          </button>
        </div>
      ) : (
        <div className="dropzone-empty">
          <svg className="dropzone-glyph" width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 16V4m0 0-4 4m4-4 4 4" />
            <path d="M4 16v3a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-3" />
          </svg>
          <strong className="dropzone-title">
            <span className="dropzone-by-mouse">Drop your .softn file here</span>
            <span className="dropzone-by-touch">Choose your .softn file</span>
          </strong>
          {many && <span className="muted dropzone-hint">Its name, description and icon fill in by themselves. Several files at once work too.</span>}
          <div className="dropzone-actions">
            <button type="button" className="cta cta-primary" onClick={choose(inputRef)}>
              Choose file
            </button>
            {many && (
              <button type="button" className="cta dropzone-folder" onClick={choose(folderRef)}>
                Choose folder
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
