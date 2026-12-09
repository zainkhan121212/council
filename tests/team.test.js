// Team runs (src/team.js) on real git repositories with stand-in agents: nothing calls an AI.
process.env.COUNCIL_IDLE_MS = '3000';  // "went quiet" after 3 s instead of 3 min
process.env.COUNCIL_HUNG_MS = '7000';  // "no file changed" after 7 s instead of 20 min
for (const k of ['GIT_AUTHOR_NAME', 'GIT_COMMITTER_NAME']) process.env[k] = 'Council test';
for (const k of ['GIT_AUTHOR_EMAIL', 'GIT_COMMITTER_EMAIL']) process.env[k] = 'test@example.invalid';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { execFileSync } = require('child_process');
const agents = require('../src/agents.js');
const T = require('../src/team.js');
T.Team.prototype.gptBlockedUntil = () => 0; // the real GPT quota of this machine must not matter
const { Team } = T;
const { Boss } = require('../src/boss.js');
const { DEFAULT_SETTINGS } = require('../src/store.js');

const SETTINGS = { ...DEFAULT_SETTINGS, claudePath: path.join(__dirname, 'fixtures', 'fake-claude.cmd'), claudeSandbox: false };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms) => { const t = Date.now(); while (Date.now() - t < ms) { if (fn()) return true; await sleep(100); } return false; };
const git = (cwd, a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const dirs = [];
test.after(() => { for (const d of dirs) try { fs.rmSync(d, { recursive: true, force: true }); } catch {} });

function repo() {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'council-team-'));
  dirs.push(d);
  git(d, ['init', '-q', '-b', 'main']);
  fs.writeFileSync(path.join(d, 'a.txt'), 'base\n');
  git(d, ['add', '-A']); git(d, ['commit', '-qm', 'base']);
  return d;
}
// One project with a one-part plan, a Boss whose AI calls are stubbed, and fake terminals.
function setup({ start = true, review = async () => '2. Must fix: none\nVERDICT: READY' } = {}) {
  const notes = [], recs = {}, writes = [], killed = [];
  const store = { data: { settings: { ...SETTINGS }, workspaces: [], tasks: [] }, save() {} };
  const boss = new Boss(store);
  const w = boss.create('T', repo());
  boss.say = (_w, _who, t) => notes.push(t);
  boss.call = review;
  boss.gptAvailable = () => false; // reviewer: Opus
  const terminals = {
    create: o => { recs[o.id] = { backlog: '', lastOut: Date.now() }; return { ok: true }; },
    get: id => recs[id], kill: id => killed.push(id), backlog: id => (recs[id] || {}).backlog || '',
    write: (id, d) => writes.push([id, d]),
  };
  const team = new Team({ store, boss, terminals, send() {} });
  w.plan = { summary: 's', status: 'draft', parts: [{ id: 'p1', title: 'part1', goal: 'g', difficulty: 'easy', agent: 'sonnet', files: [], after: [] }] };
  if (start) team.start(w.id);
  const p = w.plan.parts[0];
  const finish = () => { fs.writeFileSync(path.join(p.dir, 'c.txt'), 'x\n'); fs.writeFileSync(path.join(p.dir, '.council', 'done.md'), 'DONE\nok'); };
  const end = () => { p.status = 'stopped'; for (const t of team.timers.values()) clearInterval(t); };
  return { w, p, team, boss, notes, recs, writes, killed, finish, end };
}
const OPTS = { timeout: 60000 };

test('stuck agent: reminder, then stopped with its files kept', OPTS, async () => {
  const s = setup();
  assert.ok(await until(() => s.p.status === 'working', 5000));
  assert.ok(await until(() => s.writes.some(([, d]) => /seem to have stopped/.test(d)), 9000), 'reminder typed');
  assert.ok(await until(() => s.p.status === 'stopped', 15000), 'stopped after the reminder');
  assert.strictEqual(s.p.keepWork, true);
  s.end();
});

test('Redo on a stopped part keeps its half-done files', OPTS, async () => {
  const s = setup();
  await until(() => s.p.status === 'working', 5000);
  fs.writeFileSync(path.join(s.p.dir, 'half.txt'), 'half done\n');
  assert.ok(await until(() => s.p.status === 'stopped', 20000));
  const dir = s.p.dir, old = s.p.tab;
  assert.ok(s.team.redo(s.w.id, 'p1', 'opus', '').ok);
  assert.ok(await until(() => s.p.status === 'working' && s.p.tab !== old, 9000));
  assert.strictEqual(s.p.dir, dir);
  assert.ok(fs.existsSync(path.join(dir, 'half.txt')), 'file still there');
  assert.match(fs.readFileSync(path.join(dir, '.council', 'brief.md'), 'utf8'), /Work already done in this folder[\s\S]*half\.txt/);
  s.end();
});

test('Redo on a working part starts from a clean folder', OPTS, async () => {
  const s = setup();
  await until(() => s.p.status === 'working', 5000);
  fs.writeFileSync(path.join(s.p.dir, 'drop.txt'), 'x\n');
  const old = s.p.tab;
  s.team.redo(s.w.id, 'p1', 'sonnet', '');
  assert.ok(await until(() => s.p.status === 'working' && s.p.tab !== old, 9000));
  assert.ok(s.killed.includes(old));
  assert.ok(!fs.existsSync(path.join(s.p.dir, 'drop.txt')));
  s.end();
});

