import { MAX_ZIP_FILE_BYTES } from '@softn/bundle-format/zip';
import { archiveScene, gameBackendFiles, isScript, maxTextureAssets, packedTextureMarker, studioRenderSettings, textureAssetPath,
  type GameProject, type ShaderTexture } from '@softn/game';
import { strToU8, zipSync } from 'fflate';
import runtime, { agentRuntime } from 'virtual:game-runtime';
import { controlsCss } from './guestControls';
import { aboveStick, hudCss } from './hudView';
import { agentForProject, replayWarning } from './agentProject';
import { inspectLevel, levelPolicy, maxProjectBytes, megabytes, reduceProject, starterCode } from './projectFile';

export * from './projectFile';

const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<style>
  html,body{margin:0;height:100%;overflow:hidden;background:#252a35;color:#fff;font:14px system-ui,sans-serif}
  canvas{width:100%;height:100%;display:block;outline:none;touch-action:none;-webkit-tap-highlight-color:transparent}
  #score,#message,button{position:absolute;z-index:2;padding:9px 16px;border-radius:9px;background:#10151ed9}
  #score{top:16px;left:16px;color:#ffcf64;font-weight:700;font-size:18px}
  #frame-times{position:absolute;z-index:2;left:16px;top:72px;padding:8px 12px;border-radius:8px;pointer-events:none;
    background:#0e1320ed;color:#dafff0;white-space:pre-wrap;font:12px/1.6 monospace;max-width:calc(100% - 60px)}
  @media(max-width:640px),(max-height:520px) {
    #frame-times{top:62px;left:10px;max-width:calc(100% - 36px);padding:6px 8px;font:10px/1.35 monospace}
  }
  #score:empty,#frame-times:empty{display:none}
  #message{bottom:16px;left:50%;transform:translateX(-50%);white-space:pre-wrap;width:max-content;max-width:calc(100% - 32px);text-align:center}
  button{font:inherit;border:1px solid #ffffff26;color:white;cursor:pointer;touch-action:none;user-select:none}
  #restart{top:16px;right:16px}
  #levels{top:16px;right:112px}
  #destinations,#level-error{position:absolute;z-index:4;top:65px;right:16px;max-width:75%;max-height:60%;overflow:auto;background:#10151ef5;padding:6px;border-radius:10px}
  #destinations button{display:block;position:static;width:100%;text-align:left;padding:12px}
  #destinations button:hover{background:#297663}
  #level-error{color:#ffc899}
  #level-error:empty{display:none}
  #loading{position:absolute;inset:0;z-index:9;box-sizing:border-box;padding:24px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:12px;
    text-align:center;background:#252a35;pointer-events:none}
  #loading b{font-size:clamp(26px,6vmin,48px);line-height:1.15;overflow-wrap:anywhere;max-width:100%}
  #loading span{color:#b9c2d0;font-size:15px;line-height:1.5;max-width:34em}
  #pad{display:none}
  @media(pointer:coarse) {
    #pad{display:flex;position:absolute;bottom:16px;left:16px;right:16px;gap:4px;align-items:flex-end}
    #pad button{position:static;width:44px;height:44px;padding:0;font-size:19px}
    #pad button:active{background:#297663}
    #pad #use,#pad #jump{margin-left:auto;width:68px;font-size:14px}
    #pad #use{width:56px}
    #pad #use:not([hidden])+#jump{margin-left:0}
    #pad #use.ready:not(:active){background:#72e4c4;color:#0d2019}
    #pad div{display:grid;gap:4px}
    #message{bottom:var(--above-pad,120px);max-width:calc(100% - 48px);white-space:pre-wrap;width:max-content;overflow-wrap:anywhere;pointer-events:none}
  }
  @media(pointer:coarse) and (max-height:480px) and (min-width:480px) {
    #message{bottom:16px;left:calc(50% + 36px);max-width:calc(100% - 290px);font-size:12px;padding:7px 10px}
    body:has(#use:not([hidden])) #message{left:calc(50% + 6px);max-width:calc(100% - 326px)}
  }
  @media(max-width:500px){#message{font-size:11px}}
</style></head><body>
<canvas id="view" tabindex="0"></canvas><div id="score"></div><div id="frame-times"></div>
<div id="message">Loading scene…</div><button id="restart">Restart</button>
<button id="levels" hidden>Levels</button><div id="destinations" hidden></div><div id="level-error"></div>
<div id="pad"><button id="a">←</button><div><button id="w">↑</button><button id="s">↓</button></div>
<button id="d">→</button><button id="use" hidden>Use</button><button id="jump">Jump</button></div>
<div id="loading" role="status"><b></b><span id="loading-text">Loading…</span></div>
<script type="module" src="./main.js"></script></body></html>`;

// The debugger already shows score and restart. Leave its shallow live pane
// for the game, its messages and touch controls.
const debugHtml = html.replace('</style>', `
  @media(max-width:960px), (max-height:540px) {
    #score,#restart{display:none}
    #message{top:4px;bottom:auto;font-size:11px;padding:3px 6px;max-width:95%;white-space:pre-wrap;width:max-content;pointer-events:none}
    #levels{right:4px;top:4px;padding:5px}
    #pad{bottom:4px;left:6px;right:6px}
    #pad button{width:36px;height:36px}
    #pad #jump{width:58px}
    #pad #use{width:46px}
  }
  @media(max-height:540px) {
    #pad div{display:flex}
  }
</style>`).replace('</body>', '<div id="logic-debug" hidden></div></body>');

const escapes: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;' };

/** Only a project that has a display or touch controls carries their styles. */
function page(project: GameProject, source: string) {
  source = source.replace('<b></b>', () => '<b>' + project.name.replace(/[&<>]/g, c => escapes[c]) + '</b>');
  const extra = (project.controls ? controlsCss : '') + (project.controls?.stick ? '  @media(max-width:640px){body{' + aboveStick + '}}\n' : '') + (project.hud ? hudCss + `
  #message{z-index:3;pointer-events:none}
  #message:empty,#restart[hidden]{display:none}
` : '');
  return extra ? source.replace('</style>', () => extra + '</style>') : source;
}

// In the editor a failed start is thrown from a timer, which reports the lines it
// passed through. The guest of an exported game only shows its message.
const authoringScript = `
const report = error => setTimeout(() => { throw error; });
const watch = hooks => Object.create(hooks, { start: { value: hooks.start && (game => {
  const started = hooks.start(game);
  if (typeof started?.then === 'function') started.then(undefined, report);
  return started;
}) } });
const watched = script.createHooks ? { createHooks: () => watch(script.createHooks()) } : watch(script);
const view = document.getElementById('view');
const drawn = () => requestAnimationFrame(() => requestAnimationFrame(() => view.setAttribute('data-game-drawn', '')));
const at = links => { view.setAttribute('data-game-level', links.id); return links; };
`;

function launcher(language:string,linked:boolean,breakpoints?:string[],replayable?:boolean,authoring=false,preload:string[]=[]) {
  const level=authoring ? 'at(links)' : 'links';
  const args=linked ? ', '+(JSON.stringify(breakpoints)??'undefined')+', '+level :
    breakpoints ? ', '+JSON.stringify(breakpoints) : '';
  const options=replayable===undefined ? args :
    ', '+(JSON.stringify(breakpoints)??'undefined')+', '+(linked?level:'undefined')+', '+replayable;
  const boot="fetch('./scene.json').then(response => response.json()).then(scene => play(scene, "+(authoring?'watched':'script')+options+"))"+(authoring?'.then(drawn)':'');
  return `${preload.map(name=>`import './${name}';\n`).join('')}import { play } from './sdk.js';
import * as script from './game.${language}';
${authoring ? authoringScript : ''}${linked ? `fetch('./studio-levels.json').then(r=>r.json()).then(links=>
    ${boot}.catch(error=>{
      if(links.id==='home')throw error;
      console.warn('Returning home after level startup failed: '+String(error));
      return globalThis.softn.apps.openLevel('home',links.state,true);
    }))` : boot}
  .catch(error => { ${authoring ? 'report(error)' : 'console.error(String(error))'}; for (const id of ['message', 'loading-text']) { const line = document.getElementById(id); if (line) line.textContent = String(error); } });`;
}

type BundleOptions = {
  packTextures?: boolean;
  /** Played inside the editor, which points errors at the author's lines. */
  authoring?: boolean;
};

// Keep pixels out of scene.json so the native worker can load them directly.
// Shader nodes are resident even in a streamed world. Only copy the affected
// branches since archiveScene can share references with the editable project.
function packTextureAssets(scene: GameProject, assets: Record<string, string>) {
  const ids = new Map<string, number>();
  function pack(texture: ShaderTexture): ShaderTexture {
    if (texture.rgba.length < 16384) return texture;
    let archiveId = ids.get(texture.rgba);
    if (archiveId === undefined) {
      archiveId = ids.size;
      if (archiveId >= maxTextureAssets) throw new Error('Too many packed textures.');
      ids.set(texture.rgba, archiveId);
      assets[textureAssetPath(archiveId)] = texture.rgba;
    }
    return { ...texture, rgba: '', archiveId };
  }
  if (scene.sprites) {
    scene.sprites = Object.fromEntries(Object.entries(scene.sprites).map(([name, sheet]) =>
      [name, sheet.image ? { ...sheet, image: pack(sheet.image) } : sheet]));
  }
  scene.nodes = scene.nodes.map(node => {
    const shader = node.shader;
    if (!shader?.program || (!shader.program.texture && !shader.program.maps)) return node;
    const program = { ...shader.program };
    if (program.texture) program.texture = pack(program.texture);
    if (program.maps) program.maps = program.maps.map(map => map && pack(map));
    return { ...node, shader: { ...shader, program } };
  });
}

export function gameFiles(project: GameProject, breakpoints?: string[], options?: BundleOptions) {
  const { code = starterCode, language = 'js', assets, scene } = archiveScene(project);
  const agent=agentForProject(project);
  const sdk=agent ? agentRuntime() : runtime;
  // archiveScene strips the backend and linked levels. Keep the SDK's
  // replay safeguards even when the script doesn't call fetch directly.
  const replayable=agent ? !project.backend && !project.levels?.length &&
    !Object.entries(project.files ?? {}).some(([name, text]) => typeof text === 'string' && isScript(name) && replayWarning(text)) && !replayWarning(code) : undefined;
  if (options?.packTextures !== false) packTextureAssets(scene, assets);
  const backend = gameBackendFiles(project.backend);
  const { databases: more, ...details } = project.manifest ?? {};
  const databases = [...'databases' in backend.manifest ? backend.manifest.databases : [], ...Array.isArray(more) ? more : []];
  // Preserve only the authoring data archiveScene strips. The runtime still
  // reads the compact scene, and there is just one copy of each model/script.
  const edits = project.nodes.flatMap(({ id, modifiers, rig, prefab, shader }) => {
    const graph = shader?.graph;
    return modifiers || rig || prefab || graph ? [{ id, modifiers, rig, prefab, graph }] : [];
  });
  if (edits.length || project.prefabs?.length || project.streaming) {
    assets['studio-edit.json'] = JSON.stringify({
      version: 1, edits, prefabs: project.prefabs,
      order: project.streaming ? project.nodes.map(n => n.id) : undefined,
    });
  }
  const levels=project.levels ?? [];
  assets['studio-render.json']=JSON.stringify(studioRenderSettings(project));
  if(levels.length) {
    assets['studio-levels.json']=JSON.stringify({version:1,id:'home',menu:project.levelMenu,levels:levels.map(({id,name,url,sha256})=>({id,name,url,sha256}))});
    assets['level-game.js']=launcher('js',true,undefined,replayable,options?.authoring,project.preload);
    assets['level-game.ts']=launcher('ts',true,undefined,replayable,options?.authoring,project.preload);
    const permissions=levelPolicy(levels);
    if(permissions)assets['permission.json']=JSON.stringify({permissions});
  }
  return {
    ...assets,
    ...backend.files,
    'manifest.json': JSON.stringify({ name: scene.name, version: '1.0.0', engine: 2, main: 'index.html', theme: 'dark', ...details,
      ...backend.manifest, ...(databases.length && { databases }), agent }),
    'index.html': page(project, breakpoints ? debugHtml : html),
    'scene.json': JSON.stringify(scene),
    'sdk.js': (options?.packTextures === false ? '' : packedTextureMarker) + sdk + sdkMarker,
    ['game.' + language]: code,
    'main.js': launcher(language,!!levels.length,breakpoints,replayable,options?.authoring,project.preload),
  };
}

/** At the end of the SDK of a game that knows the scenes of today. One exported
 * earlier does not know 2D scenes, materials and the lens effects. */
export const sdkMarker = '\n//# softn-game-sdk 2\n';

const replaceable=new Set(['index.html','main.js','permission.json']);

/** The author's permissions, and the hosts the linked levels need. */
function withLevelHosts(own:string,levels:string) {
  const policy=JSON.parse(own);
  if(policy.permissions?.net)throw new Error('Review the custom network policy in permission.json before changing remote levels.');
  return JSON.stringify({...policy,permissions:{...policy.permissions,...JSON.parse(levels).permissions}},null,2);
}

/** Keep compressed child archives separate from text, including in editor Play. */
export function playFiles(project:GameProject,breakpoints?:string[],options?:BundleOptions) {
  const files:Record<string,string|Uint8Array>=gameFiles(project,breakpoints,options);
  for(const link of project.levels ?? [])if(link.bundle) {
    // Decode bytes without an intermediate array of UTF-16 characters. A
    // destination is inspected when attached, exported, or opened by the host.
    const binary=atob(link.bundle);
    const bytes=new Uint8Array(binary.length);
    for(let i=0;i<binary.length;i++)bytes[i]=binary.charCodeAt(i);
    files['levels/'+link.id+'.softn']=bytes;
  }
  // The game's own page, launcher or permissions stand in for the ones written above.
  for(const [name,content] of Object.entries(project.files ?? {})) {
    if(name in files && !replaceable.has(name))throw new Error('Rename the file '+name+'. An object in the scene uses this name.');
    files[name]=name==='permission.json' && name in files ? withLevelHosts(String(content),String(files[name])) : content;
  }
  return files;
}

// Refuse while the project is still open. A player or Open project would only
// turn the file down later, when it may be the one copy left.
function checkSizes(files: [string, Uint8Array | [Uint8Array, object]][]) {
  let total = 0;
  for (const [name, entry] of files) {
    const { length } = Array.isArray(entry) ? entry[0] : entry;
    total += length;
    if (length > MAX_ZIP_FILE_BYTES) {
      const what = name === 'studio-edit.json' ? 'The prefab library' : name;
      throw new Error(what + ' is ' + megabytes(length) + '. A game can hold up to 64 MB in one file. ' +
        (name === 'studio-edit.json' ? 'Remove prefabs you no longer need.' : 'Use smaller models or textures.'));
    }
  }
  if (total > maxProjectBytes) {
    throw new Error('This game is ' + megabytes(total) + '. Game Studio opens games up to 96 MB. ' +
      reduceProject);
  }
}

const packed=/\.(?:softn|png|jpe?g|webp|avif|gif|mp3|ogg|m4a|mp4|webm|woff2|ktx2|zip|gz)$/i;

export function bundleGame(project: GameProject, cover?: Uint8Array) {
  const entries = playFiles(project);
  if (cover) {
    entries['manifest.json'] = JSON.stringify({ ...JSON.parse(String(entries['manifest.json'])), thumbnail: 'cover.jpg' });
  }
  const files = Object.entries(entries).map(([name, source]): [string, Uint8Array | [Uint8Array, object]] => {
    if(typeof source==='string')return [name,strToU8(source)];
    if(name.startsWith('levels/'))inspectLevel(source);
    // Embedded levels are already ZIPs. Store them intact for direct reads, and so everything else that is packed already.
    return [name,packed.test(name) ? [source,{level:0}] : source];
  });
  if (cover) files.push(['cover.jpg', [cover, {level:0}]]);
  checkSizes(files);
  // A repeated export of the same files must not invalidate a pinned level URL.
  return zipSync(Object.fromEntries(files), { level: 6, mtime:new Date(2000,0,1) });
}
