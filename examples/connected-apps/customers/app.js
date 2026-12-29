import { $, api, list, on } from './page.js';

async function show() {
  const { customers } = await api('customers');
  const { activity } = await api('activity');
  list('customers', customers, (c) => [c.name, c.email, c.phone, c.note].filter(Boolean).join(', '), 'Nobody yet.');
  list('activity', activity, (a) => `${a.name ?? `Customer ${a.customer_id}`}: ${a.what} (${a.app})`, 'Nothing yet.');
}
on('add', 'submit', async () => {
  await api('customers', { name: $('name').value, email: $('email').value, phone: $('phone').value, note: $('note').value });
  $('add').reset();
  await show();
});
// Other apps tell it things while it is open as well.
document.addEventListener('visibilitychange', () => { if (!document.hidden) show(); });
await show();
