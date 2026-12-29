import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { list, work } from './work.js';

function Ledger() {
  const [rows, setRows] = useState([]);
  const [note, setNote] = useState('');
  const [report, setReport] = useState({ step: 'opening' });
  const refresh = () => list().then(setRows);
  useEffect(() => { refresh().then(() => setReport({ step: 'ready' }), (error) => setReport({ step: 'failed', error: String(error) })); }, []);
  const run = async (step) => {
    setReport({ step: 'running' });
    try {
      const result = await work[step]();
      await refresh();
      setReport({ step, result });
    } catch (error) {
      setReport({ step: 'failed', error: String(error) });
    }
  };
  return (
    <main>
      <h1>Ledger</h1>
      <p>{Object.keys(work).map((step) => <button key={step} id={step} onClick={() => run(step)}>{step}</button>)}</p>
      <p><input id="note" value={note} onChange={(event) => setNote(event.target.value)} /> <output id="echo">{note.toUpperCase()}</output></p>
      <table><tbody>{rows.map(({ id, name, cents }) => <tr key={id}><td>{id}</td><td>{name}</td><td>{(cents / 100).toFixed(2)}</td></tr>)}</tbody></table>
      <pre id="report">{JSON.stringify(report)}</pre>
    </main>
  );
}
createRoot(document.getElementById('app')).render(<Ledger />);
