import { studioRenderSettings } from './studio-render-settings';
import { maxTextureAssets, packedTextureMarker, textureAssetPath } from './studio-textures';
import { openBundleArchive, sha256Hex, type BundleArchive } from '@softn/bundle-format';
import { base64ToBytes, ContainerArchive } from './archive';
import { isExternalUrlAllowed, isPrivateOrLocalHost, targetsEmbeddingHost } from './sanitize';
import type { ContainerPermissions, SoftNContainerOptions } from './types';

const limit=16*1024*1024;
const scriptLimit=400000;
const assetPath=/^(?:models\/[\w-]+\.gltf|textures\/\d{1,4}\.rgba|world\/-?\d+_-?\d+\.json|environment\.rgbe)$/;
type RequestOptions={
  permissions:ContainerPermissions;
  granted:()=>boolean;
  onRemote?:()=>void;
  netFetchHandler?:SoftNContainerOptions['netFetchHandler'];
  signal:AbortSignal;
};

async function download(url:string, options:RequestOptions):Promise<Uint8Array> {
  const net=options.permissions.permissions?.net;
  const parsed=new URL(url);
  if(parsed.protocol!=='https:' || !net?.allowed_hosts?.includes(parsed.hostname) ||
     !isExternalUrlAllowed(url,net,options.granted()) || targetsEmbeddingHost(url) || isPrivateOrLocalHost(parsed.hostname.replace(/\.+$/,'')))
    throw new Error('Allow network access to the level host first. Use a public HTTPS address.');
  if(options.signal.aborted)throw new Error('Level change cancelled.');
  options.onRemote?.();
  if(options.netFetchHandler) {
    // Older native network adapters cannot take a signal. Stop waiting for their
    // reply on timeout or revocation, so the previous scene can resume.
    let cancel!:()=>void;
    const aborted=new Promise<never>((_,reject)=>{
      cancel=()=>reject(new Error('Level request timed out or was cancelled.'));
      options.signal.addEventListener('abort',cancel,{once:true});
    });
    const fetchNative=Promise.resolve().then(()=>{
      if(options.signal.aborted)throw new Error('Level change cancelled.');
      return options.netFetchHandler!({url,method:'GET',headers:{}});
    });
    const result=await Promise.race([fetchNative,aborted])
      .finally(()=>options.signal.removeEventListener('abort',cancel));
    if(!result.ok || !result.base64 || result.base64.length>Math.ceil(limit/3)*4)
      throw new Error('The level host did not return a valid binary file.');
    return base64ToBytes(result.base64);
  }
  const response=await fetch(url,{method:'GET',credentials:'omit',referrerPolicy:'no-referrer',redirect:'error',
    mode:'cors',signal:options.signal,cache:'no-store'});
  const declared=Number(response.headers.get('content-length'));
  if(!response.ok || !response.body || declared>limit) {
    await response.body?.cancel();
    throw new Error('Could not download the level. Check the URL and the 16 MiB limit.');
  }
  const reader=response.body.getReader();
  let count=0;
  // The declared length is only a sizing hint. Decompression can yield more
  // bytes. Fill a bounded buffer instead of retaining every network chunk
  // and copying the complete download a second time to concatenate it.
  let result=new Uint8Array(Number.isSafeInteger(declared) && declared>0 ? declared : 0);
  try {
    for(;;) {
      const {done,value}=await reader.read();
      if(done)break;
      const next=count+value.length;
      if(next>limit || options.signal.aborted) {
        await reader.cancel();
        throw new Error(options.signal.aborted ? 'Level change cancelled.' : 'Level exceeds 16 MiB.');
      }
      if(next>result.length) {
        const expanded=new Uint8Array(Math.min(limit,Math.max(65536,next,result.length*2)));
        expanded.set(result.subarray(0,count));
        result=expanded;
      }
      result.set(value,count);
      count=next;
    }
  } finally {
    reader.releaseLock();
  }
  return result.subarray(0,count);
}

export interface StudioPage {
  archive:ContainerArchive;
  arrival:string;
}

