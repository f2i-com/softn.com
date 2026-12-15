// @vitest-environment node
import { expect, it } from 'vitest';
import { openBundleArchive } from '@softn/bundle-format';
import { editableProject, editors, fromSource, packageBuild, retainedFiles, sourceLimit } from '../src/authoring';

const source = JSON.stringify({ name: 'Title', asVersion: 3, scenes: [] });
const snapshot = fromSource('flash', source);
const build = { snapshot, bytes: new Uint8Array([70,87,83,10,8,0,0,0]), fileName: 'movie.swf' };
const read = (bytes: Uint8Array) => openBundleArchive(bytes).readAll();
const manifest = (entries: Map<string, Uint8Array>) =>
  JSON.parse(new TextDecoder().decode(entries.get('manifest.json')));
const text = (value: string) => new TextEncoder().encode(value);

it('distinguishes editable projects from player-only builds and unrelated source', async () => {
  const entries = read(await packageBuild(build));
  expect(editableProject(manifest(entries), path => entries.get(path))).toEqual(snapshot);
  const binary = read(await packageBuild(build, false));
  expect(editableProject(manifest(binary), path => binary.get(path))).toBeNull();
  expect(binary.get('app/movie.swf')).toEqual(build.bytes);
  expect(editableProject({applicationRuntime:{id:'zipp-android'}}, () => source)).toBeNull();
});

it('reopens existing .mqvb sources in .NET Visual Studio', () => {
  expect(editors.mqvb.label).toBe('.NET Visual Studio');
  const project = editableProject({ applicationRuntime: { id: 'zipp-dotnet' } }, path =>
    path === 'app/source/project.mqvb' ? text('{"name":"App","language":"vb","forms":[]}') : undefined);
  expect(project).toMatchObject({ editor: 'mqvb', language: 'vb', name: 'App' });
});

it('rebuilds a reopened project, keeping additional files and settings outside the compiler', async () => {
  const entries = read(await packageBuild(build));
  const original = manifest(entries);
  original.applicationRuntime.args = ['one'];
  original.version = '2.1.0';
  entries.set('manifest.json', text(JSON.stringify(original)));
  entries.set('assets/art.txt', text('original artwork'));
  const retained = retainedFiles(snapshot, entries);
  expect(retained.has('app/movie.swf')).toBe(false);
  expect(retained.has('app/source/movie.zfla')).toBe(false);
  const changed = { ...build, fileName: 'next.swf' };
  const result = read(await packageBuild(changed, true, retained));
  expect(manifest(result)).toMatchObject({ version:'2.1.0', main:'app/next.swf',
    applicationRuntime:{ entry:'app/next.swf', args:['one'] } });
  expect(result.get('assets/art.txt')).toEqual(text('original artwork'));
  expect(result.get('app/source/movie.zfla')).toEqual(text(source));
  expect(result.has('app/movie.swf')).toBe(false);
  expect(entries.has('app/movie.swf')).toBe(true);
  const published = read(await packageBuild(changed, false, retained));
  expect(published.has('app/source/movie.zfla')).toBe(false);
  retained.set('app/next.swf', text('another file'));
  await expect(packageBuild(changed, true, retained)).rejects.toThrow(/overwrite/);
});

it('rejects invalid sources, mismatched executable formats and unrelated entry paths', async () => {
  expect(() => fromSource('flash', '{"name":"Title","forms":[]}')).toThrow(/missing/);
  expect(() => fromSource('flash', ' '.repeat(sourceLimit + 1))).toThrow(/8 MB/);
  const entries = read(await packageBuild(build));
  const original = manifest(entries);
  original.applicationRuntime.entry = 'permission.json';
  entries.set('manifest.json', text(JSON.stringify(original)));
  expect(() => retainedFiles(snapshot, entries)).toThrow(/executable/);
  await expect(packageBuild({ ...build, bytes: text('not a movie') })).rejects.toThrow();
});
