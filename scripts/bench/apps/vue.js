import { createApp, h, onMounted, ref } from './vue.mjs';
import { list, work } from './work.js';

createApp({
  setup() {
    const rows = ref([]);
    const note = ref('');
    const report = ref({ step: 'opening' });
    const refresh = async () => { rows.value = await list(); };
    onMounted(() => refresh().then(() => { report.value = { step: 'ready' }; }, (error) => { report.value = { step: 'failed', error: String(error) }; }));
    const run = async (step) => {
      report.value = { step: 'running' };
      try {
        const result = await work[step]();
        await refresh();
        report.value = { step, result };
      } catch (error) {
        report.value = { step: 'failed', error: String(error) };
      }
    };
    return () => h('main', [
      h('h1', 'Ledger'),
      h('p', Object.keys(work).map((step) => h('button', { key: step, id: step, onClick: () => run(step) }, step))),
      h('p', [h('input', { id: 'note', value: note.value, onInput: (event) => { note.value = event.target.value; } }), ' ', h('output', { id: 'echo' }, note.value.toUpperCase())]),
      h('table', h('tbody', rows.value.map(({ id, name, cents }) => h('tr', { key: id }, [h('td', id), h('td', name), h('td', (cents / 100).toFixed(2))])))),
      h('pre', { id: 'report' }, JSON.stringify(report.value)),
    ]);
  },
}).mount('#app');
