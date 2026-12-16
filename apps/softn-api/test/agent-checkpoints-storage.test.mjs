import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeRoot, runPhp, skip } from './helpers/harness.mjs';

// A disposable directory and one PHP process per operation. The HTTP suite
// covers the grant lock and the session boundary independently.
function store(t) {
  const {root} = makeRoot();
  t.after(() => fs.rmSync(root, {recursive: true, force: true, maxRetries: 10}));
  const dataDir = path.join(root, 'data');
  function php(script) {
    const {status, stdout, stderr} = runPhp({dataDir, script: `
      require dirname($argv[1]) . '/api/lib/agent_apps.php';
      require dirname($argv[1]) . '/api/lib/agent_checkpoints.php';
      try {
        ${script}
      } catch (ApiError $error) { echo json_encode(['status' => $error->status]); }
    `});
    assert.equal(status, 0, stderr);
    assert.equal(stderr, '');
    return JSON.parse(stdout);
  }
  return {dir: path.join(dataDir, 'studio-projects'), php};
}

test('private projects are stable across requests, owner-selected by id, and capped independently of sessions', skip, t => {
  const {php} = store(t);
  const projects = php(`
    for ($i=0; $i<32; $i++) AgentCheckpoints::grant(['projectName' => 'Game ' . $i], 'studio-game');
    echo json_encode(AgentCheckpoints::projects());
  `);
  assert.equal(projects.length, 32);
  assert.equal(new Set(projects.map(p => p.id)).size, 32);
  assert.deepEqual(php(`echo json_encode(AgentCheckpoints::grant(['projectId' => '${projects[0].id}'], 'studio-game'));`), projects[0]);
  assert.equal(php("AgentCheckpoints::grant(['projectName' => 'GAME 0'], 'studio-game');").status, 409);
  assert.equal(php("AgentCheckpoints::grant(['projectName' => 'New'], 'studio-app');").status, 409);
  assert.equal(php("AgentCheckpoints::grant(['projectName' => '  '], 'studio-app');").status, 400);
  assert.equal(php("AgentCheckpoints::grant(['projectName' => str_repeat('A',65)], 'studio');").status, 400);
  assert.deepEqual(php('echo json_encode(AgentCheckpoints::projects());'), projects);
});

test('a quota failure after encoding leaves no staged private file and never changes the current revision', skip, t => {
  const {dir, php} = store(t);
  const original = php(`
    $project = AgentCheckpoints::grant(['projectName' => 'Run'], 'studio');
    $save = AgentCheckpoints::run($project, ['op'=>'save','label'=>'Draft','base'=>'','files'=>['design.json'=>'{}']], 'session');
    echo json_encode($save);
  `);
  const file = path.join(dir, 'index.json');
  const index = JSON.parse(fs.readFileSync(file, 'utf8'));
  const [projectId] = Object.keys(index);
  // Give the account two bytes of remaining storage without writing 256 MiB.
  // The new text fits in two bytes, but its JSON snapshot requires more.
  index[projectId].history[0].bytes = 256 * 1024 * 1024 - 2;
  fs.writeFileSync(file, JSON.stringify(index));
  assert.equal(php(`
    $project = AgentCheckpoints::projects()[0];
    AgentCheckpoints::run($project, ['op'=>'save','label'=>'New','base'=>$project['latest'],'files'=>['design.json'=>'{}']], 'session');
  `).status, 413);
  assert.deepEqual(fs.readdirSync(dir).sort(), [original.saved + '.json', 'index.json']);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), index);
  const restore = php(`
    $project = AgentCheckpoints::projects()[0];
    echo json_encode(AgentCheckpoints::run($project, ['op'=>'restore','id'=>$project['latest']], 'session'));
  `);
  assert.equal(restore.restored, original.saved);
  assert.deepEqual(restore.files, {'design.json': '{}'});
});
