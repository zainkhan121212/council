// Plan reading and checking (src/boss.js extractPlan, checkPlan).
const test = require('node:test');
const assert = require('node:assert');
const { extractPlan, checkPlan } = require('../src/boss.js');

const part = (id, files, extra = {}) => ({ id, title: id.toUpperCase(), agent: 'sonnet', difficulty: 'easy', goal: 'g', files, after: [], ...extra });

test('plan: a ```plan block is read', () => {
  const p = extractPlan('Here it is\n```plan\n{"summary":"s","parts":[{"id":"p1","title":"A","agent":"sonnet","difficulty":"easy","goal":"g","files":["a.js"],"after":[]}]}\n```');
  assert.ok(p && p.parts.length === 1);
});

test('plan: no plan block gives null', () => {
  assert.strictEqual(extractPlan('just chat'), null);
});

test('plan: the same file under other spellings makes the later part wait', () => {
  const plan = { parts: [part('p1', ['a.js']), part('p2', ['./a.js']), part('p3', ['src/../A.JS'])] };
  checkPlan(plan);
  assert.ok(plan.parts[1].after.includes('p1'));
  assert.ok(plan.parts[2].after.length > 0);
});

test('plan: each part\'s private .council/done.md is no reason to wait', () => {
  const plan = { parts: [part('p1', ['a.js', '.council/done.md']), part('p2', ['b.js', '.council/done.md'])] };
  checkPlan(plan);
  assert.deepStrictEqual(plan.parts[1].after, []);
});

test('plan: files outside the project are removed', () => {
  const plan = { parts: [part('p1', ['a.js', '../x.js', 'C:/Windows/x'])] };
  const notes = checkPlan(plan);
  assert.deepStrictEqual(plan.parts[0].files, ['a.js']);
  assert.ok(notes.some(n => /outside the project/.test(n)));
});
