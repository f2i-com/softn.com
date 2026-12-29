import { connection } from './connect.js';
import { $, api, choices, list, on } from './page.js';

const modules = { customers: connection('customers'), stock: connection('stock') };
const rows = { customers: [], stock: [] };

async function read(module) {
  try {
    const { state, app, why, waiting, refused } = await modules[module].status();
    rows[module] = state === 'allowed' ? await modules[module].rows() : [];
    const more = `${waiting ? `, ${waiting} to be sent` : ''}${refused.length ? `, ${refused.length} refused` : ''}`;
    $(`${module}-state`).textContent = `${module === 'stock' ? 'Stock' : 'Customers'}: ${state === 'allowed' ? `from ${app}` : why}${more}`;
    $(`connect-${module}`).hidden = state === 'allowed';
  } catch (error) {
    rows[module] = [];
    $(`${module}-state`).textContent = error.message;
  }
  if (module === 'customers') choices('customer', rows.customers, (c) => `${c.name} (${c.email})`);
  else choices('item', rows.stock, (i) => `${i.name}, ${i.price.toFixed(2)}, ${i.in_stock} in stock`);
  $('create').disabled = !rows.customers.length || !rows.stock.length;
}

/** Tells the other two apps of an invoice. Its own key is the id, so telling them twice is telling them once. */
async function tell(invoice) {
  await modules.customers.send(invoice.key, { customer_id: invoice.customer_id, what: `Invoice ${invoice.id} over ${invoice.total.toFixed(2)}` });
  await modules.stock.send(invoice.key, { item_id: invoice.item_id, quantity: invoice.quantity });
  // SoftN has them now and sends them until they arrive.
  await api(`told/${invoice.id}`, {});
}

async function show() {
  const { invoices } = await api('invoices');
  list('invoices', invoices, (i) => `${i.id}: ${i.customer}, ${i.quantity} × ${i.item}, ${i.total.toFixed(2)}`, 'None yet.');
  return invoices;
}

for (const module of ['customers', 'stock']) {
  on(`connect-${module}`, 'click', async () => {
    await modules[module].ask();
    await read(module);
  });
}
on('add', 'submit', async () => {
  const customer = rows.customers.find((c) => String(c.id) === $('customer').value);
  const item = rows.stock.find((i) => String(i.id) === $('item').value);
  const quantity = Number($('quantity').value);
  // Their names and the price are the invoice's own from now on, as they were on that day.
  const invoice = await api('invoices', { key: crypto.randomUUID(), customer_id: customer.id, customer: customer.name, item_id: item.id, item: item.name, quantity, total: item.price * quantity });
  await show();
  await tell(invoice);
  await Promise.all([read('customers'), read('stock')]);
});

const invoices = await show();
await Promise.all([read('customers'), read('stock')]);
// It was closed after an invoice was saved and before the others were told of it.
for (const invoice of invoices) if (!invoice.told) await tell(invoice).catch((error) => { $('said').textContent = error.message; });