test('removing a project keeps unfinished files and the part branch', OPTS, async () => {
  const s = setup();
  await until(() => s.p.status === 'working', 5000);
  fs.writeFileSync(path.join(s.p.dir, 'keep.txt'), 'unfinished\n');
  s.team.detach(s.w.id);
  assert.ok(s.killed.includes(s.p.tab));
  assert.ok(fs.existsSync(path.join(s.p.dir, 'keep.txt')));
  assert.ok(git(s.w.folder, ['branch', '--list', s.p.branch]).trim());
  s.end();
});

test('watchdog: no keystrokes when a question sits above a long command', OPTS, async () => {
  const s = setup();
  await until(() => s.p.status === 'working', 5000);
  s.recs[s.p.tab].backlog = 'Bash command\n\nDo you want to proceed?\n' + 'x'.repeat(1600) + '\n> 1. Yes\n  2. No\n';
  await sleep(12000);
  assert.deepStrictEqual(s.writes, []);
  assert.strictEqual(s.p.status, 'working');
  s.end();
});

test('watchdog: no keystrokes when the tab screen shows an approval question', OPTS, async () => {
  const s = setup();
  await until(() => s.p.status === 'working', 5000);
  s.recs[s.p.tab].backlog = 'y'.repeat(9000);
  s.recs[s.p.tab].needs = true;
  await sleep(9000);
  assert.deepStrictEqual(s.writes, []);
  s.end();
});

test('watchdog: no Enter if a question appears right after the reminder text', OPTS, async () => {
  const s = setup();
  await until(() => s.p.status === 'working', 5000);
  assert.ok(await until(() => s.writes.some(([, d]) => /seem to have stopped/.test(d)), 9000));
  s.recs[s.p.tab].needs = true;
  await sleep(1000);
  assert.ok(!s.writes.some(([, d]) => d === '\r'));
  s.end();
});

test('a review that lists a must-fix but says READY gives "needs work"', OPTS, async () => {
  const s = setup({ review: async () => '1. Built twice\n2. Must fix: returns 1 for twice(2)\n3. Small notes: none\nVERDICT: READY' });
  await until(() => s.p.status === 'working', 5000);
  s.finish();
  assert.ok(await until(() => ['ready', 'needswork'].includes(s.w.plan.run.status), 20000));
  assert.strictEqual(s.w.plan.run.status, 'needswork');
  assert.strictEqual(s.w.plan.output.ready, false);
});

test('a clean review gives "ready"', OPTS, async () => {
  const s = setup();
  await until(() => s.p.status === 'working', 5000);
  s.finish();
  assert.ok(await until(() => s.w.plan.run.status === 'ready', 20000));
});

for (const oldFirst of [false, true]) {
  test(`a stopped review answering ${oldFirst ? 'first' : 'late'} cannot overwrite the new review`, OPTS, async () => {
    const calls = [];
    const s = setup({ review: () => new Promise(res => calls.push(res)) });
    await until(() => s.p.status === 'working', 5000);
    s.finish();
    assert.ok(await until(() => calls.length === 1, 20000), 'first review started');
    s.team.stop(s.w.id);
    s.team.resume(s.w.id);
    assert.ok(await until(() => calls.length === 2, 20000), 'Resume starts a second review');
    if (oldFirst) {
      calls[0]('2. Must fix: none\nVERDICT: READY');
      await sleep(800);
      assert.strictEqual(s.w.plan.run.status, 'reviewing');
      calls[1]('2. Must fix: it crashes\nVERDICT: NEEDS WORK');
    } else {
      calls[1]('2. Must fix: it crashes\nVERDICT: NEEDS WORK');
      assert.ok(await until(() => s.w.plan.run.status === 'needswork', 5000));
      calls[0]('2. Must fix: none\nVERDICT: READY');
    }
    await sleep(1000);
    assert.strictEqual(s.w.plan.run.status, 'needswork');
    assert.strictEqual(s.w.plan.output.ready, false);
  });
}

test('a new plan never replaces a team that started meanwhile', OPTS, async () => {
  let answer;
  const s = setup({ start: false, review: () => new Promise(res => { answer = res; }) });
  const oldPlan = s.w.plan;
  const sending = s.boss.send(s.w.id, '', { plan: true });
  assert.ok(await until(() => !!answer, 5000));
  assert.strictEqual(s.boss.planning(s.w.id), true, 'Approve is refused while this is true (main.js)');
  oldPlan.run = { id: 'x', status: 'running', dir: 'd', branch: 'b' };
  answer('Plan:\n```plan\n{"summary":"new","parts":[{"id":"p1","title":"N","agent":"sonnet","difficulty":"easy","goal":"g","files":["n.js"],"after":[]}]}\n```');
  await sending;
  assert.strictEqual(s.w.plan, oldPlan);
  assert.ok(s.notes.some(n => /did not replace/.test(n)));
  assert.strictEqual(s.boss.planning(s.w.id), false);
});

// ---------- 0.6.11 ----------
test('watchdog: an answered question further up does not hide a stuck agent', OPTS, async () => {
  const s = setup();
  await until(() => s.p.status === 'working', 5000);
  Object.assign(s.recs[s.p.tab], { backlog: 'Do you want to proceed?\n> 1. Yes\n' + 'output after the answer '.repeat(100),
    needs: false, outVersion: 3, screenVersion: 3 });
  const ok = await until(() => s.writes.some(([, d]) => d === '\r'), 12000);
  s.end();
  assert.ok(ok, 'reminder typed and sent');
});

