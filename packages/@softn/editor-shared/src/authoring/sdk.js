// SoftN editor protocol v1. Served directly as ESM to first-party editor frames.
// The host owns paths, persistence, bundle signing policy and player handoffs.
export function connectEditor(editor, adapter) {
  if (parent === window || !['mqvb', 'flash'].includes(editor)) throw new Error('Expected an embedded SoftN editor.');
  let port, session, unsubscribe, opened = false, revision = 0;
  const origin = location.origin;
  const protocol = 'softn-editor/1';
  const post = data => port?.postMessage({ protocol, session, revision, ...data });
  const ready = () => parent.postMessage({ protocol, editor, type: 'ready' }, origin);
  const listen = event => {
    const data = event.data;
    if (event.source !== parent || event.origin !== origin || data?.protocol !== protocol || data.editor !== editor) return;
    if (data.type === 'probe') return ready();
    if (port || data.type !== 'connect' || !data.session || event.ports.length !== 1) return;
    port = event.ports[0];
    session = data.session;
    let busy = false;
    port.onmessage = async ({ data: req }) => {
      if (req?.session !== session || req.protocol !== protocol || !Number.isSafeInteger(req.id)) return;
      const id = req.id;
      if (busy) return post({ id, error: 'The editor is busy.' });
      busy = true;
      try {
        if (req.type === 'open') {
          if (opened) throw new Error('Already opened.');
          await adapter.open(req.source, req.options);
          if (!port) return;
          opened = true;
          unsubscribe = adapter.subscribe(() => post({ type: 'change', revision: ++revision }));
        } else if (!opened || !['snapshot', 'build'].includes(req.type)) {
          throw new Error('Unknown editor request.');
        }
        const snapshot = await adapter.snapshot();
        if (req.type === 'build') {
          const started = revision;
          const { bytes, fileName } = await adapter.build();
          const after = await adapter.snapshot();
          if (started !== revision || snapshot.source !== after.source) {
            throw new Error('The source changed during compilation. Build it again.');
          }
          post({ id, snapshot, bytes, fileName });
        } else post({ id, snapshot });
      } catch (error) {
        post({ id, error: String(error?.message || error).slice(0, 8192) });
      } finally { busy = false; }
    };
    post({ type: 'connected' });
  };
  window.addEventListener('message', listen);
  ready();
  return () => {
    window.removeEventListener('message', listen);
    unsubscribe?.();
    port?.close();
    port = undefined;
  };
}
