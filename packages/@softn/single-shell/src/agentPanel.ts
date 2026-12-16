import { inspectAgent, type AgentAction, type AgentOperation, type AgentScope } from '@softn/bundle-format/agent';
import { randomUUID } from '@softn/bundle-format/crypto';
import { mountAgent, type AgentSession } from '@softn/container/agent';
import { singleContainerOptions } from '@softn/runtime-shell/singleContainerHost';
import { registerWebMCP, type Dispatch } from '@softn/runtime-shell/webmcp';
import './agentPanel.css';

interface Offer {
  bytes: Uint8Array;
  digest: string;
  title: string;
  manifest: Record<string, unknown>;
  requested: boolean;
  requiresBackend: boolean;
  runtimeBase?: string;
  normal(target: HTMLElement, graphicsFailure?: () => void): () => void;
}

const scopeLabels: Record<AgentScope, string> = {
  observe: 'Read public state and available actions',
  act: 'Run listed actions on this copy',
  simulate: 'Advance the game clock and move the player',
  reset: 'Discard progress and restart this copy',
};

function el<K extends keyof HTMLElementTagNameMap>(tag: K, text?: string) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(label: string, run: () => void) {
  const control = el('button', label);
  control.type = 'button';
  control.onclick = run;
  return control;
}

function check(label: string, checked = false) {
  const input = el('input');
  input.type = 'checkbox';
  input.checked = checked;
  const field = el('label');
  field.append(input, label);
  return { input, field };
}

function actionForm(action: AgentAction, run: (args: Record<string, unknown>) => void) {
  const form = el('form');
  const submit = el('button', action.label);
  submit.title = action.id;
  submit.disabled = !action.enabled;
  form.autocomplete = 'off';
  form.append(submit, el('code', action.id));
  const { properties, required } = action.inputSchema;
  for (const [index, [key, spec]] of Object.entries(properties).entries()) {
    const field = el('label', key);
    const options = spec.type === 'boolean' ? ['true','false'] : spec.type === 'string' ? spec.enum : undefined;
    let input: HTMLInputElement | HTMLSelectElement;
    if (options) {
      input = el('select');
      input.append(new Option('Choose…', ''), ...options.map(v => new Option(v, v)));
    } else {
      input = el('input');
      if (spec.type === 'string') {
        input.minLength = spec.minLength ?? 0;
        input.maxLength = spec.maxLength ?? 4096;
      } else if (spec.type !== 'boolean') {
        input.type = 'number';
        input.step = spec.type === 'integer' ? '1' : 'any';
        if (spec.minimum !== undefined) input.min = String(spec.minimum);
        if (spec.maximum !== undefined) input.max = String(spec.maximum);
      }
    }
    input.required = !!required?.includes(key);
    input.name = 'arg.' + index;
    field.append(input);
    form.append(field);
  }
  if (!action.enabled) form.append(el('small', action.disabledReason));
  form.onsubmit = event => {
    event.preventDefault();
    const data = new FormData(form);
    const args: Record<string, unknown> = {};
    for (const [index, [key, spec]] of Object.entries(properties).entries()) {
      const value = data.get('arg.' + index);
      if (!value && !required?.includes(key)) continue;
      args[key] = spec.type === 'boolean' ? value === 'true' : spec.type === 'string' ? value : Number(value);
    }
    run(args);
  };
  return form;
}