test('watchdog: waits while the newest output is not drawn yet', OPTS, async () => {
  const s = setup();
  await until(() => s.p.status === 'working', 5000);
  const r = s.recs[s.p.tab];
  Object.assign(r, { needs: false, outVersion: 4, screenVersion: 3 });
  const keep = setInterval(() => { r.behindSince = Date.now(); }, 200); // always freshly behind
  await sleep(7000);
  clearInterval(keep);
  const typed = s.writes.length;
  r.behindSince = Date.now() - 60000; // the window does not keep up (hidden): the text decides
  const later = await until(() => s.writes.length > 0, 9000);
  s.end();
  assert.strictEqual(typed, 0);
  assert.ok(later, 'a hidden window does not switch the watchdog off');
});

test('watchdog: a reminder held back by a question does not count as given', OPTS, async () => {
  const s = setup();
  await until(() => s.p.status === 'working', 5000);
  const r = s.recs[s.p.tab];
  Object.assign(r, { needs: false, outVersion: 1, screenVersion: 1 });
  assert.ok(await until(() => s.writes.length > 0, 12000));
  r.needs = true; // the question appears between the text and Enter
  await sleep(8000);
  const enter = s.writes.some(([, d]) => d === '\r'), status = s.p.status;
  r.needs = false;
  const again = await until(() => s.writes.some(([, d]) => d === '\r'), 12000);
  s.end();
  assert.strictEqual(enter, false);
  assert.strictEqual(status, 'working', 'not stopped while it waits for you');
  assert.ok(again, 'a real reminder follows later');
});

test('an old test run that ends does not hide the new one from Stop', OPTS, async () => {
  const s = setup({ start: false });
  const d = s.w.folder;
  fs.writeFileSync(path.join(d, 'wait.js'), 'setTimeout(() => {}, 4000);');
  fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify({ scripts: { test: 'node wait.js' } }));
  const run = { id: 'r1', dir: d };
  const a = s.team.runTests(run);
  await sleep(2500);
  const b = s.team.runTests(run);
  const second = s.team.tests.get('r1');
  await a;
  const still = s.team.tests.get('r1') === second;
  await b;
  assert.ok(still, 'the running test process is still known');
  assert.strictEqual(s.team.tests.size, 0);
});

const REVIEWS = { good: '2. Must fix: none\nVERDICT: READY', bad: '2. Must fix: none\nVERDICT: READY\nCorrection: this crashes.' };
for (const [kind, text] of Object.entries(REVIEWS)) {
  test(`a saved "ready" with a ${kind} review is checked again at start and before merging`, OPTS, async () => {
    const s = setup({ review: async () => REVIEWS.good });
    await until(() => s.p.status === 'working', 5000);
    s.finish();
    assert.ok(await until(() => s.w.plan.run.status === 'ready', 20000));
    s.w.plan.output.reviews[0].text = text; // as an older Council saved it
    if (kind === 'bad') {
      const r = await s.team.mergeToBase(s.w.id);
      assert.ok(r.needForce, 'merge asks first');
      assert.strictEqual(s.w.plan.run.status, 'needswork');
      Object.assign(s.w.plan.output, { ready: true, problems: [] }); s.w.plan.run.status = 'ready';
    }
    new Team({ store: s.team.store, boss: s.boss, terminals: s.team.terminals, send() {} }); // Council starts again
    assert.strictEqual(s.w.plan.run.status, kind === 'good' ? 'ready' : 'needswork');
    assert.strictEqual(s.w.plan.output.ready, kind === 'good');
    assert.ok((await s.team.mergeToBase(s.w.id, kind === 'bad')).ok, 'Merge (or Merge anyway) still works');
    s.end();
  });
}

test('removing a project stops the AI that is combining a merge clash', OPTS, async () => {
  const s = setup();
  await until(() => s.p.status === 'working', 5000);
  const run = s.w.plan.run, real = agents.runAgent;
  // the team branch and the part both change a.txt
  fs.writeFileSync(path.join(run.dir, 'a.txt'), 'team\n'); git(run.dir, ['commit', '-qam', 'team']);
  fs.writeFileSync(path.join(s.p.dir, 'a.txt'), 'part\n');
  let child, closed = false;
  agents.runAgent = ({ onSpawn }) => new Promise((_, no) => {
    child = require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 30000)']);
    child.on('close', () => { closed = true; no(new Error('stopped')); });
    onSpawn(child);
  });
  try {
    s.finish();
    assert.ok(await until(() => child, 15000), 'clash fixer started');
    s.team.detach(s.w.id); s.boss.remove(s.w.id); // what "Remove project" does
    assert.ok(await until(() => closed, 8000), 'the AI was stopped');
    await sleep(500);
    assert.ok(fs.existsSync(s.p.dir), 'the part folder is kept');
    assert.strictEqual(git(run.dir, ['status', '--porcelain', '-uno']).trim(), '', 'no half-finished merge is left');
    assert.strictEqual(git(run.dir, ['show', 'HEAD:a.txt']).trim(), 'team');
  } finally { agents.runAgent = real; if (child && !closed) child.kill(); s.end(); }
});

// ---------- 0.6.12: final tests in the sandbox, FAILED work is kept, the mix is tested before merging ----------
const TEST_PKG = JSON.stringify({ name: 'x', version: '1.0.0', scripts: { test: 'node t.js' } });
const done = s => ['ready', 'needswork'].includes(s.w.plan.run.status);