const levelId=/^[a-z][a-z0-9_-]{0,39}$/;
interface Route { id:string; name?:string; url?:string; sha256?:string }
function studioRoutes(root:ContainerArchive):{menu?:boolean;levels:Route[]} {
  const config=root.readText('studio-levels.json');
  if(!config || config.length>65536)throw new Error('Invalid Game Studio level list.');
  const routes=JSON.parse(config);
  if(routes?.version!==1 || !Array.isArray(routes.levels) || routes.levels.length>24 ||
    !routes.levels.every((r:Route)=>typeof r?.id==='string' && levelId.test(r.id) && r.id!=='home'))
    throw new Error('Invalid Game Studio level list.');
  return routes;
}

export function embeddedStudioPaths(root:ContainerArchive) {
  try {
    return studioRoutes(root).levels.filter(link=>link.url===undefined).map(link=>'levels/'+link.id+'.softn');
  } catch {
    return [];
  }
}

/** Same-app page transition. The game publisher fixes the code, routes and permission
 * envelope. A guest can select a declared ID but cannot supply a URL, code or file path. */
export async function openStudioLevel(root:ContainerArchive,id:unknown,state:unknown,options:RequestOptions):Promise<StudioPage>{
  if(options.signal.aborted)throw new Error('Level change cancelled.');
  if(typeof id!=='string' || !levelId.test(id) || typeof state!=='string' || state.length>8192 ||
    !root.isStudioCampaign)
    throw new Error('Invalid Game Studio level request.');
  const routes=studioRoutes(root);
  const levels=routes.levels.map(({id,name})=>({id,name}));
  const arrival=JSON.stringify({id,state:JSON.parse(state),menu:routes.menu!==false,levels});
  if(id==='home')return {archive:root,arrival};
  const link=routes.levels.find(item=>item.id===id);
  if(!link)throw new Error('Unknown level.');
  let bytes:Uint8Array|null;
  if(link.url!==undefined) {
    if(typeof link.url!=='string' || typeof link.sha256!=='string' || !/^[a-f0-9]{64}$/.test(link.sha256))
      throw new Error('Invalid level fingerprint.');
    bytes=await download(link.url,options);
    if(bytes.length>limit || await sha256Hex(bytes)!==link.sha256)throw new Error('Level SHA-256 mismatch. Check the published version.');
    if(!options.granted())throw new Error('Network permission was revoked.');
  } else {
    const path='levels/'+id+'.softn';
    bytes=root.readFrontendBytesOnce(path,limit);
  }
  if(!bytes || bytes.length>limit || options.signal.aborted)throw new Error('The level is missing, too large or cancelled.');
  const zip=openBundleArchive(bytes);
  bytes=null;
  let files:Record<string,string>;
  try {
    files=await levelFiles(root,zip,arrival,options.signal);
  } finally {
    // All selected content is now owned by the file map. The archive
    // itself, unused embedded SDK and any sibling payloads can go.
    zip.release();
  }
  if(options.signal.aborted)throw new Error('Level change cancelled.');
  const archive=await ContainerArchive.open(files);
  if(options.signal.aborted || (link.url!==undefined && !options.granted())) {
    archive.dispose();
    throw new Error(options.signal.aborted ? 'Level change cancelled.' : 'Network permission was revoked.');
  }
  return {archive,arrival};
}

function studioScript(zip:BundleArchive) {
  const script=zip.has('game.ts')?'game.ts':'game.js';
  if(!zip.has('scene.json') || !zip.has(script) || !zip.has('sdk.js') || !zip.has('manifest.json') ||
    (zip.declaredSize('scene.json')??0)>limit || (zip.declaredSize(script)??0)>scriptLimit ||
    (zip.declaredSize('manifest.json')??0)>65536)throw new Error('Expected a Game Studio .softn level.');
  return script;
}

/** Offline installs need the selected game's language and model loader.
 * Inspect only the entry script and directory. The root supplies the SDK. */
export function inspectStudioLevel(root:ContainerArchive,path:string) {
  const bytes=root.readFrontendBytesOnce(path,limit);
  if(!bytes) return;
  const zip=openBundleArchive(bytes);
  try {
    const script=studioScript(zip);
    const code=new TextDecoder().decode(zip.readTransient(script));
    return {script,code,models:zip.names().some(n=>n.startsWith('models/') && assetPath.test(n))};
  } finally {
    zip.release();
  }
}

