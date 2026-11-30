import { renderFailure } from '@softn/single-shell/mount';
import '@softn/single-shell/style.css';
import { readBoot } from './boot';
import { mountServedApp } from './ServedApp';

let boot: ReturnType<typeof readBoot> | null = null;
try {
  boot = readBoot(document);
} catch {
  boot = null;
}

const root = document.getElementById('root')!;
if (boot) {
  mountServedApp(root, boot);
} else {
  const mainEl = document.createElement('main');
  mainEl.className = 'single-app';
  root.replaceChildren(mainEl);
  renderFailure(mainEl);
}
