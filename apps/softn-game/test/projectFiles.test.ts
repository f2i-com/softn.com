import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { readProjectFiles, unzipProject } from '../src/projectFiles';

const bytes = strToU8('[gd_scene format=3]');

describe('local project resources', () => {
  it('preserves relative names and scripts and ignores cached imports', () => {
    const archive = zipSync({ 'app/start.tscn': bytes, 'app/hero.gd': bytes, 'app/.godot/a.png': bytes,
      'app/arm.tres': bytes, 'app/area/start.tscn': bytes });
    expect([...unzipProject(archive).keys()]).toEqual(['app/start.tscn','app/hero.gd','app/arm.tres','app/area/start.tscn']);
  });
  it('rejects parent paths, absolute paths and collisions', () => {
    for (const name of ['a/../main.tscn','/main.tscn','D:/main.tscn']) {
      expect(() => unzipProject(zipSync({ [name]: bytes }))).toThrow(/path/);
    }
    expect(() => unzipProject(zipSync({ 'dir/a.tscn': bytes, './dir/a.tscn': bytes }))).toThrow(/Duplicate/);
  });
  it('uses selected folder paths when file metadata is unavailable in the worker', async () => {
    const file = new File([bytes], 'main.tscn');
    const data = await readProjectFiles([file, file], ['a/main.tscn', 'b/main.tscn']);
    expect([...data.keys()]).toEqual(['a/main.tscn', 'b/main.tscn']);
    await expect(readProjectFiles([file,file])).rejects.toThrow(/Duplicate/);
  });
});
