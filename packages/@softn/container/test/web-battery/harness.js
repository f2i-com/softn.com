// The same scripts run in a plain page and in a web container, and what they say is compared:
// web-battery.test.ts against the answers Chromium gave (chromium-answers.json), and
// e2e/tests/web-battery.spec.ts against the browser it is running in.
const T = {};
const t = (name, check) => { T[name] = check; };
const enc = new TextEncoder();
const dec = new TextDecoder();
const wait = (ms) => new Promise((done) => setTimeout(done, ms));
const on = (html) => { const el = document.createElement('div'); el.innerHTML = html; document.body.append(el); return el; };
const style = (css) => { const el = document.createElement('style'); el.textContent = css; document.head.append(el); return el; };
const tried = (fn) => { try { return fn(); } catch (error) { return error.name; } };
async function runBattery() {
  const out = {};
  for (const [name, check] of Object.entries(T)) {
    try {
      out[name] = String(await Promise.race([Promise.resolve().then(check), wait(4000).then(() => 'HUNG')]));
    } catch (error) {
      out[name] = 'THROW ' + (error && error.name) + ': ' + (error && error.message);
    }
  }
  const said = document.createElement('pre');
  said.id = 'result';
  said.textContent = JSON.stringify(out);
  document.body.append(said);
}
