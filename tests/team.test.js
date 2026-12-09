// Team runs (src/team.js) on real git repositories with stand-in agents: nothing calls an AI.
process.env.COUNCIL_IDLE_MS = '3000';  // "went quiet" after 3 s instead of 3 min
process.env.COUNCIL_HUNG_MS = '7000';  // "no file changed" after 7 s instead of 20 min
for (const k of ['GIT_AUTHOR_NAME', 'GIT_COMMITTER_NAME']) process.env[k] = 'Council test';
for (const k of ['GIT_AUTHOR_EMAIL', 'GIT_COMMITTER_EMAIL']) process.env[k] = 'test@example.invalid';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { execFileSync } = require('child_process');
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
