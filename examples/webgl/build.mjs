import { readFileSync, writeFileSync } from 'node:fs';
import { zipSync } from 'fflate';

const files = {};
for (const name of ['manifest.json', 'index.html', 'app.js']) {
  files[name] = readFileSync(new URL(name, import.meta.url));
}
const bundle = zipSync(files, { level: 9, mtime: new Date(2000, 0, 1) });
writeFileSync(new URL('Prism.softn', import.meta.url), bundle);
console.log(`Packed examples/webgl/Prism.softn (${bundle.length} bytes)`);
