// Instrument a local copy of the pinned release. Keep every page, handler, asset
// and the original archive intact. Stop on upstream changes to these bindings.
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { unzipSync, zipSync, strFromU8, strToU8 } from 'fflate';
import { fileURLToPath } from 'node:url';

const demos = new URL('../../apps/softn-web/public/demos/', import.meta.url);
const output = new URL('../agent-examples/', demos);
mkdirSync(output,{recursive:true});
const files = unzipSync(readFileSync(new URL('Showcase.softn', demos)));
function annotate(file, control, id) {
  const source = strFromU8(files[file]);
  if (source.split(control).length !== 2) throw Error('Check binding ' + id);
  files[file] = strToU8(source.replace(control, control + ' agentAction="' + id + '"'));
}
annotate('ui/components/Nav.ui', '<NavItem icon=list label="UI Controls"', 'ui.openControls');
annotate('ui/pages/ControlsPage.ui', '<Button variant="primary" size="sm" @click={recordButtonDemo("primary")}', 'ui.primary');
annotate('ui/pages/ControlsPage.ui', '<Slider', 'ui.setProgress');
const manifest = JSON.parse(strFromU8(files['manifest.json']));
manifest.agent = {
  version:1, scopes:['observe','act'], fields:['page','clicks','variant','progress'],
  actions:['ui.openControls','ui.primary','ui.setProgress'],
};
files['manifest.json'] = strToU8(JSON.stringify(manifest));
files['logic/main.logic'] = strToU8(strFromU8(files['logic/main.logic']) + `
  if (typeof globalThis !== "undefined" && globalThis.softn && globalThis.softn.agent) {
    globalThis.softn.agent.bind({
      observe: function() {
        return {page:currentPage,clicks:demoButtonClicks,variant:demoLastVariant,progress:demoProgress}
      },
      actions:{
        "ui.openControls":{label:"Open UI Controls"},
        "ui.primary":{label:"Primary"},
        "ui.setProgress":{label:"Set progress",inputSchema:{
          type:"object",properties:{value:{type:"integer",minimum:0,maximum:100}},
          required:["value"],additionalProperties:false
        }}
      }
    })
  }
`);
function save(name, bytes) {
  const url = new URL(name + '.softn', output);
  writeFileSync(url, bytes);
  console.log(fileURLToPath(url));
}
save('AgentShowcase', zipSync(files, {level:6, mtime:new Date(2025,0,1)}));
const counter = {
  engine:2, name:'Local counter', version:'1.0.0', main:'index.html',
  agent:{version:1, scopes:['observe','act'], fields:['count'], actions:['counter.add']},
};
save('AgentCounter',zipSync({
  'manifest.json':strToU8(JSON.stringify(counter)),
  'index.html':strToU8('<button id="counter">Count 0</button><script type="module" src="./counter.ts"></script>'),
  'counter.ts':readFileSync(new URL('./counter.ts', import.meta.url)),
}, {mtime:new Date(2025,0,1)}));
// Skybound uses the full campaign through both links. No modified agent edition.
for (const name of ['Sinder','Skybound','DeepShift']) {
  const file = new URL('../../.cache/agent-check/' + name + '.softn', import.meta.url);
  if (existsSync(file)) save(name === 'Sinder' ? 'AgentSinder' : name, readFileSync(file));
}
