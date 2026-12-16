import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { checkedFiles, checkObservation, editFiles, exportSources, readFile, sourceArchive } from '../src/studioFiles';

describe('Studio source workspace', () => {
  it('applies edits to a copy in order and replaces dollar signs literally', () => {
    const old = new Map([['main.ts','export const price = 2;'],['old.txt','old']]);
    const files = editFiles(old, [
      {path:'main.ts', mode:'replace', find:'2', text:'"$&"'},
      {path:'old.txt', mode:'delete'},
      {path:'test.txt', mode:'write', text:'hello'},
      {path:'test.txt', mode:'append', text:' there'},
    ]);
    expect(files.get('main.ts')).toBe('export const price = "$&";');
    expect(files.get('test.txt')).toBe('hello there');
    expect(files.has('old.txt')).toBe(false);
    expect(old.get('old.txt')).toBe('old');
    expect(old.get('main.ts')).toContain('2');
  });
  it('rejects ambiguous edits without partial writes', () => {
    const old = new Map([['x.ts','aaa']]);
    expect(() => editFiles(old, [
      {path:'y.ts',mode:'write',text:'partial'},
      {path:'x.ts',mode:'replace',find:'aa',text:'b'},
    ])).toThrow(/exactly once/);
    expect(old.size).toBe(1);
    expect(() => editFiles(old, [{path:'x.ts',mode:'delete',text:''}])).toThrow();
    expect(() => editFiles(old, [{path:'x.ts',mode:'write',text:'a'.repeat(4097)}])).toThrow();
  });
  it('checks paths, aliases, file counts and byte budgets before archiving', () => {
    for (const path of ['../x', 'a\\b', '/index.html', '.env', 'x.env', 'C:/x', 'nul.jpg', 'a./b', 'a//b',
      'constructor/x', 'db.sqlite','123','secret.json', '__proto__', 'x.zip.base64', 'x\0x', 'a/'.repeat(9)+'b'])
      expect(() => checkedFiles(new Map([[path,'']]))).toThrow();
    for (const alias of ['SRC', 'src/index.html'])
      expect(() => checkedFiles(new Map([['src',''],[alias,'']]))).toThrow();
    expect(() => checkedFiles(new Map(Array.from({length:129}, (_,i) => ['i'+i,''])))).toThrow();
    expect(() => checkedFiles(new Map([['x.ts','🚲'.repeat(4*1024*1024+1)]]))).toThrow(/16 MiB/);
  });
  it('paginates UTF-16 text without splitting surrogate pairs', () => {
    const files = new Map([['x.js','a'.repeat(4095)+'🚲']]);
    const page = readFile(files,'x.js',0);
    expect(page.nextOffset).toBe(4095);
    expect(readFile(files,'x.js',page.nextOffset).text).toBe('🚲');
    expect(() => readFile(files,'x.js',4096)).toThrow();
  });
  it('keeps private handoff notes out of runtime files and retains them in source downloads', () => {
    const files = new Map([['game.ts','source'],['STUDIO.md','Private TODO']]);
    expect([...exportSources(files).keys()]).toEqual(['game.ts']);
    expect(strFromU8(unzipSync(sourceArchive(files))['STUDIO.md'])).toBe('Private TODO');
    expect(files.size).toBe(2);
  });
  it('checks a nonempty selection of public fields structurally without executing expressions', () => {
    const state = {orders:[{open:true,id:1}], total:1};
    expect(checkObservation(state,{orders:[{id:1,open:true}]})).toEqual([]);
    expect(checkObservation(state,{total:'1', 'orders.length':1})).toEqual(['total','orders.length']);
    expect(() => checkObservation(state,{})).toThrow();
  });
});
