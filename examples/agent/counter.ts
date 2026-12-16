// HTML/TypeScript example running in the ordinary ZIPP guest.
let count = 0;
const button = document.getElementById('counter')!;
const agent = (globalThis as {softn?: {agent?: import('@softn/container/agent').GuestAgent}}).softn?.agent;
function add() {
  button.textContent = 'Count ' + (++count);
  agent?.publish();
}
button.addEventListener('click', add);
agent?.register({
  observe: () => ({count}),
  actions: {'counter.add': {label:'Add one', run:add}},
});
