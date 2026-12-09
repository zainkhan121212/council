// Saved data (src/store.js): damaged files never crash Council or spoil the backup.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { Store, DEFAULT_SETTINGS } = require('../src/store.js');
const { Boss } = require('../src/boss.js');
const { Team } = require('../src/team.js');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'council-store-'));
const terminals = { get() {}, create() { return { ok: true }; }, kill() {}, backlog() { return ''; }, write() {} };

test('store: wrong types inside plans are repaired, startup and records do not crash', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'council-data.json'), JSON.stringify({ settings: {}, tasks: [null, { title: 5, project: 7 }], workspaces: [
    { id: 'a', name: 'A', folder: 'C:/x', chat: [], tabs: [null, { kind: 3, text: null }],
      plan: { summary: 9, status: 'running', parts: [null, { id: 'p1', title: 4, summary: 12, files: 'a.js', after: null, agent: 'zzz' }],
        run: { id: 'r', status: 'running', dir: 123, branch: 'council/x' }, output: { reviews: [null, { by: 1, text: 2 }], problems: 'x' } },
      plans: [{ summary: 1, parts: [null, { title: null, summary: 3 }] }, null, { parts: 'no' }] }] }));
  const store = new Store(dir);
  const boss = new Boss(store);
  new Team({ store, boss, terminals, send() {} });
  boss.records(boss.ws('a'));
  const w = store.data.workspaces[0];
  assert.strictEqual(w.plan.run.status, 'failed'); // no usable folder: cannot continue
  assert.strictEqual(w.plan.parts.length, 1);
  assert.deepStrictEqual(w.plan.parts[0].files, []);
  assert.strictEqual(w.plan.parts[0].agent, 'sonnet');
  assert.strictEqual(w.plans.length, 1);
  assert.strictEqual(w.tabs.length, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('store: unreadable file is kept aside and the backup is loaded', () => {
  const dir = tmp(), f = path.join(dir, 'council-data.json');
  fs.writeFileSync(f + '.bak', JSON.stringify({ settings: {}, workspaces: [{ id: 'g', name: 'Good', folder: 'C:/g' }] }));
  fs.writeFileSync(f, '{ broken');
  const s = new Store(dir);
  assert.strictEqual(s.data.workspaces[0].name, 'Good');
  assert.ok(s.problem);
  assert.ok(fs.readdirSync(dir).some(n => n.startsWith('council-data.broken-')));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('store: a "null" file never replaces the good backup, even twice', () => {
  const dir = tmp(), f = path.join(dir, 'council-data.json');
  fs.writeFileSync(f + '.bak', JSON.stringify({ settings: {}, workspaces: [{ id: 'g', name: 'Good', folder: 'C:/g' }] }));
  fs.writeFileSync(f, 'null');
  const s = new Store(dir);
  assert.strictEqual(s.data.workspaces.length, 1);
  s.flush();
  assert.strictEqual(JSON.parse(fs.readFileSync(f + '.bak', 'utf8')).workspaces[0].name, 'Good');
  fs.writeFileSync(f, 'null'); // a second corruption
  assert.strictEqual(new Store(dir).data.workspaces.length, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('store: new settings get their defaults', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'council-data.json'), JSON.stringify({ settings: { teamMax: 2 } }));
  const s = new Store(dir);
  assert.strictEqual(s.data.settings.teamMax, 2);
  assert.strictEqual(s.data.settings.keepInTray, DEFAULT_SETTINGS.keepInTray);
  fs.rmSync(dir, { recursive: true, force: true });
});

// 0.6.11: files that are valid JSON but have lost their projects
for (const bad of ['{}', '{"settings":{}}', '{"workspaces":5}', '{"workspaces":null}']) {
  test(`store: ${bad} loads the backup and never replaces it`, () => {
    const dir = tmp(), f = path.join(dir, 'council-data.json');
    fs.writeFileSync(f + '.bak', JSON.stringify({ settings: {}, workspaces: [{ id: 'g', name: 'Good', folder: 'C:/g' }] }));
    fs.writeFileSync(f, bad);
    const s = new Store(dir);
    assert.strictEqual(s.data.workspaces.length, 1);
    assert.ok(s.problem);
    s.flush(); s._lastBackup = 0; s.flush();
    for (const x of [f, f + '.bak']) assert.strictEqual(JSON.parse(fs.readFileSync(x, 'utf8')).workspaces[0].name, 'Good');
    fs.rmSync(dir, { recursive: true, force: true });
  });
}

test('store: damage inside one project is repaired and the good backup is kept for good', () => {
  const dir = tmp(), f = path.join(dir, 'council-data.json');
  const ws = { id: 'g', name: 'Good', folder: 'C:/g', plan: { summary: 's', parts: [{ id: 'p1', title: 'One' }] } };
  fs.writeFileSync(f + '.bak', JSON.stringify({ settings: {}, workspaces: [ws] }));
  fs.writeFileSync(f, JSON.stringify({ settings: {}, workspaces: [{ ...ws, plan: { summary: 's', parts: 'lost' } }, { id: 'n', name: 'Newer', folder: 'C:/n' }] }));
  const s = new Store(dir);
  assert.deepStrictEqual(s.data.workspaces.map(w => w.name), ['Good', 'Newer']);
  s.flush(); s._lastBackup = 0; s.flush();
  const kept = fs.readdirSync(dir).find(n => n.startsWith('council-data.backup-'));
  assert.ok(kept && s.problem.includes(kept));
  assert.strictEqual(JSON.parse(fs.readFileSync(path.join(dir, kept), 'utf8')).workspaces[0].plan.parts[0].title, 'One');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('store: normal use raises no alarm (first start, removing every project, what Council saves itself)', () => {
  const dir = tmp(), f = path.join(dir, 'council-data.json');
  const a = new Store(dir);
  a.data.workspaces.push({ id: 'g', name: 'Good', folder: '', chat: [{ who: 'you', text: 'hi' }], tabs: [], plan: null, plans: [], usage: {} });
  a.flush(); a._lastBackup = 0; a.flush();
  const b = new Store(dir);
  assert.strictEqual(b.problem, '');
  b.data.workspaces = [];
  b.flush();
  const last = new Store(dir); // the backup still has the project, but removing it was your choice
  assert.strictEqual(last.problem, '');
  assert.strictEqual(last.data.workspaces.length, 0);
  assert.ok(!fs.readdirSync(dir).some(n => /broken-|backup-/.test(n)));
  fs.rmSync(dir, { recursive: true, force: true });
});