const hasSandbox = !agents.projectTestSpec(os.tmpdir(), { ...SETTINGS, claudeSandbox: true }).error;
test('final tests run inside the sandbox: they cannot write outside the team folder', { ...OPTS, skip: hasSandbox ? false : 'Codex is not installed here' }, async () => {
  // not in the temp folder: the sandbox allows writing there
  const base = fs.mkdtempSync(path.join(__dirname, '..', 'sandbox-test-')), dir = path.join(base, "it's & team");
  fs.mkdirSync(dir);
  const s = setup({ start: false });
  s.team.store.data.settings.claudeSandbox = true;
  try {
    fs.writeFileSync(path.join(dir, 'package.json'), TEST_PKG);
    fs.writeFileSync(path.join(dir, 't.js'), 'require("fs").writeFileSync("inside.txt", "x")');
    const good = await s.team.runTests({ id: 'a', dir });
    assert.strictEqual(good.ok, true, good.tail);
    assert.ok(fs.existsSync(path.join(dir, 'inside.txt')));
    fs.writeFileSync(path.join(dir, 't.js'), 'require("fs").writeFileSync("../outside.txt", "x")');
    const bad = await s.team.runTests({ id: 'b', dir });
    assert.strictEqual(bad.ok, false);
    assert.match(bad.tail, /EPERM|EACCES/);
    assert.ok(!fs.existsSync(path.join(base, 'outside.txt')), 'nothing written outside');
  } finally { fs.rmSync(base, { recursive: true, force: true }); }
});

test('without the sandbox the tests do not run and the result is not ready', OPTS, async () => {
  const real = agents.projectTestSpec;
  agents.projectTestSpec = () => ({ error: 'no sandbox' });
  const s = setup();
  try {
    await until(() => s.p.status === 'working', 5000);
    fs.writeFileSync(path.join(s.p.dir, 'package.json'), TEST_PKG);
    fs.writeFileSync(path.join(s.p.dir, 't.js'), 'require("fs").writeFileSync("ran.txt", "x")');
    s.finish();
    assert.ok(await until(() => done(s), 20000));
    assert.strictEqual(s.w.plan.run.status, 'needswork');
    assert.deepStrictEqual(s.w.plan.output.problems, ['the tests could not run safely']);
    assert.ok(!fs.existsSync(path.join(s.w.plan.run.dir, 'ran.txt')));
  } finally { agents.projectTestSpec = real; s.end(); }
});

test('Redo after FAILED continues from the files and tells the next agent why', OPTS, async () => {
  const s = setup();
  await until(() => s.p.status === 'working', 5000);
  fs.writeFileSync(path.join(s.p.dir, 'almost.js'), 'most of it\n');
  fs.writeFileSync(path.join(s.p.dir, 'a.txt'), 'changed\n');
  fs.writeFileSync(path.join(s.p.dir, '.council', 'done.md'), 'FAILED: one test still fails');
  assert.ok(await until(() => s.p.status === 'failed', 10000));
  const old = s.p.tab;
  assert.ok(s.team.redo(s.w.id, 'p1', 'opus', 'try the other way').ok);
  assert.ok(await until(() => s.p.status === 'working' && s.p.tab !== old, 9000));
  assert.ok(fs.existsSync(path.join(s.p.dir, 'almost.js')));
  const b = fs.readFileSync(path.join(s.p.dir, '.council', 'brief.md'), 'utf8');
  assert.match(b, /try the other way/);
  assert.match(b, /one test still fails/);
  assert.match(b, /changed files: a\.txt, almost\.js/);
  s.finish();
  assert.ok(await until(() => done(s), 20000));
  assert.ok(fs.existsSync(path.join(s.w.plan.run.dir, 'almost.js')), 'the kept work is in the result');
  s.end();
});

test('an agent that cannot start does not cost the half-done work', OPTS, async () => {
  const s = setup();
  await until(() => s.p.status === 'working', 5000);
  fs.writeFileSync(path.join(s.p.dir, 'half.txt'), 'half\n');
  s.team.stop(s.w.id);
  const create = s.team.terminals.create;
  s.team.terminals.create = () => ({ ok: false, error: 'no terminal' });
  s.team.resume(s.w.id);
  assert.ok(await until(() => s.p.status === 'failed', 5000));
  s.team.terminals.create = create;
  assert.ok(s.team.redo(s.w.id, 'p1', '', '').ok);
  assert.ok(await until(() => s.p.status === 'working', 9000));
  assert.ok(fs.existsSync(path.join(s.p.dir, 'half.txt')));
  s.end();
});

test('finished work that could not be merged is handed to the next agent', OPTS, async () => {
  const s = setup();
  await until(() => s.p.status === 'working', 5000);
  const run = s.w.plan.run, real = agents.runAgent;
  fs.writeFileSync(path.join(run.dir, 'a.txt'), 'team\n'); git(run.dir, ['commit', '-qam', 'team']);
  fs.writeFileSync(path.join(s.p.dir, 'a.txt'), Buffer.from('my finished work caf\xe9\n', 'latin1')); // not UTF-8
  agents.runAgent = async () => { throw new Error('no quota'); };
  try {
    s.finish();
    assert.ok(await until(() => s.p.status === 'failed', 15000));
    const old = s.p.tab;
    assert.ok(s.team.redo(s.w.id, 'p1', '', '').ok);
    assert.ok(await until(() => s.p.status === 'working' && s.p.tab !== old, 9000));
    assert.strictEqual(fs.readFileSync(path.join(s.p.dir, 'a.txt'), 'utf8').trim(), 'team', 'starts from the newest team code');
    assert.match(fs.readFileSync(path.join(s.p.dir, '.council', 'earlier-work.diff'), 'latin1'), /\+my finished work caf\xe9\n/);
    assert.match(fs.readFileSync(path.join(s.p.dir, '.council', 'brief.md'), 'utf8'), /earlier-work\.diff/);
  } finally { agents.runAgent = real; s.end(); }
});

