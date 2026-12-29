import { connection } from './connect.js';
import { $, api, choices, list, on } from './page.js';

const module = connection('customers');
let customers = [];

async function read() {
  try {
    const { state, app, why } = await module.status();
    customers = state === 'allowed' ? await module.rows() : [];
    $('customers-state').textContent = `Customers: ${state === 'allowed' ? `from ${app}` : why}`;
    $('connect-customers').hidden = state === 'allowed';
  } catch (error) {
    customers = [];
    $('customers-state').textContent = error.message;
  }
  choices('customer', customers, (c) => c.name);
  $('create').disabled = customers.length === 0;
}
async function show() {
  const { appointments } = await api('appointments');
  list('appointments', appointments, (a) => `${a.at.replace('T', ' ')}: ${a.customer}`, 'None yet.');
  return appointments;
}
async function tell(one) {
  await module.send(one.key, { customer_id: one.customer_id, what: `Appointment on ${one.at.replace('T', ' at ')}` });
  await api(`told/${one.id}`, {});
}
on('connect-customers', 'click', async () => { await module.ask(); await read(); });
on('add', 'submit', async () => {
  const customer = customers.find((c) => String(c.id) === $('customer').value);
  const one = await api('appointments', { key: crypto.randomUUID(), customer_id: customer.id, customer: customer.name, at: $('at').value });
  await show();
  await tell(one);
});

const appointments = await show();
await read();
for (const one of appointments) if (!one.told) await tell(one).catch((error) => { $('said').textContent = error.message; });
