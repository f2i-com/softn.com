import { useEffect, useState } from 'react';
import { useProjectStore } from '../../stores/projectStore';
import { readSettingsFile } from '../../utils/settingsFiles';
import { CodeEditor } from './CodeEditor';

/** manifest.json or permission.json, to read: the Builder writes them (utils/settingsFiles.ts). */
export function SettingsFile({ path }: { path: string }) {
  const revision = useProjectStore((state) => state.revision);
  const [file, setFile] = useState<{ path: string; text: string } | { path: string; problem: string } | null>(null);

  useEffect(() => {
    let shown = true;
    readSettingsFile(path).then(
      (text) => { if (shown) setFile(text === null ? { path, problem: `This app has no ${path}.` } : { path, text }); },
      (error) => { if (shown) setFile({ path, problem: error instanceof Error ? error.message : String(error) }); },
    );
    return () => { shown = false; };
  }, [path, revision]);

  // The last one opened is not this one's text.
  const now = file?.path === path ? file : null;
  return (
    <div className="bl-settings-file" data-settings-file={path}>
      <p>Builder writes this file. To change the app’s name, version or permissions, choose Download .softn.</p>
      {now && 'problem' in now && <p role="alert">{now.problem}</p>}
      {now && 'text' in now && <div><CodeEditor value={now.text} language="json" readOnly path={path} height="100%" /></div>}
    </div>
  );
}
