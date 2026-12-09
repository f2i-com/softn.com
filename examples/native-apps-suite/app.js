const APPS = {
  'dotnet-studio': {
    id: 'dotnet-studio',
    runtime: 'zipp-dotnet · pe-managed',
    file: 'files/SoftNBudgetStudio.exe',
    desc: 'C# WinForms Expense Ledger, GDI+ Vector Sketch Pad & Loan/GST Calc.',
    experimental: false,
  },
  'android-pulse': {
    id: 'android-pulse',
    runtime: 'zipp-android · apk',
    file: 'files/pocket-pulse.apk',
    desc: 'Pocket Pulse Android APK with habits, daily spend & live SQLite storage.',
    experimental: false,
  },
  'ios-focus': {
    id: 'ios-focus',
    runtime: 'zipp-ios · experimental',
    file: 'files/FocusPulse.ipa',
    desc: 'Focus Pulse ARM64 UIKit timer & session tracker (experimental subset).',
    experimental: true,
  },
};

let activeId = 'dotnet-studio';
const tabButtons = Array.from(document.querySelectorAll('#app-tabs [data-app]'));
const metaRuntime = document.getElementById('meta-runtime');
const metaFile = document.getElementById('meta-file');
const metaDesc = document.getElementById('meta-desc');
const stageSlot = document.getElementById('stage-slot');
const reloadBtn = document.getElementById('btn-reload');

function mountApp(id) {
  const item = APPS[id] || APPS['dotnet-studio'];
  activeId = item.id;

  for (const btn of tabButtons) {
    const on = btn.getAttribute('data-app') === item.id;
    btn.classList.toggle('is-active', on);
    btn.setAttribute('aria-selected', on ? 'true' : 'false');
  }

  if (metaRuntime) {
    metaRuntime.textContent = item.runtime;
    metaRuntime.classList.toggle('is-exp', item.experimental);
  }
  if (metaFile) metaFile.textContent = item.file;
  if (metaDesc) metaDesc.textContent = item.desc;

  if (stageSlot) {
    stageSlot.textContent = '';
    const app = document.createElement('softn-app');
    app.setAttribute('src', item.file);
    app.style.cssText = 'width:100%;height:100%;display:block;';
    stageSlot.appendChild(app);
  }
}

for (const btn of tabButtons) {
  btn.addEventListener('click', () => {
    const next = btn.getAttribute('data-app');
    if (next && next !== activeId) {
      mountApp(next);
    }
  });
}

if (reloadBtn) {
  reloadBtn.addEventListener('click', () => mountApp(activeId));
}
