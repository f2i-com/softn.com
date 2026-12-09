const DOCS = {
  excel: {
    id: 'excel',
    runtime: 'zipp-office · excel',
    file: 'files/invoice-macros.xlsm',
    desc: 'Live formulas, formatting ribbon, sheet tabs, and SHA-256 macro gate.',
  },
  access: {
    id: 'access',
    runtime: 'zipp-office · access',
    file: 'files/customer-crm-mode-a.zip',
    desc: 'Access Mode A CRM backed by XDB SQLite: Tables, Forms, SQL Queries & Reports.',
  },
  bi: {
    id: 'bi',
    runtime: 'zipp-bi · bi-native',
    file: 'files/executive-analytics.bi.json',
    desc: 'Multi-page Executive Analytics with DAX measures, slicers & interactive SVG charts.',
  },
};

let activeId = 'excel';
const tabButtons = Array.from(document.querySelectorAll('#doc-tabs [data-doc]'));
const metaRuntime = document.getElementById('meta-runtime');
const metaFile = document.getElementById('meta-file');
const metaDesc = document.getElementById('meta-desc');
const stageSlot = document.getElementById('stage-slot');
const reloadBtn = document.getElementById('btn-reload');

function mountDoc(id) {
  const doc = DOCS[id] || DOCS.excel;
  activeId = doc.id;

  for (const btn of tabButtons) {
    const on = btn.getAttribute('data-doc') === doc.id;
    btn.classList.toggle('is-active', on);
    btn.setAttribute('aria-selected', on ? 'true' : 'false');
  }

  if (metaRuntime) metaRuntime.textContent = doc.runtime;
  if (metaFile) metaFile.textContent = doc.file;
  if (metaDesc) metaDesc.textContent = doc.desc;

  if (stageSlot) {
    stageSlot.textContent = '';
    const app = document.createElement('softn-app');
    app.setAttribute('src', doc.file);
    app.style.cssText = 'width:100%;height:100%;display:block;';
    stageSlot.appendChild(app);
  }
}

for (const btn of tabButtons) {
  btn.addEventListener('click', () => {
    const next = btn.getAttribute('data-doc');
    if (next && next !== activeId) {
      mountDoc(next);
    }
  });
}

if (reloadBtn) {
  reloadBtn.addEventListener('click', () => mountDoc(activeId));
}