// A finished team whose part calls lib.hello(). `change` is what happens to main afterwards.
async function finished({ tests = true, t = 'for (const f of require("fs").readdirSync(".")) if (/^use/.test(f)) require("./" + f);\n' } = {}) {
  const s = setup({ start: false }), d = s.w.folder;
  fs.writeFileSync(path.join(d, 'lib.js'), 'exports.hello = () => "hi";\n');
  fs.writeFileSync(path.join(d, 't.js'), t);
  if (tests) fs.writeFileSync(path.join(d, 'package.json'), TEST_PKG);
  git(d, ['add', '-A']); git(d, ['commit', '-qm', 'lib']);
  s.team.start(s.w.id);
  await until(() => s.p.status === 'working', 5000);
  fs.writeFileSync(path.join(s.p.dir, 'use-a.js'), 'require("./lib").hello();\n');
  s.finish();
  assert.ok(await until(() => done(s), 30000));
  assert.strictEqual(s.w.plan.run.status, 'ready');
  s.commit = (f, text) => { fs.writeFileSync(path.join(d, f), text); git(d, ['add', '-A']); git(d, ['commit', '-qm', f]); return git(d, ['rev-parse', 'HEAD']).trim(); };
  s.head = () => git(d, ['rev-parse', 'HEAD']).trim();
  return s;
}

test('main changed and the mix is broken: not merged, and Redo gets the failing test', OPTS, async () => {
  const s = await finished(), run = s.w.plan.run;
  const main = s.commit('lib.js', 'exports.greet = () => "hi";\n');
  fs.writeFileSync(path.join(run.dir, 'a.txt'), 'typed by hand in the team folder\n');
  const r = await s.team.mergeToBase(s.w.id);
  assert.match(r.error, /tests fail together/);
  assert.strictEqual(s.head(), main, 'your project is unchanged');
  assert.strictEqual(git(s.w.folder, ['status', '--porcelain', '-uno']).trim(), '');
  assert.strictEqual(run.status, 'needswork');
  assert.match(fs.readFileSync(path.join(run.dir, 'a.txt'), 'utf8'), /typed by hand/, 'nothing in the team folder is reset');
  assert.ok(!fs.existsSync(`${run.dir}-check`), 'the throwaway folder is gone');
  assert.ok(!s.w.plan.output.files.includes('lib.js'), 'your own change is not shown as the team\'s');
  const old = s.p.tab;
  assert.ok(s.team.redo(s.w.id, 'p1', '', '').ok);
  assert.ok(await until(() => s.p.status === 'working' && s.p.tab !== old, 9000));
  assert.match(fs.readFileSync(path.join(s.p.dir, '.council', 'brief.md'), 'utf8'), /hello is not a function/);
  fs.writeFileSync(path.join(s.p.dir, 'use-a.js'), 'require("./lib").greet();\n');
  s.p.status === 'working' && fs.writeFileSync(path.join(s.p.dir, '.council', 'done.md'), 'DONE\nfixed');
  assert.ok(await until(() => run.status === 'ready', 30000), 'ready again');
  assert.ok((await s.team.mergeToBase(s.w.id)).ok);
  execFileSync(process.execPath, ['t.js'], { cwd: s.w.folder });
  s.end();
});

test('a broken mix can still be merged when you insist', OPTS, async () => {
  const s = await finished();
  s.commit('lib.js', 'exports.greet = () => "hi";\n');
  assert.ok((await s.team.mergeToBase(s.w.id)).error);
  assert.ok((await s.team.mergeToBase(s.w.id)).needForce);
  assert.ok((await s.team.mergeToBase(s.w.id, true)).ok);
  s.end();
});

test('main changed and the mix works: merged exactly as tested', OPTS, async () => {
  const s = await finished(), run = s.w.plan.run;
  s.commit('other.txt', 'mine\n');
  const [r, second] = await Promise.all([s.team.mergeToBase(s.w.id), s.team.mergeToBase(s.w.id)]); // double click
  assert.ok(r.ok, r.error);
  assert.ok(second.error);
  assert.strictEqual(run.status, 'merged');
  assert.strictEqual(git(s.w.folder, ['rev-parse', 'HEAD^{tree}']), git(s.w.folder, ['rev-parse', 'HEAD^2^{tree}']), 'the merged files are the tested files');
  assert.ok(['other.txt', 'use-a.js'].every(f => fs.existsSync(path.join(s.w.folder, f))));
  s.end();
});

test('main changed but there are no tests: Council asks first', OPTS, async () => {
  const s = await finished({ tests: false });
  const main = s.commit('other.txt', 'mine\n');
  for (let i = 0; i < 2; i++) { // also when asked again later
    const r = await s.team.mergeToBase(s.w.id);
    assert.ok(r.needForce && /no "npm test"/.test(r.error), r.error);
    assert.strictEqual(s.head(), main);
  }
  assert.ok((await s.team.mergeToBase(s.w.id, true)).ok);
  assert.match(s.notes.at(-1), /not tested together/);
  s.end();
});

