import { describe, expect, it } from 'vitest';
import { createGameBackend, createProject, makeNode, type GameProject } from '@softn/game';
import { inspectAgent } from '@softn/bundle-format/agent';
import { gameFileChanges } from '../../shared/gameChanges';
import { agentBlocker, gameAgent, replayWarning } from '../src/agentProject';
import { bundleGame, gameFiles, playFiles } from '../src/bundle';
import { projectFromBundle, projectFromFiles } from '../src/restore';

const filesFor = (project: GameProject) =>
  new Map(Object.entries(playFiles(project)).map(([path,content])=>[path,{content}]));

describe('Game Studio simulation settings', () => {
  it('omits the manual clock and declaration by default', () => {
    const project = createProject('Home');
    const files = gameFiles(project);
    expect(JSON.parse(files['manifest.json'])).not.toHaveProperty('agent');
    expect(files['sdk.js']).not.toContain('function createGameSession(');
    expect(projectFromBundle(bundleGame(project)).agent).toBeUndefined();
  });

  it('exports the SDK and one explicit profile, then restores the editable interaction', () => {
    const project = createProject('Harbour');
    project.agent = true;
    project.nodes.push(makeNode('box','harbour', {
      role:'scenery', interaction:{ objective:'meet_guide', radius:1.5, message:'Ahoy!' },
    }));
    const files = gameFiles(project);
    expect(inspectAgent(JSON.parse(files['manifest.json']).agent)).toEqual({ agent:gameAgent });
    expect(files['sdk.js']).toContain('function createGameSession(');
    expect(files['sdk.js']).toContain('game.interact');
    expect(projectFromBundle(bundleGame(project))).toMatchObject(project);
    expect(projectFromFiles(filesFor(project))).toMatchObject(project);
  });

  it.each([undefined, { ...gameAgent, version:2 }, { ...gameAgent, scopes:['observe'] }])(
    'does not widen missing, unknown or restricted declarations during import', agent => {
      const files = filesFor({ ...createProject(), agent:true });
      const manifest = JSON.parse(String(files.get('manifest.json')!.content));
      files.set('manifest.json', {content:JSON.stringify({...manifest, agent})});
      const restored = projectFromFiles(files);
      expect(restored.agent).toBeUndefined();
      expect(JSON.parse(gameFiles(restored)['manifest.json'])).not.toHaveProperty('agent');
    },
  );

  it('disables isolated play for backend and external-level projects without removing their original capabilities', () => {
    const project = { ...createProject(), agent:true };
    const service = { ...project, backend:createGameBackend('ts') };
    expect(agentBlocker(service)).toContain('backend');
    const manifest = JSON.parse(gameFiles(service)['manifest.json']);
    expect(manifest.agent).toBeUndefined();
    expect(manifest.backend.runtime).toBe('typescript');
    const remote = { ...project, levels:[{ id:'hill', name:'Hill', url:'https://example.org/hill.softn', sha256:'0'.repeat(64) }] };
    expect(agentBlocker(remote)).toContain('network');
    const files = playFiles(remote);
    expect(JSON.parse(String(files['manifest.json']))).not.toHaveProperty('agent');
    expect(JSON.parse(String(files['permission.json'])).permissions.net.allowed_hosts).toEqual(['example.org']);
  });

  it('edits the profile, scene and SDK together in Builder or Agent without overwriting custom declarations', () => {
    const before = createProject('Dock');
    const files = filesFor(before);
    const after = { ...before, agent:true };
    const changes = gameFileChanges(files, before, after);
    expect(changes.map(c=>c.path)).toEqual(expect.arrayContaining(['scene.json','sdk.js','manifest.json']));
    for (const {path,content} of changes) files.set(path,{content:content!});
    expect(projectFromFiles(files).agent).toBe(true);
    const manifest = JSON.parse(String(files.get('manifest.json')!.content));
    const undo = gameFileChanges(files, after, before);
    expect(JSON.parse(String(undo.find(c=>c.path==='manifest.json')!.content))).not.toHaveProperty('agent');
    manifest.agent.scopes = ['observe'];
    files.set('manifest.json', {content:JSON.stringify(manifest)});
    expect(()=>gameFileChanges(files, after, before)).toThrow('custom agent declaration');
  });

  it('marks unmanaged clock sources as non-replayable', () => {
    expect(replayWarning('game.time')).toBeUndefined();
    const code = 'export function start(game) {game.speed = Math.random();}';
    expect(replayWarning(code)).toContain('Replay');
    expect(gameFiles({ ...createProject(), code, agent:true })['main.js']).toContain(', false)');
  });
});
