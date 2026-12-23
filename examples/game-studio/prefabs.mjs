// Run after exporting Mirror Lake, Puppet Lab and Rally Chassis. The same SDK helpers work
// in a browser tool with an uploaded .game.json in place of readFileSync.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createParticles, createPrefab, createProject, createRagdoll, instantiatePrefab,
  makeNode, validatePrefab, validateProject } from '@softn/game';

const root = new URL('./', import.meta.url);
const source = existsSync(new URL('Mirror-Lake.game.json', root)) ? root : new URL('dist/', root);
const destination = new URL('Prefabs/', source);
const load = name => validateProject(JSON.parse(readFileSync(new URL(name + '.game.json', source), 'utf8')));
const lake = load('Mirror-Lake');
const rally = load('Rally-Chassis');
const lab = load('Puppet-Lab');
const pip = lab.nodes.find(n => n.ragdoll);
const links = pip.ragdoll.links.map(link => lab.nodes.find(n => n.id === link.body));
const chassis = rally.nodes.find(n => n.body?.vehicle);
const tires = chassis.body.vehicle.wheels.map(w => rally.nodes.find(n => n.id === w.visual));
const templates = [
  ...lake.prefabs,
  createPrefab('Star pickup', [lake.nodes.find(n => n.id === 'Star-0')], 'star'),
  createPrefab('Rally chassis', [chassis, ...tires], 'rally'),
  createPrefab('Stunt double', createRagdoll(), 'dummy'),
  createPrefab('Pip', [{...pip, ragdoll:{...pip.ragdoll,weight:1}}, ...links], 'pip'),
  createPrefab('Fountain', [
    makeNode('cylinder', 'basin', {name:'Stone basin', color:'#455372', scale:[3,.36,3]}),
    makeNode('cylinder', 'water', {name:'Water', color:'#20aabb', position:[0,.18,0], scale:[2.8,.05,2.8]}),
    makeNode('sphere', 'jet', {name:'Jet', color:'#dfc29f', position:[0,.24,0], scale:[.27,.27,.27],
      particles:{...createParticles('Spray'), spread:.73}}),
  ], 'fountain'),
];

mkdirSync(destination, {recursive:true});
for (const prefab of templates) {
  const text = JSON.stringify(prefab);
  const copy = validatePrefab(JSON.parse(text));
  const scene = {...createProject(), prefabs:[copy]};
  for (const x of [-3,3]) scene.nodes.push(...instantiatePrefab(scene,copy,[x,2,0]));
  validateProject(scene);
  writeFileSync(new URL(copy.name.replaceAll(' ','-')+'.prefab.json', destination), text);
  console.log(copy.name, copy.nodes.length, 'objects');
}