test('you accept an untested mix, but your project changes again: Council asks again', OPTS, async () => {
  const s = await finished({ tests: false });
  s.commit('other.txt', 'mine\n');
  assert.ok((await s.team.mergeToBase(s.w.id)).needForce);
  const newer = s.commit('third.txt', 'newer\n');
  assert.ok((await s.team.mergeToBase(s.w.id, true)).needForce, 'a newer mix was never shown to you');
  assert.strictEqual(s.head(), newer);
  // ... and when it changes in the very moment of merging, nothing is merged
  const g = require('../src/git.js'), real = g.merge;
  g.merge = (...a) => { g.merge = real; s.commit('fourth.txt', 'x\n'); return real(...a); };
  try { assert.match((await s.team.mergeToBase(s.w.id, true)).error || '', /changed again/); } finally { g.merge = real; }
  assert.ok(!fs.existsSync(path.join(s.w.folder, 'use-a.js')));
  s.end();
});

test('main changed but the tests may not run: Council asks first', OPTS, async () => {
  const s = await finished(), real = agents.projectTestSpec;
  const main = s.commit('other.txt', 'mine\n');
  agents.projectTestSpec = () => ({ error: 'no sandbox' });
  try {
    const r = await s.team.mergeToBase(s.w.id);
    assert.ok(r.needForce && /could not run safely/.test(r.error), r.error);
    assert.strictEqual(s.head(), main);
    assert.strictEqual(s.w.plan.run.status, 'ready');
  } finally { agents.projectTestSpec = real; }
  assert.ok((await s.team.mergeToBase(s.w.id)).ok, 'tested and merged once the sandbox is there');
  s.end();
});

test('main changes again during the test: not merged until that is tested too', OPTS, async () => {
  const s = await finished();
  s.commit('one.txt', '1\n');
  const real = s.team.runTests;
  let last;
  s.team.runTests = async function (run) { const r = await real.call(this, run); last = s.commit('two.txt', '2\n'); return r; };
  assert.match((await s.team.mergeToBase(s.w.id)).error, /changed again/);
  assert.strictEqual(s.head(), last);
  assert.strictEqual(s.w.plan.run.status, 'ready');
  s.team.runTests = real;
  assert.ok((await s.team.mergeToBase(s.w.id)).ok);
  s.end();
});

const SLOW = 'const fs = require("fs"); if (fs.existsSync("slow.txt")) setTimeout(() => {}, 20000);\n';
test('stopping the test before the merge, or closing Council, goes back to the reviewed result', OPTS, async () => {
  const s = await finished({ t: SLOW }), run = s.w.plan.run;
  const reviewed = s.w.plan.output.head, main = s.commit('slow.txt', 'x\n');
  const m = s.team.mergeToBase(s.w.id);
  assert.ok(await until(() => run.status === 'checking' && s.team.tests.size, 5000));
  assert.ok(s.team.redo(s.w.id, 'p1', '', '').error, 'no Redo meanwhile');
  assert.ok((await s.team.mergeToBase(s.w.id)).error, 'no second merge meanwhile');
  s.team.stop(s.w.id);
  assert.match((await m).error, /stopped/);
  const back = () => { assert.strictEqual(run.status, 'ready'); assert.strictEqual(git(run.dir, ['rev-parse', 'HEAD']).trim(), reviewed); assert.strictEqual(s.head(), main); assert.ok(!fs.existsSync(`${run.dir}-check`)); };
  back();
  s.team.mergeToBase(s.w.id); // again, and now Council closes and starts
  assert.ok(await until(() => run.status === 'checking' && s.team.tests.size, 5000));
  s.team.shutdown();
  await sleep(1000);
  assert.strictEqual(run.status, 'checking', 'the cut-off test is no result');
  new Team({ store: s.team.store, boss: s.boss, terminals: s.team.terminals, send() {} });
  back();
  s.end();
});

test('removing the project during the test before the merge leaves both sides as they were', OPTS, async () => {
  const s = await finished({ t: SLOW }), run = s.w.plan.run;
  const reviewed = s.w.plan.output.head, main = s.commit('slow.txt', 'x\n');
  const m = s.team.mergeToBase(s.w.id);
  assert.ok(await until(() => run.status === 'checking' && s.team.tests.size, 5000));
  s.team.detach(s.w.id); s.boss.remove(s.w.id);
  assert.ok((await m).error);
  assert.strictEqual(git(run.dir, ['rev-parse', 'HEAD']).trim(), reviewed);
  assert.strictEqual(s.head(), main);
  s.end();
});

