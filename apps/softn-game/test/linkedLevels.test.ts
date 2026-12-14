import { expect,it,vi } from 'vitest';
import { unzipSync, strFromU8 } from 'fflate';
import { createProject } from '@softn/game';
import { bundleGame, embeddedLevel, playFiles } from '../src/bundle';

it('keeps the published fingerprint stable across unchanged exports',()=>{
  const scene=createProject('Same level');
  vi.useFakeTimers();
  try {
    vi.setSystemTime(new Date(2025,1,1));
    const first=bundleGame(scene);
    vi.setSystemTime(new Date(2026,11,14));
    expect(bundleGame(scene)).toEqual(first);
  } finally {vi.useRealTimers();}
});

it('packages child games unchanged outside scene data, with network access only for live destinations',()=>{
  const project=createProject('Festival');
  const child=bundleGame(createProject('Cove'));
  project.levels=[embeddedLevel('cove',child)];
  expect(playFiles(project)['levels/cove.softn']).toEqual(child);
  const archive=unzipSync(bundleGame(project));
  expect(archive['levels/cove.softn']).toEqual(child);
  expect(archive['permission.json']).toBeUndefined();
  expect(JSON.parse(strFromU8(archive['scene.json']))).not.toHaveProperty('levels');
  expect(JSON.parse(strFromU8(archive['studio-levels.json'])).levels).toEqual([{id:'cove',name:'Cove'}]);
  project.levels.push({id:'bay',name:'Bay',url:'https://cdn.example.org/bay.softn',sha256:'f'.repeat(64)});
  const network=playFiles(project);
  expect(network['levels/bay.softn']).toBeUndefined();
  expect(JSON.parse(String(network['permission.json']))).toEqual({permissions:{net:{enabled:true,allowed_hosts:['cdn.example.org']}}});
  expect(()=>embeddedLevel('bad',new Uint8Array(6))).toThrow();
});
