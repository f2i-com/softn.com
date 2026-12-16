import { useEffect, useMemo, useState } from 'react';
import { registerHostTools, type HostTool } from '@softn/runtime-shell/webmcp';
import { editingTools, type Access, type Authority, type Receipt } from '../../lib/editSessions';
import { SessionInfo, useLive } from './session';

function example(tool: HostTool, slug: string) {
  const defaults: Record<string, unknown> = {
    slug, name: '', path: 'index.html', files: [{path: '', text: ''}], fields: {description: ''}, expectedVersion: 1,
  };
  const required = (tool.inputSchema.required ?? []) as string[];
  return JSON.stringify(Object.fromEntries(required.map(key => [key, defaults[key] ?? ''])), null, 2);
}

function ToolForm({ tool, slug, busy }: { tool: HostTool; slug: string; busy: boolean }) {
  const [input, setInput] = useState(() => example(tool, slug));
  const [problem, setProblem] = useState('');
  async function run() {
    let args: unknown;
    try { args = JSON.parse(input); }
    catch { setProblem('Use a JSON object for the tool arguments.'); return; }
    setProblem('');
    const result = await tool.execute(args);
    if (result.code && !('requestId' in result)) setProblem(result.code);
  }
  return <>
    <p>{tool.description}</p>
    <details>
      <summary>Input schema</summary>
      <pre tabIndex={0}>{JSON.stringify(tool.inputSchema, null, 2)}</pre>
    </details>
    <label>Tool arguments (JSON)
      <textarea value={input} maxLength={262144} onChange={event => setInput(event.target.value)}
        autoComplete="off" autoCapitalize="off" spellCheck={false} rows={8} />
    </label>
    {problem && <p role="alert">{problem}</p>}
    <button disabled={busy} className="cta cta-primary" onClick={run}>Run tool</button>
  </>;
}

export function AgentWorkspace({client, initial, end}: {
  client: Authority; initial: Access; end: (reason: string) => void;
}) {
  const { snapshot, refresh, error } = useLive<Access>(client, 'status', end);
  const session = (snapshot ?? initial).session;
  const [provider, setProvider] = useState('Checking WebMCP…');
  const [selected, setSelected] = useState('');
  const [recent, setRecent] = useState<{name: string; result?: Receipt}>();
  const tools = useMemo(() => editingTools(client, initial, (name, result) => {
    setRecent({ name, result });
    if (result) void refresh();
  }), [client, initial, refresh]);
  const tool = tools.find(t => t.name === selected) ?? tools[0];

  useEffect(() => {
    const cutoff = session.idleExpires * 1000;
    const check = () => {
      if (!client.signal.aborted && Date.now() >= cutoff) end('Access ended after this session was idle.');
    };
    const timer = window.setTimeout(check, Math.max(0, cutoff - Date.now()));
    document.addEventListener('visibilitychange', check);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, [client, end, session.idleExpires]);

  useEffect(() => {
    let registration: AbortController | undefined;
    const remove = () => registration?.abort();
    const attach = () => {
      remove();
      if (client.signal.aborted || document.hidden) return;
      const {signal} = registration = new AbortController();
      void registerHostTools(tools, signal).then(result => {
        if (!signal.aborted) setProvider(result);
      });
    };
    client.signal.addEventListener('abort', remove, { once: true });
    document.addEventListener('visibilitychange', attach);
    attach();
    return () => {
      remove();
      client.signal.removeEventListener('abort', remove);
      document.removeEventListener('visibilitychange', attach);
    };
  }, [client, tools]);

  return <>
    <div className="ea-row">
      <strong className="ea-live">Access active</strong>
      <span role="status">{provider}</span>
      <button className="cta" onClick={() => void refresh()}>Refresh</button>
    </div>
    {error && <p role="alert">{error}</p>}
    <div className="ea-grid">
      <section className="ea-card">
        <h2>Approved tools</h2>
        {tool ? <>
          <p className="ea-note">To work manually, select a tool, edit its JSON arguments and choose Run tool. Start with softn_list_apps for current slugs and versions if you have read access.</p>
          <label>Tool<select value={tool.name} onChange={e => setSelected(e.target.value)}>
            {tools.map(t => <option key={t.name} value={t.name}>{t.name}</option>)}
          </select></label>
          <ToolForm key={tool.name} tool={tool} busy={Boolean(recent && !recent.result)}
            slug={session.apps === '*' ? '' : session.apps[0] ?? ''} />
        </> : <p>No tools are available in this session.</p>}
      </section>
      <section className="ea-stack">
        <div className="ea-card">
          <h2>Session</h2>
          <SessionInfo session={session} />
          <p className="ea-note">Keep this tab open. WebMCP pauses when hidden. Closing the page ends access.</p>
        </div>
        <div className="ea-card">
          <h2>Latest result</h2>
          <p role="status">{!recent ? 'Run a tool here or through WebMCP.' :
            !recent.result ? 'Running ' + recent.name + '…' : recent.result.approvalRequired ?
              'The owner must approve this change. After approval, submit the same arguments with a new request ID.' :
              recent.result.code === 'OUTCOME_UNKNOWN' ? 'Check the current state before retrying with the same request ID.' : recent.name}</p>
          {recent?.result && <pre tabIndex={0}>{JSON.stringify(recent.result, null, 2)}</pre>}
        </div>
      </section>
    </div>
  </>;
}
