// The reviewer's verdict (src/team.js verdict): READY only with an empty "Must fix".
const test = require('node:test');
const assert = require('node:assert');
const { verdict, doneState } = require('../src/team.js');
const fs = require('fs'), os = require('os'), path = require('path');

const REAL_REVIEW = `**1. What was built**

- \`math.js\` has a \`twice(n)\` function that returns \`2 * n\`.

**2. Must fix**

None.

**3. Small notes**

- \`test.js\` has no newline at the end of the file.

VERDICT: READY`;

const CASES = [
  ['a real review with Must fix: none', REAL_REVIEW, 'ready'],
  ['Must fix lists a bug but ends READY', '1. Built x\n2. Must fix: returns 1 for twice(2)\n3. Small notes\n- style\nVERDICT: READY', 'needs'],
  ['Must fix as a list, then READY', '**2. Must fix**\n\n- crashes on empty input\n\n**3. Small notes**\n\nnone\n\nVERDICT: READY', 'needs'],
  ['bold None and bold verdict', '**2. Must fix**\n\nNone.\n\n**3. Small notes**\n- naming\n\n**VERDICT: READY**', 'ready'],
  ['Must fix: none on one line', '2. Must fix: none\n3. Small notes: rename\nVERDICT: READY', 'ready'],
  ['None with an explanation', '2. Must fix\nNone. Everything the task asked for works.\nVERDICT: READY', 'ready'],
  ['NEEDS WORK', '2. Must fix: x\nVERDICT: NEEDS WORK', 'needs'],
  ['REA_DY is not READY', 'Must fix: none\nVERDICT: REA_DY', null],
  ['READYISH is not READY', 'VERDICT: READYISH', null],
  ['no verdict line', 'Looks fine to me.', null],
  ['no Must fix section: verdict decides', 'Looks good.\nVERDICT: READY', 'ready'],
];
for (const [name, text, want] of CASES) {
  test(`verdict: ${name}`, () => assert.strictEqual(verdict(text), want));
}

test('done.md: DONE, FAILED, empty and missing', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'council-done-'));
  const f = path.join(d, 'done.md');
  assert.strictEqual(doneState(f).state, null);
  fs.writeFileSync(f, ''); assert.strictEqual(doneState(f).state, 'unfinished');
  fs.writeFileSync(f, '# DONE\nmade it'); assert.strictEqual(doneState(f).state, 'done');
  fs.writeFileSync(f, 'FAILED: no node'); assert.strictEqual(doneState(f).state, 'failed');
  fs.rmSync(d, { recursive: true, force: true });
});
