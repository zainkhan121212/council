// The reviewer's verdict (src/team.js verdict): READY only when the review clearly agrees with itself.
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
  // 0.6.11: unclear or self-contradicting reviews never count as ready
  ['text after READY', '2. Must fix: none\nVERDICT: READY\nCorrection: this crashes.', null],
  ['Must fix as a numbered list', '2. Must fix\n1. It crashes on start\n2. Login is missing\n3. Small notes\nnone\nVERDICT: READY', 'needs'],
  ['None, but it crashes', '2. Must fix\nNone. But it crashes on start.\n3. Small notes\nVERDICT: READY', 'needs'],
  ['None. It crashes', '2. Must fix\nNone. Everything works. It crashes on exit.\nVERDICT: READY', 'needs'],
  ['Everything works except', '2. Must fix\nNone. Everything works except login.\nVERDICT: READY', 'needs'],
  ['no Must fix section', 'Looks good.\nVERDICT: READY', 'needs'],
  ['empty Must fix section', '2. Must fix\n3. Small notes: x\nVERDICT: READY', 'needs'],
  ['two Must fix sections', 'Must fix: none\nMust fix: crash\nVERDICT: READY', 'needs'],
  ['an earlier READY, then NEEDS WORK', 'Must fix: none\nVERDICT: READY\nVERDICT: NEEDS WORK', 'needs'],
  // ...and good reviews in their usual wordings still count
  ['## headings', '## 2. Must fix\nNone\n\n---\n\n## 3. Small notes\nx\nVERDICT: READY', 'ready'],
  ['"- none" bullet', '2. Must fix:\n- none\n3. Small notes: x\nVERDICT: READY', 'ready'],
  ['italic _None_', '2. Must fix: _None_\n3. Small notes: x\nVERDICT: READY', 'ready'],
  ['None found.', '2. Must fix: None found.\n3. Small notes: x\nVERDICT: READY', 'ready'],
  ['None. Everything works.', '2. Must fix: None. Everything works.\n3. Small notes: x\nVERDICT: READY', 'ready'],
  ['bold READY only', '2. Must fix: none\n3. Small notes: x\nVERDICT: **READY**', 'ready'],
  ['Windows line ends and blank lines at the end', '2. Must fix: none\r\nVERDICT: READY\r\n\r\n', 'ready'],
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
