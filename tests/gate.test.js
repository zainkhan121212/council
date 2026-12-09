// The gate (src/gate.js): agents' commands may only reach package sites. Nothing here leaves this PC.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs'), os = require('os'), net = require('net'), path = require('path'), tls = require('tls');
const { execFileSync, spawnSync, spawn } = require('child_process');
const { Gate, sites, allowed, helloSite } = require('../src/gate.js');
const { setHidden } = require('../src/private.js');
const agents = require('../src/agents.js');
const { DEFAULT_SETTINGS } = require('../src/store.js');

test('extra sites: names, links and "*" are understood, junk is ignored', () => {
  assert.deepStrictEqual(sites('github.com, https://Example.org/a/b  *.cdn.test;bad site! localhost'), ['github.com', 'example.org', 'cdn.test']);
  assert.deepStrictEqual(sites('*'), ['*']);
  assert.deepStrictEqual(sites(undefined), []);
});

test('only package sites and their subdomains are allowed', () => {
  for (const h of ['registry.npmjs.org', 'pypi.org', 'files.pythonhosted.org']) assert.ok(allowed(h, ''), h);
  for (const h of ['example.com', 'npmjs.org', 'evilregistry.npmjs.org.example.com', 'notpypi.org', '1.1.1.1', '']) assert.ok(!allowed(h, ''), h);
  assert.ok(allowed('api.github.com', 'github.com'));
  assert.ok(!allowed('notgithub.com', 'github.com'));
});

// A gate whose "internet" is a server on this PC that notes every connection.
async function setup(extra = '') {
  const reached = [], told = [];
  const up = net.createServer(s => { s.on('error', () => {}); s.once('data', d => { reached.push(d); s.end('HELLO BACK'); }); });
  await new Promise(r => up.listen(0, '127.0.0.1', r));
  const gate = new Gate({ extra: () => extra, onBlocked: (l, h) => told.push([l, h]), connect: () => net.connect(up.address().port, '127.0.0.1') });
  assert.ok(await gate.start());
  // CONNECT to `host`, then start TLS that names `sni` (or send raw bytes)
  const go = (host, sni, { raw, split, port = 443 } = {}) => new Promise(resolve => {
    const s = net.connect(gate.port, '127.0.0.1', () => s.write(`CONNECT ${host}:${port} HTTP/1.1\r\nHost: ${host}\r\nProxy-Authorization: Basic ${Buffer.from('ws1:x').toString('base64')}\r\n\r\n`));
    s.on('error', () => resolve('cut'));
    s.once('data', d => {
      const code = +String(d).split(' ')[1];
      if (code !== 200) { s.destroy(); return resolve(code); }
      const before = reached.length, end = () => resolve(reached.length > before ? 'reached' : 'cut');
      s.on('close', end);
      if (raw) return s.write(raw);
      if (split) { // a first message that arrives in small pieces
        const cap = new (require('stream').Duplex)({ read() {}, write(b, _e, cb) { let i = 0; const t = setInterval(() => { if (i >= b.length || s.destroyed) { clearInterval(t); return; } s.write(b.subarray(i, i += 200)); }, 5); cb(); } });
        tls.connect({ socket: cap, servername: sni }).on('error', () => {});
        return s.on('data', () => {});
      }
      tls.connect({ socket: s, servername: sni }).on('error', () => {});
    });
  });
  return { gate, go, reached, told, end: () => { gate.stop(); up.close(); } };
}

test('the gate passes package sites and refuses everything else', async () => {
  const s = await setup();
  try {
    assert.strictEqual(await s.go('registry.npmjs.org', 'registry.npmjs.org'), 'reached');
    assert.strictEqual(await s.go('registry.npmjs.org', 'registry.npmjs.org', { split: true }), 'reached');
    const n = s.reached.length;
    assert.strictEqual(await s.go('example.com', 'example.com'), 403);
    assert.strictEqual(await s.go('registry.npmjs.org', 'registry.npmjs.org', { port: 80 }), 403);
    assert.strictEqual(await s.go('registry.npmjs.org', 'example.com'), 'cut', 'an allowed site is no cover for another');
    assert.strictEqual(await s.go('registry.npmjs.org', '', { raw: 'POST / HTTP/1.1\r\n\r\nsecret' }), 'cut', 'not encrypted: refused');
    assert.strictEqual(s.reached.length, n, 'nothing else got out');
    await s.go('example.com', 'example.com');
    assert.deepStrictEqual(s.told.filter(([, h]) => h === 'example.com'), [['ws1', 'example.com']], 'you are told once');
    const plain = await new Promise(r => require('http').get({ host: '127.0.0.1', port: s.gate.port, path: 'http://registry.npmjs.org/x' }, x => r(x.statusCode)));
    assert.strictEqual(plain, 403);
  } finally { s.end(); }
});

