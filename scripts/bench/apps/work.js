// What the benchmark's two pages do, whatever draws them. Each piece answers with the times it took.
import { size } from './size.js';

const ask = async (path, body) => {
  const answer = await fetch(path, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined);
  if (!answer.ok) throw new Error(`${path} answered ${answer.status}: ${(await answer.text()).slice(0, 200)}`);
  return answer.json();
};
const each = async (count, run) => {
  const times = [];
  for (let i = 0; i < count; i++) {
    const from = performance.now();
    await run(i);
    times.push(Math.round((performance.now() - from) * 100) / 100);
  }
  return times;
};
const seed = (table, rows, at) => each(Math.ceil(rows / at), (n) => ask('/api/seed', { table, from: n * at + 1, to: Math.min(rows, (n + 1) * at) + 1, customers: size.customers }));

export const list = () => ask('/api/list').then(({ rows }) => rows);
export const work = {
  seed: async () => ({ customers: await seed('customers', size.customers, 2000), invoices: await seed('invoices', size.invoices, 2000) }),
  papers: () => seed('papers', size.papers, 20),
  summary: () => ask('/api/summary'),
  // A row that is there, and is the one that was asked for.
  calls: () => each(size.calls, async (n) => { const id = n * 37 % size.invoices + 1; if (Number((await ask('/api/invoice?id=' + id)).id) !== id) throw new Error('not the invoice asked for'); }),
  // Answered when the browser has it: the backend asks for that with X-SoftN-Flush.
  updates: () => each(size.updates, (n) => ask('/api/pay', { ids: [n + 1] })),
  batch: () => each(1, () => ask('/api/pay', { ids: Array.from({ length: size.updates }, (_, n) => n + 1) })),
};
