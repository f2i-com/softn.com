import { $, api, list, on } from './page.js';

async function show() {
  const { items } = await api('items');
  list('items', items, (i) => `${i.name}, ${i.price.toFixed(2)}, ${i.in_stock} in stock`, 'Nothing yet.');
}
on('add', 'submit', async () => {
  await api('items', { name: $('name').value, price: Number($('price').value), in_stock: Number($('amount').value) });
  $('add').reset();
  await show();
});
document.addEventListener('visibilitychange', () => { if (!document.hidden) show(); });
await show();