test('a site added in Settings works at once', async () => {
  const s = await setup('example.com');
  try { assert.strictEqual(await s.go('example.com', 'example.com'), 'reached'); } finally { s.end(); }
});

test('Codex agents get the gate for their commands and no direct internet', async () => {
  const s = await setup();
  const set = { ...DEFAULT_SETTINGS, codexPath: 'x.js' }, args = (more = {}) => agents.buildInvocation('gpt', 'build', { ...set, ...more }, { label: 'ws 1' }).args.join(' ');
  agents.useGate(s.gate);
  try {
    assert.match(args(), /network_access=false/);
    assert.ok(!/\b(HTTPS?|ALL|WSS?)_PROXY\b/i.test(args()), 'Codex would ask for admin rights to change its firewall');
    assert.match(args(), new RegExp(`shell_environment_policy\\.set=\\{npm_config_https_proxy='http://ws%201:x@127\\.0\\.0\\.1:${s.gate.port}'`));
    assert.ok(!/_proxy=/i.test(args({ builderNetwork: false })));
    assert.match(args({ builderNetwork: false }), /network_access=false/);
    assert.match(args({ builderSites: '*' }), /network_access=true/);
    assert.ok(!/_proxy=/i.test(args({ builderSites: '*' })));
  } finally { agents.useGate(null); s.end(); }
  assert.match(args(), /network_access=false/, 'without the gate there is no way out');
});

const spec = agents.projectTestSpec(os.tmpdir(), DEFAULT_SETTINGS);
const group = process.platform === 'win32' && spawnSync('net', ['localgroup', 'CodexSandboxUsers'], { windowsHide: true }).status === 0;
const SKIP = { skip: spec.error || !group ? 'needs Codex with its Windows sandbox users' : false, timeout: 60000 };

