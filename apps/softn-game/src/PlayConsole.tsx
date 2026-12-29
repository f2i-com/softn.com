import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import { ChevronDown, ChevronUp, CircleAlert, Trash2, TriangleAlert } from 'lucide-react';
import type { ContainerDiagnostics } from '@softn/container';
import type { AppLog } from '@softn/runtime-shell/appLog';
import './playConsole.css';

const DeveloperPanel = lazy(() => import('@softn/runtime-shell/DeveloperPanel'));

export type ConsoleTab = 'console' | 'frames' | 'developer';

/** What the game prints, and how fast it runs, under the running game. */
export function PlayConsole({ log, tab, choose, frames, file, openLine, name = 'Game', app = null }: {
  log: AppLog;
  /** Undefined while folded. */
  tab?: ConsoleTab;
  choose: (tab?: ConsoleTab) => void;
  frames: string;
  file: string;
  openLine?: (line: number, text: string, file?: string) => void;
  /** For the developer tools: the game's name, and the game while it runs. */
  name?: string;
  app?: ContainerDiagnostics | null;
}) {
  const entries = useSyncExternalStore(log.subscribe, log.entries);
  const list = useRef<HTMLOListElement>(null);
  const following = useRef(true);
  const errors = entries.reduce((sum, entry) => sum + (entry.level === 'error' ? entry.count : 0), 0);
  const total = entries.reduce((sum, entry) => sum + entry.count, 0);
  useLayoutEffect(() => {
    // Stay at the newest line unless the reader scrolled up.
    if (list.current && following.current) list.current.scrollTop = list.current.scrollHeight;
  }, [entries, tab]);
  useEffect(() => { if (tab !== 'console') following.current = true; }, [tab]);
  const heading = (name: ConsoleTab, label: string) => <button aria-expanded={tab === name} aria-controls="play-pane"
    onClick={() => choose(tab === name ? undefined : name)}>{label}
    {name === 'console' && total > 0 && <span className={errors ? 'count bad' : 'count'}>{total > 999 ? '999+' : total}</span>}</button>;
  return <section className="play-console" aria-label="Console">
    <div className="play-tabs">
      {heading('console', 'Console')}
      {heading('frames', 'Frame times')}
      {heading('developer', 'Developer tools')}
      <span/>
      {tab === 'console' && entries.length > 0 &&
        <button className="icon" title="Clear console" onClick={() => log.clear()}><Trash2/></button>}
      <button className="icon fold" title={tab ? 'Fold' : 'Open console'} onClick={() => choose(tab ? undefined : 'console')}>
        {tab ? <ChevronDown/> : <ChevronUp/>}</button>
    </div>
    {tab && <div id="play-pane">
      {tab === 'developer' ? <Suspense fallback={null}><DeveloperPanel name={name} app={app} inside/></Suspense> : tab === 'frames' ? <pre className="frame-times" tabIndex={0}>{frames || 'Measuring frames…'}</pre> :
        entries.length ? <ol ref={list} tabIndex={0} aria-label="Messages" onScroll={e => {
          const { scrollTop, scrollHeight, clientHeight } = e.currentTarget;
          following.current = scrollHeight - scrollTop - clientHeight < 24;
        }}>
          {entries.map(({ id, level, text, line, file: script, count }) => <li key={id} className={level}>
            {level === 'error' ? <CircleAlert aria-label="Error"/> : level === 'warn' ? <TriangleAlert aria-label="Warning"/> : <i/>}
            <span>{text}</span>
            {count > 1 && <b title={count + ' times in a row'}>{count}</b>}
            {line !== undefined && (openLine ?
              <button title={'Open the script at line ' + line} onClick={() => openLine(line, text, script)}>{script ?? file}:{line}</button> : <code>{script ?? file}:{line}</code>)}
          </li>)}
        </ol> : <p>Nothing yet. <code>console.log()</code> in your script prints here.</p>}
    </div>}
  </section>;
}
