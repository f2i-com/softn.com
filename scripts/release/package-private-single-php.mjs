// release/softn-app-private-with-backend-linux-x64-vVERSION.zip: the PHP-served
// single-app runtime (apps/softn-single-private) together with the optional
// PHP/WASM backend. Three folders: webroot/ (index.php, api.php, the
// runtime's assets), private/ (the archive, its configuration and shell
// template) and backend/ (softn-runner with --runner-dir, bundled Linux x64
// Node, SQLite and ZIPP WASM). The
// application is served privately with or without the backend; the backend
// is enabled by the operator, as in the static variant.
import fs from 'node:fs';
import os from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {packagePhp} from '../../apps/softn-host-php/package.mjs';
import {prepareBackendInputs,explainerFile,runnerDirOption,root} from './single-backend-inputs.mjs';
import {releasePrivateFiles} from '../../apps/softn-single-private/scripts/shell.mjs';
const app=join(root,'apps/softn-single-private');
const dist=join(app,'dist');
for(const name of ['webroot/index.php','webroot/softn-serve.php','private/shell.html','private/serve.config.php','private/app.softn','private/.htaccess'])
  if(!fs.existsSync(join(dist,name)))throw Error('Build the PHP-served runtime first: missing '+name);
// packagePhp reads the runtime's notices from the webroot it copies; the
// served runtime keeps them a level up, so an isolated temporary staging copy carries them in.
const stageRoot=fs.mkdtempSync(join(os.tmpdir(),'softn-private-single-php-'));
try {
  const staging=join(stageRoot,'webroot');
  fs.cpSync(join(dist,'webroot'),staging,{recursive:true});
  execFileSync(process.execPath,[join(root,'scripts/licenses/generate-third-party-notices.mjs'),'--out-dir',staging],{cwd:root,stdio:'inherit'});
  for(const name of ['LICENSE','NOTICE'])fs.copyFileSync(join(root,name),join(staging,name));
  // private/ is staged from the samples, never dist/private itself, which keeps
  // an operator's own bundle and configuration for previews: see releasePrivateFiles.
  const privateStaging=join(stageRoot,'private');
  fs.mkdirSync(privateStaging,{recursive:true});
  for(const [name,bytes] of Object.entries(releasePrivateFiles(fs.readFileSync(join(dist,'private/shell.html')))))fs.writeFileSync(join(privateStaging,name),bytes);
  const {nodeDir,wasmDir,containerEnginesDir,notices,websocketDir,version}=await prepareBackendInputs();
  packagePhp({runtime:staging,runnerDir:runnerDirOption(),nodeDir,wasmDir,containerEnginesDir,notices,template:true,templateClient:true,websocketDir,explainer:explainerFile('private-backend',version),
    htaccess:join(app,'htaccess-backend'),privateDir:privateStaging,startHere:join(app,'PRIVATE_DEPLOYMENT.md'),serveGuide:join(root,'docs/engineering/SINGLE_APP_PRIVATE.md'),
    out:join(root,'release','softn-app-private-with-backend-linux-x64-v'+version+'.zip')});
} finally {
  fs.rmSync(stageRoot,{recursive:true,force:true});
}