test('in the real sandbox: no direct connection out, hidden files do not open', SKIP, async () => {
  const s = await setup();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'council-gate-')), f = path.join(dir, 'login.json'), work = path.join(dir, 'work');
  fs.mkdirSync(work); fs.writeFileSync(f, 'x');
  agents.useGate(s.gate);
  try {
    assert.ok(await setHidden(f, true));
    assert.strictEqual(fs.readFileSync(f, 'utf8'), 'x', 'you can still read it');
    // What Codex does to everything in the home folder before a command: the group's rules are replaced by "may read".
    execFileSync('icacls', [f, '/remove', 'CodexSandboxUsers']); execFileSync('icacls', [f, '/grant', 'CodexSandboxUsers:(RX)']);
    const sp = agents.projectTestSpec(work, DEFAULT_SETTINGS, 'ws1');
    const js = `const o={};try{require('fs').readFileSync(${JSON.stringify(f)});o.login='opens'}catch(e){o.login=e.code}
      o.proxy=/:${s.gate.port}$/.test(process.env.npm_config_https_proxy);
      const t=(h,p)=>new Promise(r=>{const c=require('net').connect(p,h);c.setTimeout(4000,()=>{c.destroy();r('timeout')});c.on('connect',()=>{c.destroy();r('connected')});c.on('error',e=>r(e.code))});
      (async()=>{o.gate=await t('127.0.0.1',${s.gate.port});o.out=await t('192.0.2.1',443)/* an address reserved for examples */;console.log('RES'+JSON.stringify(o));process.exit()})()`;
    fs.writeFileSync(path.join(work, 't.js'), js);
    const out = await new Promise(r => { let o = ''; const c = spawn(sp.cmd, [...sp.args.slice(0, sp.args.indexOf('--') + 1), process.execPath, 't.js'], sp.opts); c.stdout.on('data', d => { o += d; }); c.stderr.on('data', d => { o += d; }); c.on('close', () => r(o)); });
    const o = JSON.parse((/RES(.*)/.exec(out) || [0, '{}'])[1]);
    assert.deepStrictEqual(o, { login: 'EPERM', proxy: true, gate: 'connected', out: 'EACCES' }, out);
    assert.ok(await setHidden(f, false));
    assert.ok(!/DENY/.test(execFileSync('icacls', [f], { encoding: 'utf8' })), 'the rule can be taken away again');
  } finally { agents.useGate(null); s.end(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('switching the internet off in Settings also stops agents that are already working', async () => {
  const up = net.createServer(s => s.on('error', () => {})); await new Promise(r => up.listen(0, '127.0.0.1', r));
  let on = true; const told = [];
  const gate = new Gate({ on: () => on, onBlocked: (l, h) => told.push(h), connect: () => net.connect(up.address().port, '127.0.0.1') });
  await gate.start();
  const ask = () => new Promise(r => { const s = net.connect({ port: gate.port, host: '127.0.0.1', allowHalfOpen: true }, () => s.write('CONNECT pypi.org:443 HTTP/1.1\r\n\r\n')); s.on('error', () => {}); s.once('data', d => r([s, +String(d).split(' ')[1]])); });
  try {
    const [s, code] = await ask(); assert.strictEqual(code, 200);
    const closed = new Promise(r => s.on('close', r)); s.on('end', () => s.end()); s.resume();
    gate.recheck(); assert.strictEqual(gate.open.size, 1, 'still allowed: left alone');
    on = false; gate.recheck(); await closed;
    const [s2, code2] = await ask(); assert.strictEqual(code2, 403);
    assert.deepStrictEqual(told, [], 'you switched it off yourself: no message');
    const t = Date.now(); while (gate.open.size && Date.now() - t < 5000) await new Promise(r => setTimeout(r, 50)); // s2 never hangs up
    assert.strictEqual(gate.open.size, 0); s2.destroy();
  } finally { gate.stop(); up.close(); }
});

test('a first TLS message spread over several records is understood', async () => {
  const hello = await new Promise(r => { const c = new (require('stream').Duplex)({ read() {}, write(b, _e, cb) { r(b); cb(); } }); tls.connect({ socket: c, servername: 'pypi.org' }).on('error', () => {}); });
  assert.strictEqual(helloSite(hello), 'pypi.org');
  const body = hello.subarray(5), out = [];
  for (let i = 0; i < body.length; i += 100) { const x = body.subarray(i, i + 100); out.push(Buffer.from([0x16, 3, 1, x.length >> 8, x.length & 255]), x); }
  const cut = Buffer.concat(out);
  assert.strictEqual(helloSite(cut), 'pypi.org');
  for (const n of [0, 3, 50, 105, 108, cut.length - 1]) assert.strictEqual(helloSite(cut.subarray(0, n)), null, `${n} bytes: wait for more`);
  assert.strictEqual(helloSite(Buffer.from('GET / HTTP/1.1')), '');
  assert.strictEqual(helloSite(Buffer.from([0x16, 3, 1, 0, 0])), '');
});

test('hiding: the newest setting wins, and another kind of rule does not count as hidden', SKIP, async () => {
  const { Private } = require('../src/private.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'council-priv-')), f = path.join(dir, 'auth.json'); fs.writeFileSync(f, '1');
  const acl = () => execFileSync('icacls', [f], { encoding: 'utf8' });
  const p = new Private([f]);
  try {
    assert.strictEqual(p.hidden, null);
    await Promise.all([p.apply(true), p.apply(false)]);
    assert.ok(!/DENY/.test(acl())); assert.strictEqual(p.hidden, false);
    execFileSync('icacls', [f, '/deny', 'CodexSandboxOffline:(WD)', 'CodexSandboxOnline:(WD)']);
    assert.ok(await p.apply(true)); assert.strictEqual(p.hidden, true);
    assert.match(acl(), /DENY\)\((R\b|[^)]*,R\b)/);
  } finally { p.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a replaced sign-in file is hidden again', SKIP, async () => {
  const { Private } = require('../src/private.js');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'council-priv-')), f = path.join(dir, 'auth.json'), sub = path.join(dir, 'chats');
  fs.mkdirSync(sub); fs.writeFileSync(f, '1');
  const rule = p => /DENY/.test(execFileSync('icacls', [p], { encoding: 'utf8' }));
  const p = new Private([f, sub, path.join(dir, 'not-there')]);
  try {
    assert.ok(await p.apply(true));
    assert.strictEqual(p.hidden, true);
    fs.writeFileSync(path.join(sub, 'new.txt'), 'x');
    assert.ok(rule(path.join(sub, 'new.txt')), 'new files in a hidden folder too');
    fs.writeFileSync(f + '.tmp', '2'); fs.renameSync(f + '.tmp', f);
    assert.ok(!rule(f));
    const t = Date.now(); while (!rule(f) && Date.now() - t < 12000) await new Promise(r => setTimeout(r, 300));
    assert.ok(rule(f));
    fs.renameSync(sub, sub + '-old'); fs.mkdirSync(sub); // a whole folder replaced
    const t2 = Date.now(); while (!rule(sub) && Date.now() - t2 < 12000) await new Promise(r => setTimeout(r, 300));
    assert.ok(rule(sub));
    assert.ok(await p.apply(false));
    assert.ok(!rule(f) && !rule(sub));
  } finally { p.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
});
