import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { BundleArchive, sha256Hex } from '@softn/bundle-format';
import { ContainerArchive } from '../src/archive';
import { selectEngineTier } from '../src/engine-tier';
import { containerRuntimeNeeds } from '../src/runtime-needs';
import { openStudioLevel } from '../src/studio-levels';
import { mountSoftNContainer } from '../src/softn-app';

type Files=Record<string,string|Uint8Array>;
function pack(files:Files,prefix='') {
  return zipSync(Object.fromEntries(Object.entries(files).map(([name,data])=>
    [prefix+name,typeof data==='string' ? strToU8(data) : data])));
}

const options={permissions:{},granted:()=>false,signal:new AbortController().signal};
const base:Files={
  'manifest.json':JSON.stringify({name:'Travel',engine:2,main:'index.html'}),
  'index.html':'<!doctype html><html><body><div id="out">Loading</div><script src="main.js"></script></body></html>',
  'scene.json':JSON.stringify({version:1,nodes:[]}),
  'sdk.js':'export const name="parent";',
  'main.js':'document.getElementById("out").textContent="ready";',
};
const ridge=pack({...base,'game.js':'export const score=4;',
  'scene.json':JSON.stringify({version:1,nodes:[],renderer:'webgl2',bloom:.5}),
  'studio-render.json':'{"api":"untrusted"}',
});
const lake=pack({...base,'game.ts':'export const score:number=6;','models/bird.gltf':'asset'});
const campaign:Files={
  ...base,
  'game.js':'export const score=3;',
  'level-game.js':'const page="ridge";',
  'level-game.ts':'const page="lake";',
  'studio-levels.json':JSON.stringify({version:1,levels:[{id:'ridge'},{id:'lake'}]}),
  'levels/ridge.softn':ridge,'levels/lake.softn':lake,
};

afterEach(()=>{
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.innerHTML='';
});

