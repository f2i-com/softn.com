import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import * as sdk from '@softn/editor-shared/authoring';
import { resetAgent, nodeEnvironment } from './helpers/agentHarness';
import { executeTool, type ToolContext } from '../src/lib/agent/executeTool';
import { applyDesignerEdits } from '../src/lib/agent/designerTools';
import { browserEnvironment } from '../src/lib/agent/appCheck';
import { generateBlueprintFromBrief, scaffoldProjectFiles } from '../src/lib/studioProject';
import { useVFSStore } from '../src/stores/vfsStore';
import { useWorkspaceStore } from '../src/stores/workspaceStore';
import { designerProject } from '../src/lib/designerProject';
import { buildBundle } from '../src/lib/exportBundle';
import { readProjectArchive } from '../src/lib/projectImport';
import { openImportedInStores } from '../src/lib/importedProject';
import { agentToolsForMode } from '../src/lib/agent/tools';
import type { ProjectBrief } from '../src/types/studio';

const vfs = useVFSStore.getState;
let ctx: ToolContext;
let count = 0;
const call = (name:string, input:Record<string,unknown> = {}) => executeTool({ id: String(++count), name, input },ctx);
const flash = {editor:'flash', language:'as3',name:'Test movie'};
const edits = {changes:[{path:'/bgColor',valueJson:'"#339988"'}]};
const original = JSON.stringify({name:flash.name, asVersion:3, bgColor:'#000000',scenes:[]});

beforeEach(() => {
  resetAgent();
  const brief: ProjectBrief = {appName:'Test movie',description:'Animated title',target:'web',style:'dark',
    pages:[],collections:[],authNeeded:false,referenceImages:[],appFormat:'container',logicLanguage:'javascript'};
  const blueprint = generateBlueprintFromBrief(brief);
  useWorkspaceStore.getState().setBrief(brief);
  useWorkspaceStore.getState().setBlueprint(blueprint);
  ctx = { seen:new Map(),env:nodeEnvironment,blueprint,newTransactionId:() => 'designer-' + count };
  vi.spyOn(sdk,'compileProject').mockImplementation(async project => ({
    snapshot:sdk.fromSource('flash',project.source || original),
    bytes:new Uint8Array([70,87,83,10,8,0,0,0]),fileName:'movie.swf',
  }));
});
afterEach(() => { vi.restoreAllMocks(); resetAgent(); });

it('scopes all designer operations to web projects and only replaces a read, pristine starter', async () => {
  expect(agentToolsForMode('web').filter(t => t.name.endsWith('_designer_project'))).toHaveLength(4);
  expect(agentToolsForMode('legacy-ui').some(t => t.name.endsWith('_designer_project'))).toBe(false);
  const files = scaffoldProjectFiles(useWorkspaceStore.getState().brief!,ctx.blueprint!);
  vfs().openFiles(files);
  expect((await call('create_designer_project',flash)).content).toContain('read_file');
  for (const {path} of files) await call('read_file',{path});
  const created = await call('create_designer_project',flash);
  expect(created.isError, created.content).toBe(false);
  expect(vfs().files.has('index.html')).toBe(false);
  expect((await call('create_designer_project',flash)).isError).toBe(true);
  expect(vfs().revertTransaction(created.transactionId!).ok).toBe(true);
  expect(vfs().files.has('index.html')).toBe(true);
});

it('keeps designer source and compiled app together through a run, import and undo', async () => {
  const created = await call('create_designer_project',flash);
  expect(created.isError, created.content).toBe(false);
  expect((await call('edit_designer_project',edits)).isError).toBe(true);
  expect((await call('inspect_designer_project')).content).toContain('#000000');
  const result = await call('edit_designer_project',edits);
  expect(result.isError,result.content).toBe(false);
  expect(designerProject(vfs().files)?.source).toContain('#339988');
  const report = await browserEnvironment.checkApp(vfs().files,{blueprint:ctx.blueprint});
  expect(report.errors).toEqual([]);
  expect((await call('finish',{summary:'Done',preparePlayer:true})).control).toMatchObject({preparePlayer:true});
  const bytes = buildBundle(vfs().files);
  expect(vfs().revertTransaction(result.transactionId!).ok).toBe(true);
  expect(designerProject(vfs().files)?.source).toContain('#000000');
  openImportedInStores('Edited.softn',readProjectArchive(bytes));
  expect(designerProject(vfs().files)?.source).toContain('#339988');
  expect(vfs().files.get('app/movie.swf')?.content).toBeInstanceOf(Uint8Array);
});

it('preserves the last working build on compiler errors, cancellation and stale edits', async () => {
  await call('create_designer_project',flash);
  await call('inspect_designer_project');
  const before = vfs().files;
  vi.mocked(sdk.compileProject).mockRejectedValueOnce(new Error('ActionScript line 7'));
  expect((await call('edit_designer_project',edits)).content).toContain('ActionScript line 7');
  expect(vfs().files).toBe(before);
  vfs().applyTransaction([{op:'create',path:'notes.txt',content:'someone edited the workspace'}]);
  expect((await call('build_designer_project')).isError).toBe(true);
  await call('inspect_designer_project');
  ctx.isCurrent = () => false;
  expect((await call('edit_designer_project',edits)).isError).toBe(true);
  expect(designerProject(vfs().files)?.source).toContain('#000000');
});

it('supports slash-containing .NET source paths and rejects unknown and inherited properties', () => {
  const source = JSON.stringify({userSources:{'src/Form1.cs':'before'}});
  const result = applyDesignerEdits(source,[{path:'/userSources/src~1Form1.cs',valueJson:'"after"'}]);
  expect(JSON.parse(result).userSources['src/Form1.cs']).toBe('after');
  for (const path of ['/__proto__/test','/bogus','/constructor']) {
    expect(() => applyDesignerEdits(source,[{path,valueJson:'1'}])).toThrow(/Unknown/);
  }
});