interface LevelMap { archiveId?:number; width:number; height:number; rgba:string }
type LevelNode={shader?:{program?:{texture?:LevelMap;maps?:(LevelMap|null)[]}}};

// A linked game always runs on the parent's SDK. Older SDKs expect all
// pixels inside scene.json. Count repeated references before serialising
// so a small child cannot expand a shared texture into an unbounded scene.
function inlineLegacyMaps(data:{nodes:LevelNode[]},files:Record<string,string>) {
  let remaining=limit;
  for(const node of data.nodes) {
    const program=node?.shader?.program;
    if(!program)continue;
    if(program.maps!==undefined && (!Array.isArray(program.maps) || program.maps.length>3))
      throw new Error('Invalid linked level texture slots.');
    for(const map of [program.texture,...program.maps ?? []]) {
      if(map?.archiveId===undefined)continue;
      const {archiveId,width,height}=map;
      if(!Number.isInteger(archiveId) || archiveId<0 || archiveId>=maxTextureAssets || map.rgba!=='' ||
        ![width,height].every(n=>Number.isInteger(n) && n>0 && n<=512))
        throw new Error('Invalid linked level texture reference.');
      const encoded=files[textureAssetPath(archiveId)];
      const bytes=4*width*height,padding=(3-bytes%3)%3;
      if(!encoded || encoded.length!==Math.ceil(bytes/3)*4 ||
          /[^A-Za-z0-9+/]/.test(encoded.slice(0,encoded.length-padding)) || !encoded.endsWith('='.repeat(padding)))
        throw new Error('Missing or invalid linked level texture.');
      if((remaining-=encoded.length)<0)throw new Error('Linked level textures exceed the older SDK scene limit of 16 MiB.');
      map.rgba=encoded;
      delete map.archiveId;
    }
  }
  if(remaining===limit)return;
  const scene=JSON.stringify(data);
  if(scene.length>limit || new TextEncoder().encode(scene).length>limit)
    throw new Error('Linked level exceeds the older SDK scene limit of 16 MiB.');
  files['scene.json']=scene;
  for(const path of Object.keys(files))if(path.startsWith('textures/'))delete files[path];
}

async function levelFiles(root:ContainerArchive,zip:BundleArchive,arrival:string,signal:AbortSignal) {
  const script=studioScript(zip);
  const assets=zip.names().filter(path=>assetPath.test(path));
  const total=assets.reduce((sum,path)=>sum+(zip.declaredSize(path)??0),0);
  if(total>48*1024*1024)throw new Error('Expanded level assets exceed 48 MiB.');
  const decoder=new TextDecoder();
  const read=(path:string)=>decoder.decode(zip.readTransient(path));
  const scene=read('scene.json');
  const data=JSON.parse(scene);
  if(JSON.parse(read('manifest.json')).engine!==2 || data?.version!==1 || !Array.isArray(data.nodes))
    throw new Error('Unsupported Game Studio scene.');
  // Ignore the child's HTML, bootstrap, runtime, permissions, backend and any nested levels.
  const files:Record<string,string>={
    'manifest.json':root.readText('manifest.json')!,
    'index.html':root.readText('index.html')!,
    'sdk.js':root.readText('sdk.js')!,
    'studio-levels.json':arrival,
    'studio-render.json':JSON.stringify(studioRenderSettings(data)),
    'main.js':root.readText('level-'+script)!,
    'scene.json':scene,
    [script]:read(script),
  };
  if(!files['main.js'])throw new Error('Missing Game Studio level launcher.');
  let batch=scene.length;
  for(const path of assets) {
    // Let cancellation, navigation and the loading indicator run between
    // large groups of assets. Small scenes stay on the synchronous path.
    if(batch>=2*1024*1024) {
      await new Promise(resolve=>setTimeout(resolve,0));
      if(signal.aborted)throw new Error('Level change cancelled.');
      batch=0;
    }
    files[path]=read(path);
    batch+=files[path].length;
  }
  if(!files['sdk.js'].startsWith(packedTextureMarker))inlineLegacyMaps(data,files);
  return files;
}
