import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { PassThrough } from 'node:stream';
import { eachLine } from './helpers/harness.mjs';

test('a line of a server\'s log that arrives in two pieces is one line', async () => {
  const stream = new PassThrough();
  const lines = [];
  eachLine(stream, (line) => lines.push(line));
  for (const piece of ['softn-api: these files stay on', ' the server: db.js\nPHP Warning: é', 'é\r\n', 'last']) {
    stream.write(piece);
    await new Promise((resolve) => setImmediate(resolve));
  }
  stream.end();
  await once(stream, 'close');
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(lines, ['softn-api: these files stay on the server: db.js', 'PHP Warning: éé', 'last']);
});
