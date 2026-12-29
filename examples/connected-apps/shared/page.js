/** What the pages of these four apps have in common. */
export const $ = (id) => document.getElementById(id);

export async function api(path, body) {
  const answer = await fetch(`/api/${path}`, body === undefined ? undefined : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const said = await answer.json();
  if (!answer.ok) throw new Error(said.error);
  return said;
}

export function list(id, rows, text, empty) {
  $(id).replaceChildren(...(rows.length ? rows.map(text) : [empty]).map((line) => Object.assign(document.createElement('li'), { textContent: line })));
}

export function choices(id, rows, text) {
  const was = $(id).value;
  $(id).replaceChildren(...rows.map((row) => Object.assign(document.createElement('option'), { value: String(row.id), textContent: text(row) })));
  if (rows.some((row) => String(row.id) === was)) $(id).value = was;
  $(id).disabled = rows.length === 0;
}

/** Runs what a button or a form does, and says so when it goes wrong. */
export function on(id, event, what) {
  $(id).addEventListener(event, async (e) => {
    e.preventDefault();
    $('said').textContent = '';
    try { await what(); } catch (error) { $('said').textContent = error.message; }
  });
}