describe('Game Studio startup',()=>{
  it('does not inflate archived levels until chosen, even with a single top-level directory',async()=>{
    const read=vi.spyOn(BundleArchive.prototype,'read');
    const transient=vi.spyOn(BundleArchive.prototype,'readTransient');
    const root=await ContainerArchive.open(pack(campaign,'dist/'));
    const files=root.exportWorkerVfs();
    expect(files.binaryFiles).toEqual({});
    expect(files.textFiles['level-game.ts']).toBeUndefined();
    expect(files.textFiles['level-game.js']).toBeUndefined();
    expect(selectEngineTier([],files.textFiles)).toBe('lite');
    expect(read.mock.calls.some(([path])=>path.endsWith('.softn'))).toBe(false);
    expect(transient).not.toHaveBeenCalled();
    for(const id of ['ridge','lake','ridge']) {
      const child=await openStudioLevel(root,id,'{}',options);
      const vfs=child.archive.exportWorkerVfs();
      expect(selectEngineTier([],vfs.textFiles)).toBe(id==='lake' ? 'typescript' : 'lite');
      expect(JSON.parse(vfs.textFiles['studio-render.json'])).toEqual(
        id==='lake' ? {api:'auto',post:false} : {api:'webgl2',post:true});
      expect(vfs.textFiles['main.js']).toContain(id);
      child.archive.dispose();
    }
    const entries=transient.mock.calls.map(([path])=>path);
    expect(entries.filter(n=>n.endsWith('.softn'))).toEqual([
      'dist/levels/ridge.softn','dist/levels/lake.softn','dist/levels/ridge.softn',
    ]);
    expect(entries).not.toContain('sdk.js');
    expect(read.mock.calls.some(([path])=>path.endsWith('.softn'))).toBe(false);
    expect(root.readText('level-game.ts')).toContain('lake');
    expect(root.exportFrontendVfs().binaryFiles['levels/lake.softn']).toEqual(lake);
    root.dispose();
    expect(root.readFrontendBytesOnce('levels/ridge.softn',10000)).toBeNull();
  });

  it('preserves ordinary apps with similar filenames and the frontend boundary for one-shot reads',async()=>{
    const root=await ContainerArchive.open({...base,'level-game.ts':'const age=1;',
      'levels/ridge.softn':ridge,'private/secret.bin':ridge});
    expect(root.exportWorkerVfs().binaryFiles['levels/ridge.softn']).toBe(ridge);
    expect(root.exportWorkerVfs().textFiles['level-game.ts']).toBe('const age=1;');
    expect(root.readFrontendBytesOnce('private/secret.bin',10000)).toBeNull();
    expect(root.readFrontendBytesOnce('levels/ridge.softn',0)).toBeNull();
    expect(root.readFrontendBytesOnce('levels/ridge.softn',ridge.length)).toBe(ridge);
    root.dispose();
  });

  it('refuses an oversized or cancelled selection before inflating its ZIP entry',async()=>{
    const large=new Uint8Array(16*1024*1024+1);
    const root=await ContainerArchive.open(pack({...campaign,'levels/ridge.softn':large}));
    const read=vi.spyOn(BundleArchive.prototype,'readTransient');
    const controller=new AbortController();
    controller.abort();
    await expect(openStudioLevel(root,'lake','{}',{...options,signal:controller.signal})).rejects.toThrow(/cancelled/);
    await expect(openStudioLevel(root,'ridge','{}',options)).rejects.toThrow(/too large/);
    expect(read).not.toHaveBeenCalled();
    expect(root.exportWorkerVfs().textFiles['game.js']).toBeDefined();
    root.dispose();
  });

  it('releases child archives on bad data, preserves the home map and supports retry',async()=>{
    const invalid=pack({...base,'game.js':'bad','scene.json':'{}'});
    const root=await ContainerArchive.open({...campaign,'levels/lake.softn':invalid});
    const release=vi.spyOn(BundleArchive.prototype,'release');
    await expect(openStudioLevel(root,'lake','{}',options)).rejects.toThrow('Unsupported Game Studio scene.');
    expect(release).toHaveBeenCalledTimes(1);
    const {archive}=await openStudioLevel(root,'ridge','{}',options);
    expect(release).toHaveBeenCalledTimes(2);
    expect(root.readText('main.js')).toContain('ready');
    archive.dispose();
    root.dispose();
  });

  it('inspects only embedded scripts for offline tiers without decoding child assets or SDKs',async()=>{
    const read=vi.spyOn(BundleArchive.prototype,'readTransient');
    const app=await containerRuntimeNeeds(pack({...campaign,
      'levels/lang.softn':pack({...base,'game.js':'new Intl.DateTimeFormat()'}),
      'studio-levels.json':JSON.stringify({version:1,levels:[{id:'lake'},{id:'ridge'},{id:'lang'}]}),
    }));
    expect(app.tiers.sort()).toEqual(['javascript','lite','typescript']);
    expect(app.models).toBe(true);
    expect(read.mock.calls.map(([path])=>path).filter(name=>!name.endsWith('.softn'))).toEqual(['game.ts','game.js','game.js']);
    const jsOnly=await containerRuntimeNeeds({...campaign,
      'studio-levels.json':JSON.stringify({version:1,levels:[{id:'ridge'}]})});
    expect(jsOnly.tiers).toEqual(['lite']);
    expect(jsOnly.models).toBe(false);
  });

  it('handles streamed downloads with inaccurate lengths, releases the reader and drops cancelled child maps',async()=>{
    const url='https://cdn.example.org/level.softn';
    const root=await ContainerArchive.open({...campaign,
      'studio-levels.json':JSON.stringify({version:1,levels:[{id:'web',url,sha256:await sha256Hex(ridge)}]})});
    const permissions={permissions:{net:{enabled:true,allowed_hosts:['cdn.example.org']}}};
    const remote={...options,permissions,granted:()=>true,onRemote:vi.fn()};
    const releaseLock=vi.fn();
    const fetchMock=vi.fn(async()=>{
      const read=vi.fn()
        .mockResolvedValueOnce({value:ridge.subarray(0,50)})
        .mockResolvedValueOnce({value:ridge.subarray(50)})
        .mockResolvedValueOnce({done:true});
      return {ok:true,headers:{get:()=> '20'},body:{getReader:()=>({read,releaseLock})}};
    });
    vi.stubGlobal('fetch',fetchMock);
    const child=await openStudioLevel(root,'web','{}',remote);
    expect(child.archive.has('game.js')).toBe(true);
    expect(remote.onRemote).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(url,expect.objectContaining({credentials:'omit',redirect:'error'}));
    expect(releaseLock).toHaveBeenCalledTimes(1);
    child.archive.dispose();
    const disposed=vi.spyOn(ContainerArchive.prototype,'dispose');
    const grant=vi.fn().mockReturnValueOnce(true).mockReturnValueOnce(true).mockReturnValue(false);
    await expect(openStudioLevel(root,'web','{}',{...remote,granted:grant})).rejects.toThrow(/revoked/);
    expect(disposed).toHaveBeenCalledTimes(1);
    expect(releaseLock).toHaveBeenCalledTimes(2);
    root.dispose();
  });

  it('runs JS-only home and linked pages in the lite VM and returns home with the arrival state',async()=>{
    const host=document.createElement('div');
    document.body.appendChild(host);
    const lite=readFileSync(resolve(__dirname,'../dist/runtime/engines/zipp-javascript-lite.wasm'));
    const source=pack({...campaign,
      'main.js':`fetch('./studio-levels.json').then(r=>r.json()).then(route=>{
        if(route.state) document.getElementById('out').textContent='home '+route.state.total;
        else softn.apps.openLevel('ridge',{total:1});
      });`,
      'level-game.js':`fetch('./studio-levels.json').then(r=>r.json()).then(route=>{
        softn.apps.openLevel('home',{total:route.state.total+1});
      });`,
    });
    const handle=await mountSoftNContainer(host,{source,isolation:'inline',permissionMode:'deny',
      persistStorage:false,engineWasm:{lite}});
    try {
      await expect.poll(()=>handle.shadowRoot.getElementById('out')?.textContent,{timeout:6000}).toBe('home 2');
    } finally { handle.dispose(); }
  });
});
