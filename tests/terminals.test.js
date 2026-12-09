// Agent terminals (src/terminals.js): numbered output, so the watchdog knows how fresh the screen is.
// A stand-in for node-pty: the real one keeps the test process open.
const test = require('node:test');
const assert = require('node:assert');
const pty = require('@lydell/node-pty');
const { Terminals } = require('../src/terminals.js');

test('terminals: output is numbered, snapshots and later output never overlap', async t0 => {
  let out, exit;
  t0.mock.method(pty, 'spawn', () => ({ onData: f => { out = f; }, onExit: f => { exit = f; }, write() {}, kill() {} }));
  const got = [];
  const t = new Terminals((ch, p) => { if (ch === 'pty:data') got.push(p); });
  assert.ok(t.create({ id: 'a', kind: 'x', cwd: process.cwd(), spec: { file: 'x', args: [] } }, {}).ok);
  const rec = t.get('a');
  out('one '); out('two ');
  const snap = t.snapshot('a'); // a tab opens while output is still waiting to be sent
  assert.deepStrictEqual(snap, { data: 'one two ', version: 2 });
  assert.ok(rec.behindSince > 0);

  t.screen('a', 2, true);
  assert.strictEqual(rec.screenVersion, 2);
  t.screen('a', 1, false); // an older report arriving late changes nothing
  t.screen('a', 9, false); // neither does one for output that does not exist
  assert.strictEqual(rec.needs, true);

  out('three ');
  await new Promise(r => setTimeout(r, 40));
  out('four');
  exit({ exitCode: 0 }); // the last bit is sent at the end, once
  await new Promise(r => setTimeout(r, 40));
  assert.strictEqual(snap.data + got.filter(c => c.version > snap.version).map(c => c.data).join(''), 'one two three four');
  assert.strictEqual(t.snapshot('a'), null);
});
