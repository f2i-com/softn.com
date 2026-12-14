import { expect,it,vi } from 'vitest';
import { strToU8,zipSync } from 'fflate';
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
  'backend/main.js':'server',
  'permission.json':'{}',
  'levels/other.softn':'nested',
}).map(([name,data])=>[name,strToU8(data)])));
const config={permissions:{permissions:{net:{enabled:true as const,allowed_hosts:['assets.example.org']}}},
  granted:()=>true,signal:new AbortController().signal};
const url='https://assets.example.org/ridge.softn';
async function campaign(links:object[]) {
  return ContainerArchive.open({
    'manifest.json':JSON.stringify({engine:2,main:'index.html'}),
    'scene.json':'{}','index.html':'parent html','sdk.js':'parent sdk','level-game.ts':'parent boot',
    'studio-levels.json':JSON.stringify({version:1,menu:false,levels:links}),
    'levels/embedded.softn':bytes,
  });
}

it('maps only the game and scene assets into the parent runtime and keeps the root available',async()=>{
  const root=await campaign([{id:'embedded'}]);
  const {archive,arrival}=await openStudioLevel(root,'embedded','{"stats":{"keys":2}}',config);
  expect(archive.readText('index.html')).toBe('parent html');
  expect(archive.readText('sdk.js')).toBe('parent sdk');
  expect(archive.readText('main.js')).toBe('parent boot');
  expect(archive.readText('models/actor.gltf')).toBe('model');
  expect(archive.readText('environment.rgbe')).toBe('sky');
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