// ---------- 0.6.13: "Merge anyway" also tests the mix ----------
// A team whose tests fail (it needs fix.txt), and then your project changes.
async function failing() {
  const s = setup({ start: false }), d = s.w.folder;
  fs.writeFileSync(path.join(d, 't.js'), 'if (!require("fs").existsSync("fix.txt")) throw new Error("fix.txt is missing");\n');
  fs.writeFileSync(path.join(d, 'package.json'), TEST_PKG);
  git(d, ['add', '-A']); git(d, ['commit', '-qm', 'tests']);
  s.team.start(s.w.id);
  await until(() => s.p.status === 'working', 5000);
  s.finish();
  assert.ok(await until(() => done(s), 30000));
  assert.deepStrictEqual(s.w.plan.output.problems, ['the tests fail']);
  s.commit = (f, text) => { fs.writeFileSync(path.join(d, f), text); git(d, ['add', '-A']); git(d, ['commit', '-qm', f]); return git(d, ['rev-parse', 'HEAD']).trim(); };
  return s;
}
test('Merge anyway, your project changed, the tests still fail: Council says so and asks again', OPTS, async () => {
  const s = await failing(), main = s.commit('other.txt', 'x\n');
  const r = await s.team.mergeToBase(s.w.id, true);
  assert.ok(r.needForce && /fail together with your newest changes/.test(r.error), r.error);
  assert.strictEqual(git(s.w.folder, ['rev-parse', 'HEAD']).trim(), main, 'not merged yet');
  assert.strictEqual(s.w.plan.output.problems.length, 1, 'the old test problem is replaced, not repeated');
  assert.ok((await s.team.mergeToBase(s.w.id, true)).ok, 'merged when you insist');
  s.end();
});
test('Merge anyway, and your own change fixed the tests: merged and shown as passing', OPTS, async () => {
  const s = await failing();
  s.commit('fix.txt', 'x\n');
  assert.ok((await s.team.mergeToBase(s.w.id, true)).ok);
  assert.strictEqual(s.w.plan.output.tests.ok, true);
  assert.ok(s.w.plan.output.ready && !s.w.plan.output.mergedAnyway, 'nothing was wrong in the end');
  execFileSync(process.execPath, ['t.js'], { cwd: s.w.folder });
  s.end();
});
test('Merge anyway without changes in your project merges at once', OPTS, async () => {
  const s = await failing();
  assert.ok((await s.team.mergeToBase(s.w.id, true)).ok);
  s.end();
});

