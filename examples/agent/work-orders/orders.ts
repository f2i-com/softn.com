type Order = {id:number; title:string; done:number};
type Fields = {id?:number; title?:string};
const orderAgent = (globalThis as {softn?: {agent?: import('@softn/container/agent').GuestAgent}}).softn?.agent;
const byId = (id: string) => document.getElementById(id)!;
const title = byId('title') as HTMLInputElement;
const save = byId('save') as HTMLButtonElement;
const cancel = byId('cancel');
const list = byId('orders');
let orders: Order[] = [];
let editing: number | undefined;
let busy = false;

function edit(order?: Order) {
  editing = order?.id;
  title.value = order?.title ?? '';
  byId('label').textContent = order ? 'Edit work order #' + editing : 'New work order';
  save.textContent = order ? 'Save' : 'Add order';
  cancel.hidden = !order;
  if (order) title.focus();
}

function action(label: string, run: () => void) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.onclick = run;
  return button;
}

function snapshot() {
  return {orders, open:orders.filter(item => !item.done).length, total:orders.length};
}

function render() {
  const {open, total} = snapshot();
  byId('summary').textContent = open + ' open  ·  ' + (total - open) + ' completed';
  list.textContent = '';
  for (const item of orders) {
    const row = document.createElement('li');
    const text = document.createElement('span');
    text.textContent = item.title;
    if (item.done) text.className = 'done';
    const remove = action('Remove', () => apply('remove', {id:item.id}));
    remove.className = 'remove';
    row.appendChild(text);
    row.appendChild(action(item.done ? 'Reopen' : 'Complete', () => apply('toggle', {id:item.id})));
    row.appendChild(action('Edit', () => edit(item)));
    row.appendChild(remove);
    list.appendChild(row);
  }
}

// Buttons and agent commands await the same reply before exposing a new snapshot.
async function update(command?: string, fields: Fields = {}) {
  if (busy) throw Error('Another order is saving.');
  busy = true;
  save.disabled = true;
  byId('status').textContent = '';
  try {
    const response = await fetch('/api/orders', command ? {
      method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({command, ...fields}),
    } : {method:'GET'});
    if (!response.ok) throw Error('Could not save.');
    const data: {orders: Order[]} = await response.json();
    if (!Array.isArray(data.orders) || data.orders.length > 80) throw Error('Invalid order book.');
    orders = data.orders.map(({id,title,done}) => {
      if (!Number.isSafeInteger(id) || id < 1 || typeof title !== 'string' || [...title].length > 80 || (done !== 0 && done !== 1))
        throw Error('Invalid order.');
      return {id,title,done};
    });
    if (command === 'add' || command === 'rename' || fields.id === editing) edit();
    render();
  } finally {
    busy = false;
    save.disabled = false;
  }
  orderAgent?.publish();
}

function report() {
  byId('status').textContent = orders.length === 80 ? 'Remove an order before adding another.' : 'Could not update the order book. Try again.';
}
function apply(command: string, fields: Fields) {
  void update(command, fields).catch(report);
}
function submit() {
  if (title.value.trim()) apply(editing ? 'rename' : 'add', {id:editing, title:title.value.trim()});
  else byId('status').textContent = 'Enter a work order title.';
}
save.onclick = submit;
cancel.onclick = () => edit();
title.onkeydown = event => { if (event.key === 'Enter') submit(); };

function operation(label: string, command: string, needsId: boolean, needsTitle: boolean) {
  const properties: import('@softn/bundle-format/agent').AgentSchema['properties'] = {};
  if (needsId) properties.id = {type:'integer', minimum:1};
  if (needsTitle) properties.title = {type:'string', minLength:1, maxLength:80};
  return {
    label,
    inputSchema:{type:'object' as const, properties, required:Object.keys(properties), additionalProperties:false as const},
    enabled: () => needsId ? orders.length > 0 : orders.length < 80,
    canRun: (args: Fields) => !busy && (!needsId || orders.some(item => item.id === args.id)) &&
      (!needsTitle || !!args.title?.trim()),
    run: (args: Fields) => update(command, args),
  };
}

async function start() {
  await update();
  orderAgent?.register({
    observe:snapshot,
    actions:{
      'orders.add':operation('Add a work order', 'add', false, true),
      'orders.rename':operation('Edit the title', 'rename', true, true),
      'orders.toggle':operation('Complete or reopen a work order', 'toggle', true, false),
      'orders.remove':operation('Remove a work order', 'remove', true, false),
    },
  });
}
void start().catch(() => { report(); orderAgent?.fail('NOT_READY'); });
