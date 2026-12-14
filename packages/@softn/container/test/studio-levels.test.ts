import { expect,it,vi } from 'vitest';
import { strToU8,unzipSync,zipSync } from 'fflate';
import { sha256Hex } from '@softn/bundle-format';
import { bytesToBase64,ContainerArchive } from '../src/archive';
import { openStudioLevel } from '../src/studio-levels';

const bytes=zipSync(Object.fromEntries(Object.entries({
  'manifest.json':JSON.stringify({engine:2,main:'index.html'}),
  'scene.json':JSON.stringify({version:1,nodes:[]}),
  'game.ts':'export function start(){}',
  'index.html':'child html',
  'sdk.js':'child sdk',
  'models/actor.gltf':'model',
  'world/-2_0.json':'[]',
  'environment.rgbe':'sky',
  'textures/0.rgba':'qrvM/w==',
  'textures/extra.js':'blocked',
  'backend/main.js':'server',
  'permission.json':'{}',
  'levels/other.softn':'nested',
}).map(([name,data])=>[name,strToU8(data)])));
const config={permissions:{permissions:{net:{enabled:true as const,allowed_hosts:['assets.example.org']}}},
  granted:()=>true,signal:new AbortController().signal};
const url='https://assets.example.org/ridge.softn';
async function campaign(links:object[],child=bytes,sdk='parent sdk') {
  return ContainerArchive.open({
    'manifest.json':JSON.stringify({engine:2,main:'index.html'}),
    'scene.json':'{}','index.html':'parent html','sdk.js':sdk,'level-game.ts':'parent boot',
    'studio-levels.json':JSON.stringify({version:1,menu:false,levels:links}),
    'levels/embedded.softn':child,
  });
}

const map={archiveId:0,width:1,height:1,rgba:''};
function withMaps(program:object,encoded:string|null='qrvM/w==',count=1) {
  const entries=unzipSync(bytes);
  entries['scene.json']=strToU8(JSON.stringify({version:1,nodes:Array.from({length:count},()=>({shader:{program}}))}));
  if(encoded===null)delete entries['textures/0.rgba'];
  else entries['textures/0.rgba']=strToU8(encoded);
  return zipSync(entries);
}

it('expands only packed image slots for older parent SDKs and keeps current parents on the worker path',async()=>{
  const inline={width:1,height:1,rgba:'/////w=='};
  const program={texture:map,maps:[inline,null,{...map,linear:true}]};
  const child=withMaps(program);
  for(const packed of [false,true]) {
    const sdk=(packed?'// softn-packed-textures-v1\n':'')+'parent sdk';
    const root=await campaign([{id:'embedded'}],child,sdk);
    const {archive}=await openStudioLevel(root,'embedded','{}',config);
    expect(archive.readText('sdk.js')).toBe(sdk);
    const unpacked={width:1,height:1,rgba:'qrvM/w=='};
    expect(JSON.parse(archive.readText('scene.json')!).nodes[0].shader.program).toEqual(packed ? program :
      {texture:unpacked,maps:[inline,null,{...unpacked,linear:true}]});
    expect(archive.has('textures/0.rgba')).toBe(packed);
    archive.dispose();
    root.dispose();
  }
});

it('bounds the expanded scene size and rejects malformed linked textures for older SDKs',async()=>{
  const oversized=withMaps({texture:{...map,width:512,height:512}},'AAAA'.repeat(349525)+'AA==',13);
  for(const child of [
    oversized,
    withMaps({texture:{...map,archiveId:'0'}}),
    withMaps({texture:map},null),
    withMaps({texture:{...map,width:2}}),
    withMaps({texture:map},'@@@@@@=='),
  ]) {
    const root=await campaign([{id:'embedded'}],child);
    await expect(openStudioLevel(root,'embedded','{}',config)).rejects.toThrow(/texture/i);
    root.dispose();
  }
});

it('maps only the game and scene assets into the parent runtime and keeps the root available',async()=>{
  const root=await campaign([{id:'embedded'}]);
  const {archive,arrival}=await openStudioLevel(root,'embedded','{"stats":{"keys":2}}',config);
  expect(archive.readText('index.html')).toBe('parent html');
  expect(archive.readText('sdk.js')).toBe('parent sdk');
  expect(archive.readText('main.js')).toBe('parent boot');
  expect(archive.readText('models/actor.gltf')).toBe('model');
  expect(archive.readText('environment.rgbe')).toBe('sky');
  expect(archive.readText('textures/0.rgba')).toBe('qrvM/w==');
  expect(archive.has('textures/extra.js')).toBe(false);
  expect(archive.readText('world/-2_0.json')).toBe('[]');
  expect(archive.has('game.ts')).toBe(true);
  for(const path of ['levels/other.softn','backend/main.js','permission.json'])expect(archive.has(path)).toBe(false);
  expect(JSON.parse(arrival)).toMatchObject({id:'embedded',state:{stats:{keys:2}},menu:false});
  archive.dispose();
  expect((await openStudioLevel(root,'home','{}',config)).archive).toBe(root);
  for(const id of ['undeclared','../embedded','__proto__','https://other.example.com'])
    await expect(openStudioLevel(root,id,'{}',config)).rejects.toThrow();
  root.dispose();
});

it('checks consent, declared host, digest and revocation before accepting a remote level',async()=>{
  const sha256=await sha256Hex(bytes);
  const root=await campaign([{id:'ok',url,sha256},{id:'wrong',url,sha256:'1'.repeat(64)},
    {id:'other',url:'https://elsewhere.test/a',sha256}]);
  const netFetchHandler=vi.fn(async()=>({ok:true,status:200,statusText:'OK',headers:{},base64:bytesToBase64(bytes)}));
  const options={...config,netFetchHandler};
  await expect(openStudioLevel(root,'ok','{}',{...options,granted:()=>false})).rejects.toThrow(/Allow network/);
  await expect(openStudioLevel(root,'other','{}',options)).rejects.toThrow(/Allow network/);
  expect(netFetchHandler).not.toHaveBeenCalled();
  await expect(openStudioLevel(root,'wrong','{}',options)).rejects.toThrow(/SHA-256/);
  const grant=vi.fn().mockReturnValueOnce(true).mockReturnValue(false);
  await expect(openStudioLevel(root,'ok','{}',{...options,granted:grant})).rejects.toThrow(/revoked/);
  const level=await openStudioLevel(root,'ok','{}',options);
  expect(netFetchHandler).toHaveBeenLastCalledWith({url,method:'GET',headers:{}});
  expect(level.archive.readText('models/actor.gltf')).toBe('model');
  expect(level.arrival).not.toContain(url);
  level.archive.dispose();root.dispose();
});

it('cancels while waiting for a stalled native adapter',async()=>{
  const root=await campaign([{id:'ridge',url,sha256:await sha256Hex(bytes)}]);
  const controller=new AbortController();
  const pending=openStudioLevel(root,'ridge','{}',{...config,signal:controller.signal,
    netFetchHandler:()=>new Promise(()=>{})});
  await Promise.resolve();
  controller.abort();
  await expect(pending).rejects.toThrow(/cancelled/);
  root.dispose();
});