// ---------- 0.6.13: found by a run with real agents ----------
// A team whose agent adds a package. The package is a file inside the project, so nothing is downloaded.
async function withPackage(settings = {}) {
  const s = setup({ start: false }), d = s.w.folder;
  Object.assign(s.team.settings, settings);
  const dep = fs.mkdtempSync(path.join(os.tmpdir(), 'council-dep-')); dirs.push(dep);
  fs.writeFileSync(path.join(dep, 'package.json'), '{"name":"tiny-dep","version":"1.0.0"}');
  fs.writeFileSync(path.join(dep, 'index.js'), 'module.exports = 42;\n');
  execFileSync('npm pack --silent', { cwd: dep, shell: true });
  fs.writeFileSync(path.join(d, 't.js'), 'const f = require("fs").existsSync("use.js"); if (f && require("./use") !== 42) throw new Error("wrong");\n');
  fs.writeFileSync(path.join(d, 'package.json'), TEST_PKG);
  fs.writeFileSync(path.join(d, '.gitignore'), 'node_modules\n');
  git(d, ['add', '-A']); git(d, ['commit', '-qm', 'tests']);
  s.team.start(s.w.id);
  await until(() => s.p.status === 'working', 5000);
  fs.copyFileSync(path.join(dep, 'tiny-dep-1.0.0.tgz'), path.join(s.p.dir, 'tiny-dep.tgz'));
  execFileSync('npm install ./tiny-dep.tgz --no-audit --no-fund', { cwd: s.p.dir, shell: true, stdio: 'ignore' });
  fs.writeFileSync(path.join(s.p.dir, 'use.js'), 'module.exports = require("tiny-dep");\n');
  s.finish();
  assert.ok(await until(() => done(s), 90000));
  return s;
}
for (const [name, settings] of [['', {}], [' (in the real sandbox)', { claudeSandbox: true }]]) {
  const no = settings.claudeSandbox && agents.projectTestSpec(os.tmpdir(), { ...SETTINGS, ...settings }).error;
  test(`an agent added a package: it is installed before the final tests and before merging${name}`, { timeout: 180000, skip: no || false }, async () => {
    const s = await withPackage(settings), d = s.w.folder, o = s.w.plan.output;
    assert.ok(o.tests.ok, o.tests.tail);
    assert.strictEqual(git(s.w.plan.run.dir, ['status', '--porcelain']).trim(), '', 'installing changed no project file');
    fs.writeFileSync(path.join(d, 'other.txt'), 'x\n'); git(d, ['add', '-A']); git(d, ['commit', '-qm', 'mine']);
    const r = await s.team.mergeToBase(s.w.id);
    assert.ok(r.ok, `${r.error} ${s.w.plan.output.tests.tail}`);
    assert.match(s.notes.at(-1), /run "npm install"/);
    s.end();
  });
}
test('packages your project already has are not installed again; a stop during the install starts no tests', OPTS, async () => {
  const s = setup({ start: false }), d = s.w.folder, ran = [];
  let ci = { ok: true, tail: '' };
  s.team.npm = async (_r, _l, c) => { ran.push(c.split(' ')[1]); return c.startsWith('npm ci') ? ci : { ok: true, tail: '' }; };
  const pkg = deps => fs.writeFileSync(path.join(d, 'package.json'), JSON.stringify({ scripts: { test: 'x' }, dependencies: deps }));
  const sub = path.join(d, '.council', 'worktrees', 'x'); fs.mkdirSync(sub, { recursive: true });
  const go = async f => { ran.length = 0; fs.copyFileSync(path.join(d, 'package.json'), path.join(sub, 'package.json')); await s.team.runTests({ id: 'r', dir: sub }, '', f); return ran.join(); };
  pkg({}); assert.strictEqual(await go(), 'test');
  pkg({ '@a/b': '1' }); assert.strictEqual(await go(), 'install,test');
  fs.writeFileSync(path.join(sub, 'package-lock.json'), '{}');
  assert.strictEqual(await go(), 'ci,test');
  assert.strictEqual(await go(() => false), 'ci');
  ci = { ok: false, tail: 'npm error code EUSAGE' }; assert.strictEqual(await go(), 'ci,install,test', 'the lock file does not match');
  ci = { ok: false, tail: 'npm error code EINTEGRITY' }; assert.strictEqual(await go(), 'ci,test', 'another failure is not covered up');
  fs.mkdirSync(path.join(d, 'node_modules', '@a', 'b'), { recursive: true });
  assert.strictEqual(await go(), 'test');
  s.end();
});
test('the team changed its packages and they cannot be installed: needs work, even if the old tests pass', OPTS, async () => {
  const s = setup({ start: false }), d = s.w.folder;
  fs.writeFileSync(path.join(d, 't.js'), ''); fs.writeFileSync(path.join(d, 'package.json'), TEST_PKG);
  git(d, ['add', '-A']); git(d, ['commit', '-qm', 'tests']);
  s.team.start(s.w.id);
  await until(() => s.p.status === 'working', 5000);
  fs.writeFileSync(path.join(s.p.dir, 'package.json'), JSON.stringify({ ...JSON.parse(TEST_PKG), dependencies: { nothere: 'file:./nothere.tgz' } }));
  s.finish();
  assert.ok(await until(() => done(s), 40000));
  assert.strictEqual(s.w.plan.run.status, 'needswork');
  assert.match(s.w.plan.output.tests.tail, /could not install/);
  s.end();
});
test('your newer project fixes the tests but changes again while merging: nothing is merged or called ready', OPTS, async () => {
  const s = await failing(), g = require('../src/git.js'), real = g.merge;
  s.commit('fix.txt', 'x\n');
  g.merge = (...a) => { g.merge = real; s.commit('more.txt', 'x\n'); return real(...a); };
  try { assert.match((await s.team.mergeToBase(s.w.id, true)).error, /changed again/); } finally { g.merge = real; }
  assert.strictEqual(s.w.plan.run.status, 'needswork');
  assert.deepStrictEqual(s.w.plan.output.problems, ['the tests fail']);
  assert.ok(!s.w.plan.output.ready && !s.w.plan.output.tests.ok);
  s.end();
});
test('the reviewer and later agents know what you wrote in Redo', OPTS, async () => {
  const asked = [];
  const s = setup({ review: async (_w, _who, ask) => { asked.push(ask); return '2. Must fix: none\nVERDICT: READY'; } });
  await until(() => s.p.status === 'working', 5000); s.finish();
  assert.ok(await until(() => done(s), 30000));
  assert.ok(!/LATER the user/.test(asked[0]));
  assert.ok(s.team.redo(s.w.id, 'p1', '', 'use blue, not red').ok);
  await until(() => s.p.status === 'working', 5000); s.finish(); fs.writeFileSync(path.join(s.p.dir, 'd.txt'), 'x\n');
  assert.ok(await until(() => done(s), 30000));
  assert.match(asked.at(-1), /LATER the user changed this part.*use blue, not red/);
  s.team.redo(s.w.id, 'p1', '', '');
  await until(() => s.p.status === 'working', 5000);
  s.team.stop(s.w.id); s.team.resume(s.w.id); // Council writes its own note now
  await until(() => s.p.status === 'working', 5000);
  assert.match(fs.readFileSync(path.join(s.p.dir, '.council', 'brief.md'), 'utf8'), /The user changed this part later[^\n]*\n- use blue, not red/);
  s.end();
});
test('brief, Qwen only: how to write files in PowerShell', OPTS, async () => {
  const s = setup();
  await until(() => s.p.status === 'working', 5000);
  const text = () => T.brief(s.w, s.w.plan, s.p);
  assert.ok(!/here-string/.test(text()));
  s.p.agent = 'local';
  assert.match(text(), /\(@' \.\.\. '@\)\. In double quotes \(@" \.\.\. "@\) PowerShell removes things like \$5 or \$\{name\}\./);
  s.end();
});
test('files put into .council by mistake are moved to their place, never over another file', OPTS, async () => {
  const s = setup();
  await until(() => s.p.status === 'working', 5000);
  s.p.files = ['money.js', 'src/b.js', 'a.txt', '../up.js', 'done.md/x', 'not-made.js'];
  const c = path.join(s.p.dir, '.council'); fs.mkdirSync(path.join(c, 'src'));
  for (const f of ['money.js', 'src/b.js', 'a.txt']) fs.writeFileSync(path.join(c, f), `mine ${f}\n`);
  s.finish();
  assert.ok(await until(() => done(s), 30000));
  const dir = s.w.plan.run.dir, read = f => fs.readFileSync(path.join(dir, f), 'utf8').trim();
  assert.strictEqual(read('money.js'), 'mine money.js');
  assert.strictEqual(read('src/b.js'), 'mine src/b.js');
  assert.strictEqual(read('a.txt'), 'base', 'a file that was there stays');
  assert.ok(s.notes.some(n => /had put money\.js, src\/b\.js into/.test(n)));
  s.end();
});