// This runs above the app's closed root. The normal player and the disposable
// worker never share a host element, saved grants, callbacks or a lifetime.
export function mountAgentPanel(root: HTMLElement, offer: Offer) {
  const { agent, reason } = inspectAgent(offer.manifest.agent);
  const shell = el('div'), panel = el('section'), bar = el('div'), body = el('div'), stage = el('div');
  const status = el('span', reason);
  shell.className = 'single-agent-shell';
  panel.className = 'single-agent-panel';
  panel.setAttribute('aria-label', 'Agent access');
  status.setAttribute('role', 'status');
  status.setAttribute('aria-live', 'polite');
  bar.append(status);
  panel.append(bar, body);
  shell.append(panel, stage);
  root.replaceChildren(shell);
  if (!agent || offer.requiresBackend) {
    status.textContent = offer.requiresBackend ? 'Agent access is unavailable for a hosted backend.' :
      reason ?? 'This version has not enabled agent access. Ask the publisher to enable it in the regular app or game export.';
    if (!offer.requested) return offer.normal(stage);
    document.getElementById('softn-ssr-view')?.remove();
    let dispose: (() => void) | undefined;
    const launch = button('Normal play', () => {
      launch.remove();
      dispose = offer.normal(stage);
    });
    bar.append(launch);
    return () => dispose?.();
  }
  const profile = agent;
  const game = profile.mode === 'headless';
  const lifetime = new AbortController();
  let regular: (() => void) | undefined;
  let owner: AbortController | undefined;
  let session: AgentSession | undefined;
  let mode = '';
  const title = el('strong', offer.title + (typeof offer.manifest.version === 'string' ?
    ' ' + offer.manifest.version.slice(0, 64) : ''));
  const toggle = button('Agent access', () => expand(body.hidden));
  const normal = button('Normal play', play);
  const stop = button('Stop', () => close('Stopped. Temporary data discarded.'));
  const mutations = el('fieldset');
  mutations.setAttribute('aria-label','Agent commands');
  stop.className = 'single-agent-stop';
  const pause = button('Pause', () => {
    if (!session) return;
    if (pause.textContent === 'Pause') {
      session.pause();
      mutations.disabled = true;
      pause.textContent = 'Resume';
      status.textContent = mode + ' · Paused';
    } else {
      session.resume();
      mutations.disabled = false;
      pause.textContent = 'Pause';
      status.textContent = mode + ' · Resumed';
    }
  });
  bar.replaceChildren(toggle, title, status, normal, pause, stop);

  function expand(show: boolean) {
    body.hidden = !show;
    toggle.setAttribute('aria-expanded', String(show));
  }

  function release() {
    owner?.abort();
    owner = undefined;
    session = undefined;
    mutations.replaceChildren();
    mutations.disabled = false;
    regular?.();
    regular = undefined;
    stage.replaceChildren();
    stage.hidden = true;
  }

  function play() {
    release();
    expand(false);
    status.textContent = '';
    stage.hidden = false;
    normal.hidden = true;
    const mounted = offer.normal(stage, game ? () => queueMicrotask(() => {
      if (regular === mounted) close('Graphics startup failed. WebGL 2 or WebGPU is unavailable.');
    }) : undefined);
    regular = mounted;
  }

  function close(message: string) {
    release();
    document.getElementById('softn-ssr-view')?.remove();
    status.textContent = message;
    consent(true);
    toggle.focus();
  }

  function consent(open: boolean) {
    toggle.textContent = 'Agent access';
    stop.hidden = pause.hidden = true;
    normal.hidden = !!regular;
    const author = offer.manifest.author;
    const note = el('p', (typeof author === 'string' ? author.slice(0,128) + ' · ' : '') +
      'A fresh copy with temporary storage. No accounts or external writes. Stop discards progress.' +
      (profile.backend ? ' The bundled API runs locally with a new database. Your saves stay separate.' : ''));
    const fields = el('p', 'Public fields · ' + (profile.fields?.join(', ') ?? 'Initial public snapshot') +
      ' · Actions · ' + (profile.actions.join(', ') || 'None'));
    const choices = profile.scopes.map(scope => {
      const {field,input} = check(scopeLabels[scope], scope === 'observe');
      input.name = scope;
      input.disabled = scope === 'observe';
      return {field,input,scope};
    });
    const enable = button(game ? 'Start isolated simulation' : 'Enable agent', () => {
      if (owner || document.hidden || lifetime.signal.aborted || !root.isConnected) return;
      void start(choices.filter(c => c.input.checked).map(c => c.scope));
    });
    body.replaceChildren(note, fields, ...choices.map(c=>c.field), enable);
    expand(open);
  }

  async function start(granted: AgentScope[]) {
    release();
    document.getElementById('softn-ssr-view')?.remove();
    owner = new AbortController();
    const {signal} = owner;
    toggle.textContent = 'Agent active';
    normal.hidden = true;
    stop.hidden = false;
    stop.focus();
    const host = el('div');
    stage.hidden = game;
    stage.append(host);
    mode = (game ? 'Headless' : 'Local copy') + ' · ' + granted.join(', ');
    const provider = el('p');
    status.textContent = mode + ' · Preparing…';
    body.replaceChildren(provider);
    try {
      const active = await mountAgent(host, offer.bytes, {
        ...singleContainerOptions(undefined, offer.runtimeBase), digest:offer.digest, granted, signal,
        onStop() { if (session && !signal.aborted) close('Session ended. Check the last action before starting a new copy.'); },
      });
      if (signal.aborted) return active.dispose();
      session = active;
      pause.hidden = false;
      pause.textContent = 'Pause';
      status.textContent = mode + ' · Ready';
      const output = el('pre'), forms = el('div');
      output.tabIndex = 0;
      output.setAttribute('aria-label', 'Agent result');
      let catalog = '';
      // Use the last state actually shown. If the person changes the app
      // between commands the dispatcher must reject this stale revision.
      let revision = active.revision;
      const dispatch: Dispatch = async (op, input, abort) => {
        const result = await active.dispatch(op, input, abort);
        if (!signal.aborted) {
          if (result.state) revision = result.revision;
          status.textContent = mode + ' · ' + op + ' · ' + (result.code === 'STALE_REVISION'
            ? 'State changed. Observe before continuing.' : result.code ?? result.status ?? 'OK');
          output.textContent = JSON.stringify(result, null, 2);
          refresh();
        }
        return result;
      };
      const change = (op: AgentOperation, data: object) => void dispatch(op, {
        ...data, mount:active.mount, expectedRevision:revision, requestId:randomUUID(),
      });
      const refresh = () => {
        const actions = active.actions;
        const key = JSON.stringify(actions);
        if (key === catalog) return;
        catalog = key;
        forms.replaceChildren(...actions.map(a => actionForm(a, args => change('perform', {action:a.id,args}))));
      };
      body.append(button('Describe', ()=>void dispatch('describe',{})), button('Observe', ()=>void dispatch('observe',{})),
        button('List actions', ()=>void dispatch('listActions',{})), mutations);
      mutations.append(forms);
      refresh();
      if (active.operations.includes('advance')) {
        const ticks = el('input'), label = el('label','Ticks');
        Object.assign(ticks, {type:'number', min:'1', max:'600', value:'60'});
        label.append(ticks);
        const inputs = ['forward','backward','left','right','jump'].map(key=>({key,...check(key)}));
        mutations.append(label, ...inputs.map(i=>i.field), button('Advance', ()=>change('advance', {
          ticks:ticks.valueAsNumber, inputs:inputs.filter(i=>i.input.checked).map(i=>i.key),
        })));
      }
      if (active.operations.includes('reset')) {
        const seed = el('input'), label = el('label','Seed');
        Object.assign(seed,{type:'number', min:'0', max:'4294967295', value:'42'});
        label.append(seed);
        mutations.append(label, button('Reset', ()=>change('reset', {seed:seed.valueAsNumber})));
      }
      body.append(output);
      const notice = await registerWebMCP(active, dispatch, signal);
      if (!signal.aborted) provider.textContent = notice;
    } catch (error) {
      if (!signal.aborted) close(error instanceof Error && error.message === 'DENIED' ?
        'Access denied. This bundle cannot run in isolation.' : 'Setup failed. The app did not publish a ready state.');
    }
  }

  const revoke = () => { if (owner) close('Stopped. Grant access again to start a new copy.'); };
  window.addEventListener('pagehide', revoke, { signal:lifetime.signal });
  window.addEventListener('popstate', revoke, { signal:lifetime.signal });
  document.addEventListener('visibilitychange', () => { if (document.hidden) revoke(); }, { signal:lifetime.signal });
  if (offer.requested) {
    release();
    document.getElementById('softn-ssr-view')?.remove();
  }
  else play();
  consent(offer.requested);
  return () => { lifetime.abort(); release(); };
}
