// The way out for agents' commands: they have no direct internet (the Windows sandbox blocks it).
// Only this small gate on your PC passes connections on, and only to package sites. So even if a bad
// package or a tricked agent reads a private file, it has nowhere of its own to send it.
// It is an ordinary HTTPS proxy (npm, pnpm, yarn and pip know how to use one) that allows a list of sites.
// It cannot see inside the encrypted traffic; it checks the site asked for AND the site named in the
// encrypted connection's first message, so one allowed site can't be used as a cover for another.
const http = require('http');
const net = require('net');

const PACKAGE_SITES = ['registry.npmjs.org', 'registry.yarnpkg.com', 'pypi.org', 'files.pythonhosted.org', 'nodejs.org'];
const HELLO_MS = 15000;

/** Extra sites from Settings: "github.com, example.org" (also pasted as links). "*" = every site. */
function sites(text) {
  return String(text || '').toLowerCase().split(/[\s,;]+/)
    .map(s => s.replace(/^https?:\/\//, '').replace(/[/:].*$/, '').replace(/^\*\./, '').replace(/\.$/, ''))
    .filter(s => s === '*' || /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(s));
}
/** A listed site also allows its subdomains. */
const allowed = (host, extra) => [...PACKAGE_SITES, ...sites(extra)].some(s => s === '*' || host === s || host.endsWith('.' + s));

/** The site named in a TLS ClientHello: a name, '' (none or not TLS), or null (more bytes needed). */
function helloSite(raw) {
  const more = raw.length > 20000 ? '' : null, parts = [];
  let b = Buffer.alloc(0), end = 4;
  for (let at = 0; b.length < end;) { // the message may be spread over several TLS records
    if (raw.length > at && raw[at] !== 0x16) return '';
    if (raw.length < at + 5) return more;
    const len = raw.readUInt16BE(at + 3);
    if (!len) return '';
    if (raw.length < at + 5 + len) return more;
    parts.push(raw.subarray(at + 5, at + 5 + len)); at += 5 + len;
    b = Buffer.concat(parts);
    if (b[0] !== 1) return ''; // not a ClientHello
    if (b.length >= 4) end = 4 + b.readUIntBE(1, 3);
  }
  try {
    let i = 4 + 2 + 32;
    i += 1 + b[i];                 // session id
    i += 2 + b.readUInt16BE(i);    // ciphers
    i += 1 + b[i];                 // compression
    i += 2;                        // length of all extensions
    while (i + 4 <= end) {
      const type = b.readUInt16BE(i), len = b.readUInt16BE(i + 2);
      if (type === 0) { const n = b.readUInt16BE(i + 7); return b[i + 6] === 0 ? b.toString('latin1', i + 9, i + 9 + n).toLowerCase() : ''; }
      i += 4 + len;
    }
  } catch {}
  return '';
}

class Gate {
  /** on(), extra(): may agents use the internet, and the extra sites; from Settings, read at each connection. onBlocked(label, host): once per site and label. */
  constructor({ on = () => true, extra = () => '', onBlocked = () => {}, connect = host => net.connect(443, host) } = {}) {
    Object.assign(this, { on, extra, onBlocked, connect, port: 0, told: new Set(), open: new Set() });
  }
  start() {
    return new Promise(resolve => {
      this.server = http.createServer((req, res) => { // plain http: never needed for packages
        let host = ''; try { host = new URL(req.url).hostname; } catch {}
        this.blocked(req, host);
        res.writeHead(403); res.end('Blocked by Council: agents may only reach package sites (https).\n');
      });
      this.server.on('connect', (req, sock, head) => this.tunnel(req, sock, head));
      this.server.on('clientError', (_e, sock) => sock.destroy());
      this.server.on('error', () => { this.port = 0; resolve(false); });
      this.server.listen(0, '127.0.0.1', () => { this.port = this.server.address().port; resolve(true); });
    });
  }
  allows(host) { return !!this.on() && allowed(host, this.extra()); }
  /** After a change in Settings: agents that are already working lose what is no longer allowed. */
  recheck() { for (const s of this.open) if (s.site && !this.allows(s.site)) s.destroy(); }
  stop() { this.port = 0; for (const s of this.open) s.destroy(); if (this.server) this.server.close(); }
  /** Settings for a command so that its tools use the gate. Empty when the gate is not running: then there is no way out at all. */
  env(label) {
    if (!this.port) return {};
    const url = `http://${encodeURIComponent(label || 'agent').replace(/'/g, '')}:x@127.0.0.1:${this.port}`;
    // Each package tool's own setting, never HTTPS_PROXY and the like: Codex reads those too and would change
    // its Windows firewall rules for them, with an admin question (UAC) every time another Codex wants them back.
    return { npm_config_https_proxy: url, npm_config_proxy: url, PIP_PROXY: url, YARN_HTTPS_PROXY: url };
  }
  blocked(req, host) {
    host = String(host).replace(/[^a-z0-9.:-]/gi, '').slice(0, 100) || 'an unknown address';
    let label = '';
    try { label = decodeURIComponent(Buffer.from(String(req.headers['proxy-authorization'] || '').replace(/^Basic /i, ''), 'base64').toString().split(':')[0]); } catch {}
    const key = `${label} ${host}`;
    if (this.told.has(key) || this.told.size > 500) return;
    this.told.add(key);
    this.onBlocked(label, host);
  }
  tunnel(req, sock, head) {
    this.open.add(sock);
    sock.on('close', () => this.open.delete(sock));
    sock.on('error', () => sock.destroy());
    const m = /^([^:]+):(\d+)$/.exec(req.url || ''), host = m ? m[1].toLowerCase() : '';
    if (!m || m[2] !== '443' || !this.allows(host)) {
      if (this.on()) this.blocked(req, host || req.url);
      sock.setTimeout(2000, () => sock.destroy()); sock.resume(); // in case the other side never hangs up
      return sock.end('HTTP/1.1 403 Blocked by Council\r\n\r\n');
    }
    sock.site = host;
    sock.write('HTTP/1.1 200 Connection established\r\n\r\n');
    sock.setTimeout(HELLO_MS, () => sock.destroy());
    let first = head || Buffer.alloc(0);
    const look = more => {
      if (more) first = Buffer.concat([first, more]);
      const name = helloSite(first);
      if (name === null) return;
      sock.off('data', look); sock.pause();
      if (name !== host) { this.blocked(req, name || host); return sock.destroy(); }
      sock.setTimeout(0);
      const up = this.connect(host);
      this.open.add(up);
      up.on('connect', () => { up.write(first); up.pipe(sock); sock.pipe(up); });
      up.on('error', () => sock.destroy());
      up.on('close', () => { this.open.delete(up); sock.destroy(); });
      sock.on('close', () => up.destroy());
    };
    sock.on('data', look);
    look();
  }
}

module.exports = { Gate, sites, allowed, helloSite, PACKAGE_SITES };
