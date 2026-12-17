import { mountSoftNContainer, type SoftNContainerHandle } from '@softn/container';
import type { BackendQueue } from './backendQueue';
import { trackCompanionSlot, trackStudioSlot } from './narratorStudioLayout';

type Data = Record<string, unknown>;
const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
const object = (value: unknown): value is Data => value !== null && typeof value === 'object' && !Array.isArray(value);

/** Only the parent can enable this adapter, on the admitted Narrator workspace. */
export function narratorHost(calls: Pick<BackendQueue, 'call'>, workspace: () => SoftNContainerHandle | undefined,
  runtimeUrl: string, javascript: () => Promise<WebAssembly.Module>) {
  let closed = false;
  let generation = 0;
  let preview: SoftNContainerHandle | undefined;
  let stage: HTMLElement | undefined;
  let probe: HTMLElement | undefined;
  let micSession = 0;
  let micStarting = false;
  let voiceSession = 0;
  let voiceState: Data = { speaking: false, level: 0 };
  let designer: ReturnType<typeof trackStudioSlot> | undefined;
  let companion: ReturnType<typeof trackCompanionSlot> | undefined;
  let designerProject: string | undefined;

  async function parentCall(action: string, input: Data = {}) {
    const reply = await calls.call(action, input);
    if (!object(reply) || typeof reply.error === 'string') {
      throw new Error(object(reply) && typeof reply.error === 'string' ? reply.error : 'FormLogic could not complete the request.');
    }
    return reply.result;
  }

  async function read(path: string) {
    const reply = await parentCall('nativeRequest', { url: path, options: { method: 'GET' } });
    if (!object(reply) || !object(reply.body)) throw new Error('FormLogic could not load the page.');
    const body = reply.body;
    if (body.ok !== true || !object(body.data)) {
      throw new Error(object(body.error) && typeof body.error.message === 'string' ? body.error.message : 'This page is unavailable.');
    }
    return body.data;
  }

  function releaseDesigner() {
    designer?.dispose(); designer = undefined; designerProject = undefined;
  }
  async function openDesigner(input: Data) {
    const id = input.projectId;
    if (typeof id !== 'string' || !/^p_[0-9a-f]{20}$/.test(id)) throw new Error('Choose a saved Narrator project.');
    const root = workspace()?.shadowRoot;
    if (!root) throw new Error('The Narrator workspace is unavailable.');
    if (designer) throw new Error('A project is already open in the designer.');
    const slot = trackStudioSlot(root, id, layout => parentCall('narratorStudioLayout', { projectId: id, layout }));
    designer = slot; designerProject = id;
    try {
      const result = await parentCall('narratorStudioOpen', {projectId: id, brief: input.brief, kind: input.kind, layout: slot.initial});
      if (!object(result) || result.open !== true) { releaseDesigner(); return result; }
      slot.start();
      return result;
    } catch (error) { releaseDesigner(); throw error; }
  }
  async function designerAction(action: string, input: Data) {
    if (!designer || input.projectId !== designerProject) throw new Error('This project is no longer open in the designer.');
    const result = await parentCall(action, {projectId: designerProject});
    if (object(result) && result.open === false) releaseDesigner();
    return result;
  }

  function clearPreview() {
    generation++;
    preview?.dispose();
    preview = undefined;
    stage?.remove();
    stage = undefined;
  }

  // Both data sources are Narrator's own backend. Only a generated HTML page
  // enters the child VM. It has no backendCall, speech bridge, or file grants.
  function mount(target: HTMLElement, source: Record<string, string | Uint8Array>, appId: string, onError: (error: Error) => void) {
    return mountSoftNContainer(target, {
      appId, runtimeUrl, source,
      engineWasm: { javascript }, isolation: 'worker', persistStorage: false, permissionMode: 'deny', permissionsOverride: { permissions: {} },
      downloads: 'deny', theme: 'light', onError,
      // A guest script can fail while the worker itself still starts successfully.
      onConsole: (level, message) => {
        const prefix = '[SoftN] Script startup error:';
        if (level === 'error' && message.startsWith(prefix)) onError(new Error(message.slice(prefix.length).trim()));
      },
      onExternalLink: () => {},
    });
  }

  async function show(projectId: unknown) {
    if (typeof projectId !== 'string' || !/^p_[0-9a-f]{20}$/.test(projectId)) throw new Error('Invalid project id.');
    clearPreview();
    const serial = generation;
    const page = await read('/api/files?id=' + projectId);
    if (serial !== generation || closed) return true;
    if (page.kind !== 'page' || !object(page.files)) throw new Error('This project has no generated page.');
    const slot = workspace()?.shadowRoot.querySelector<HTMLElement>('#stage');
    if (!slot) throw new Error('The preview panel is unavailable.');
    // A unique mount point per version keeps a superseded asynchronous mount
    // from drawing over the newest preview.
    stage = document.createElement('div');
    stage.style.cssText = 'width:100%;height:100%';
    slot.appendChild(stage);
    const files: Record<string, string | Uint8Array> = Object.create(null);
    for (const [name, value] of Object.entries(page.files)) {
      if (typeof value === 'string') files[name] = value;
      else if (object(value) && typeof value.base64 === 'string') files[name] = Uint8Array.from(atob(value.base64), c => c.charCodeAt(0));
      else throw new Error('Invalid preview file: ' + name);
    }
    const handle = await mount(stage, files, 'narrator-preview-' + projectId, error => {
      const note = workspace()?.shadowRoot.querySelector<HTMLElement>('#preview-note');
      if (serial === generation && note) { note.textContent = error.message; note.hidden = false; }
    });
    if (serial === generation && !closed) preview = handle;
    else handle.dispose();
    return true;
  }

  async function tryPage(turnId: unknown) {
    if (typeof turnId !== 'string' || !/^t_[0-9a-f]{20}$/.test(turnId)) throw new Error('Invalid turn id.');
    if (probe) throw new Error('A page check is already running.');
    const target = document.createElement('div');
    target.inert = true;
    target.setAttribute('aria-hidden', 'true');
    target.style.cssText = 'position:fixed;left:-10000px;top:0;width:720px;height:480px;overflow:hidden';
    probe = target;
    let handle: SoftNContainerHandle | undefined;
    let problem = '';
    try {
      const { turn } = await read('/api/turn?id=' + turnId);
      if (closed || !object(turn) || turn.stage !== 'try' || !object(turn.candidate)) throw new Error('This version is no longer awaiting a check.');
      document.body.appendChild(target);
      try {
        const html = turn.candidate.html;
        if (typeof html !== 'string' || !html.length || html.length > 1_000_000) throw new Error('Invalid preview document.');
        const source = { 'manifest.json': '{"engine":2,"name":"Preview","main":"index.html"}', 'index.html': html };
        handle = await mount(target, source, 'narrator-check-' + turnId, error => { problem = error.message; });
        await sleep(180);
      } catch (error) { problem = error instanceof Error ? error.message : 'The generated page failed to start.'; }
      return { ok: !problem, problem: problem.slice(0, 240) };
    } finally {
      handle?.dispose();
      target.remove();
      probe = undefined;
    }
  }

  async function listen() {
    if (micStarting) throw new Error('A microphone request is already open.');
    const token = ++micSession;
    micStarting = true;
    try {
      let state = await parentCall('narratorListen');
      while (token === micSession && !closed && object(state) && state.state === 'asking') {
        await sleep(250);
        if (token !== micSession || closed) break;
        state = await parentCall('narratorListenStatus');
      }
      if (token !== micSession || closed) return { active: false };
      if (object(state) && (state.state === 'listening' || state.state === 'ended')) return { active: true };
      const reason = object(state) ? state.reason : '';
      if (reason === 'denied') throw new Error('Microphone access was declined.');
      if (reason === 'no_microphone') throw new Error('No microphone is available.');
      if (reason === 'busy') throw new Error('The microphone is in use.');
      if (reason === 'off') throw new Error('Listening is switched off for this app.');
      if (reason) throw new Error('FormLogic could not start dictation.');
      return { active: false };
    } finally { if (token === micSession) micStarting = false; }
  }

  async function speak({ text, companion, settings }: Data) {
    if (typeof text !== 'string' || !text.trim() || text.length > 2000) throw new Error('Invalid voice text.');
    const token = ++voiceSession;
    voiceState = { speaking: true, level: 0 };
    try {
      const voice: Data = { text };
      if (companion === 'orb' || companion === 'aria' || companion === 'nova' || companion === 'custom') voice.companion = companion;
      if (object(settings)) {
        const profile: Data = {};
        if (typeof settings.preset === 'string' && settings.preset.length <= 32) profile.preset = settings.preset;
        if (typeof settings.speed === 'number' && Number.isFinite(settings.speed)) profile.speed = settings.speed;
        if (typeof settings.pitchHz === 'number' && Number.isFinite(settings.pitchHz)) profile.pitchHz = settings.pitchHz;
        // The speech worker validates each numeric control before applying it.
        if (companion === 'custom' && typeof settings.tuning === 'string' && settings.tuning.length <= 4096) {
          profile.tuning = settings.tuning;
        }
        voice.settings = profile;
      }
      const started = await parentCall('narratorSpeak', voice);
      if (!object(started) || typeof started.id !== 'number') throw new Error('FormLogic could not start speech.');
      while (!closed && token === voiceSession) {
        const state = await parentCall('narratorSpeechStatus', { id: started.id });
        if (closed || token !== voiceSession) break;
        if (!object(state)) throw new Error('Voice playback is unavailable.');
        voiceState = state;
        if (typeof state.error === 'string' && state.error) throw new Error(state.error);
        if (state.speaking !== true) break;
        await sleep(140);
      }
      return true;
    } finally { if (token === voiceSession) voiceState = { speaking: false, level: 0 }; }
  }

  return {
    mounted() {
      const root = workspace()?.shadowRoot;
      if (root && !closed && !companion) {
        companion = trackCompanionSlot(root, input => parentCall('narratorCompanionLayout', input));
        companion.start();
      }
    },
    async call(action: string, input: Data): Promise<unknown> {
      if (closed) throw new Error('This workspace has closed.');
      switch (action) {
        case 'narratorCapabilities': {
          const caps = await parentCall(action);
          return { result: { ...(object(caps) ? caps : {}), preview: true, studio: object(caps) && caps.studio === true } };
        }
        case 'narratorStudioOpen': return { result: await openDesigner(input) };
        case 'narratorStudioStatus': {
          const slot = designer;
          const result = await parentCall(action);
          if (slot === designer && object(result) && result.open === false) releaseDesigner();
          return { result };
        }
        case 'narratorStudioSave':
        case 'narratorStudioClose':
        case 'narratorStudioDownload': return { result: await designerAction(action, input) };
        case 'narratorStudioControl': {
          if (!designer || input.projectId !== designerProject) throw new Error('Open this project in the designer first.');
          return { result: await parentCall(action, {projectId: designerProject, runId: input.runId, command: input.command, questionId: input.questionId}) };
        }
        case 'narratorStudioPrompt':
        case 'narratorStudioMessage': {
          if (!designer || input.projectId !== designerProject) throw new Error('Open this project in the designer first.');
          return { result: await parentCall(action, {projectId: designerProject, text: input.text, messageId: input.messageId, runId: input.runId}) };
        }
        case 'narratorPreview': return { result: await show(input.projectId) };
        case 'narratorClearPreview': clearPreview(); return { result: true };
        case 'narratorTryPage': return { result: await tryPage(input.turnId) };
        case 'narratorListen': return { result: await listen() };
        case 'narratorFinish':
          micSession++; micStarting = false;
          return { result: await parentCall(action) };
        case 'narratorListenStatus': return { result: await parentCall(action) };
        case 'narratorSmallTalk': {
          const { text, name, personality, history } = input;
          return { result: await parentCall(action, { text, name, personality, history }) };
        }
        case 'narratorSpeak': return { result: await speak(input) };
        case 'narratorSpeechStatus': return { result: voiceState };
        case 'narratorQuiet':
          voiceSession++; voiceState = { speaking: false, level: 0 };
          return { result: await parentCall(action) };
        default: return { error: 'Unknown Narrator host action.' };
      }
    },
    dispose() {
      closed = true; micSession++; voiceSession++;
      companion?.dispose();
      releaseDesigner(); clearPreview(); probe?.remove();
    },
  };
}
