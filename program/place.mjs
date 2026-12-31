// The platform itself. One program does all that GitHub and Cloudflare did:
//   front page and plain addresses, the hosting desk, real websites on their own domain names with certificates, the pieces, the ring of devices,
//   the watchman with alerts to the phone, the map on the old network, and the connection to Claude.
import { createServer } from 'node:http';
import { createServer as createSecure } from 'node:https';
import { createSecureContext } from 'node:tls';
import { createHash, randomBytes } from 'node:crypto';
import { gzipSync, gunzipSync, crc32 as crcNode } from 'node:zlib';
import { resolve4 } from 'node:dns/promises';
import { readFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import './rs.js'; import './engine.js'; import './hosting.js';
import { Store, PIECE, load, swap } from './store.mjs';
import { Ring } from './ring.mjs';
import { mcp } from './claude.mjs';
import { getCert, newAccount, old, OFFICE } from './cert.mjs';
import { openDoor, tellNames, addresses, isPrivate } from './door.mjs';
import { newSender, send, PHONE } from './alert.mjs';
import { newKey } from './mainline.mjs';
import { round, netOf } from './oldnet.mjs';
const { RS, AIN, HOST } = globalThis, here = dirname(fileURLToPath(import.meta.url)), HOUR = 36e5, MIN = 6e4, HEX = /^[0-9a-f]{32}$/;
const page = f => readFileSync(join(here, f), 'utf8'), inPage = x => JSON.stringify(x).replace(/</g, '\\u003c'), wait = ms => new Promise(r => { setTimeout(r, ms).unref(); });
const hostOf = h => String(h || '').toLowerCase().replace(/:\d+$/, '').replace(/^\[|\]$/g, '').replace(/\.$/, ''), LOOP = ['127.0.0.1', '::1', '::ffff:127.0.0.1'], isIp = h => /^\d+\.\d+\.\d+\.\d+$/.test(h) || h.includes(':');
const when = d => new Date(d).toLocaleString('en-ZA', { timeZone: 'Africa/Johannesburg', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }), dayOf = d => new Date(d).toISOString().slice(0, 10);
const js = async (u, ms = 30000) => { try { const r = await fetch(u, { signal: AbortSignal.timeout(ms) }); return r.ok ? await r.json() : null; } catch { return null; } };
// Where the pieces and the list are today. Only used by "bring", to move everything over once.
const FROM = { list: 'https://raw.githubusercontent.com/saffricon-code/scatternet66/main/net.json', cloud: 'https://scatternet66.saffricon.workers.dev/' };
const FILES = ['scatter66.mjs', 'place.mjs', 'ring.mjs', 'store.mjs', 'claude.mjs', 'cert.mjs', 'door.mjs', 'alert.mjs', 'oldnet.mjs', 'mainline.mjs', 'rs.js', 'engine.js', 'hosting.js', 'desk.html', 'opener.html', 'chat.html', 'README.md', 'START.bat', 'start.sh', 'server.sh'];

export class Place {
  constructor({ data, ports = [[80, 6600], [443, 6643]], bind, office = OFFICE, lookup, outsidePorts = [80, 443], router = true, dht = {}, oldnet = true, from = FROM, quick = false, look, lan = false, hidden = false, pace, log } = {}) {
    Object.assign(this, { data, ports, bind, office, lookup: lookup || (n => resolve4(n)), outsidePorts, router, dht, oldnet, from, quick, lan, hidden, lookAt: look, lines: [], sites: new Map(), contexts: new Map(), busy: new Map(), known: new Map(), token: randomBytes(24).toString('base64url') }); mkdirSync(data, { recursive: true });
    this.log = log || (t => { const l = `${new Date().toTimeString().slice(0, 5)} ${t}`; this.lines.push(l); if (this.lines.length > 200) this.lines.shift(); console.log(l); });
    this.meFile = join(data, 'device.json'); this.me = load(this.meFile) || { note: 'Private. Never share this file.', id: randomBytes(8).toString('hex'), name: '', key: randomBytes(32).toString('hex') }; this.me.name ||= 'Device ' + this.me.id.slice(0, 4).toUpperCase(); this.saveMe();
    this.store = new Store(data, this.me.id); this.ring = new Ring({ store: this.store, me: this.me, urls: () => hidden ? [] : this.urls(), about: () => ({ open: !!this.open, ...(this.outside ? { ip: this.outside } : {}) }), log: this.log, pace, extra: { rekey: k => { this.ring.rekey(k); this.saveMe(); }, look: async h => ({ why: await this.peek(h.s) }), knock: async h => { try { await this.ring.post(h.url, { op: 'have' }, undefined, 6000); return { open: true }; } catch { return { open: false }; } } } });
    this.ring.changed = keys => { if (keys.some(k => k.startsWith('cert:'))) this.contexts.clear(); for (const k of keys) if (k.startsWith('hid:')) this.sites.delete(k.slice(4)); if (this.running && keys.some(k => /^(dev:|site:|settings)/.test(k))) this.check(); };
    const s = this.store; this.db = { get: async (k, t) => k.startsWith('h:') ? (await this.ring.piece(k.slice(2))) : s.get(k, t), put: (k, v, m) => s.put(k, v, m), del: k => s.del(k), list: p => s.list(p) };
  }
  saveMe() { swap(this.meFile, JSON.stringify(this.me)); }
  get set() { return this.store.json('settings', {}); }
  get wide() { return !!(this.lan || this.bind || this.home || this.ring.invites.size || this.ring.others().length); }
  get home() { return hostOf(this.set.home) || null; }
  homeUrl() { return this.home ? `https://${this.home}/` : `http://localhost:${this.port}/`; }
  owner() { let o = this.store.json('own'); if (!o) { const was = load(join(this.data, 'owner-key.json')), k = was ? { pub: was.pub, secret: was.secret } : (k => ({ pub: k.pub.toString('hex'), secret: k.secret.toString('hex') }))(newKey()); this.store.set('own', o = k); } return { pub: Buffer.from(o.pub, 'hex'), secret: Buffer.from(o.secret, 'hex'), show: o.pub }; }

  // ---- what is kept ----
  records() { return [...this.store.rows].filter(([k, r]) => k.startsWith('site:') && r[2]).map(([, r]) => JSON.parse(r[2])); }
  isOwn(r) { return r.host && !r.host.endsWith('.scatternet66.com'); }
  all() { return [...this.records().filter(r => r.open).map(r => ({ host: this.isOwn(r) ? r.host : r.name, short: r.name, name: r.title, kind: 'hosted here', id: r.words?.id, key: r.words?.key, code: r.code, link: this.isOwn(r) ? `https://${r.host}/` : this.homeUrl() + r.name })), ...this.store.json('texts', []).map(x => ({ host: x.host, name: x.name, kind: x.kind, id: x.id, key: x.key, link: `https://${x.host}/` }))]; }
  places(base = this.homeUrl()) { return this.ring.devices().filter(d => this.ring.alive(d.id)).map(d => ({ name: d.name, at: `${base}at/${d.id}/` })); }
  async site(r) { // the whole site, unlocked, in this device's memory only
    const c = this.sites.get(r.id); if (c && c.t === r.t) { this.sites.delete(r.id); this.sites.set(r.id, c); return c; }
    const k = r.id + r.t; if (this.busy.has(k)) return this.busy.get(k); const job = (async () => { const w = await this.ring.gather(r.id); if (!w) return null; const b = RS.whole(w), site = await AIN.unseal({ iv: AIN.b64(b.subarray(0, 12)), body: b.subarray(12) }, r.code), x = { t: r.t, site, tags: new Map(), size: b.length * 2, swaps: [...site.remote.keys()].map(u => [u, '/.kept/' + createHash('sha256').update(u).digest('hex').slice(0, 16)]) }; let n = x.size; this.sites.set(r.id, x); for (const v of this.sites.values()) n += v.size; for (const [id, v] of this.sites) { if (n < 2e8 || id === r.id) break; n -= v.size; this.sites.delete(id); } return x; })().finally(() => this.busy.delete(k)); this.busy.set(k, job); return job;
  }
  async words(x) { const w = await this.ring.gather(x.id); if (!w) throw new Error('Too few pieces answered, so this site can’t be put together right now. Try again in a few minutes.'); const b = RS.whole(w), key = await crypto.subtle.importKey('raw', RS.unb64(x.key), 'AES-GCM', false, ['decrypt']), z = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b.subarray(0, 12), additionalData: new TextEncoder().encode(x.id) }, key, b.subarray(12)), t = JSON.parse(gunzipSync(Buffer.from(z)).toString('utf8')), named = id => this.store.json('dev:' + id)?.name || id; t.from = [...w.got.keys()].slice(0, w.k).map(p => named(w.at.get(p)[0])); return t; }

  // ---- answering visitors ----
  async serve(q, a, secure) {
    const send = (status, body = '', type = 'text/plain; charset=utf-8', more = {}) => { a.writeHead(status, { 'content-type': type, 'x-content-type-options': 'nosniff', ...more }); a.end(q.method === 'HEAD' ? undefined : body); }, json = (x, status = 200) => send(status, JSON.stringify(x), 'application/json', { 'access-control-allow-origin': '*', 'cache-control': 'no-store' }), html = (t, more) => send(200, t, 'text/html; charset=utf-8', { 'cache-control': 'no-cache', ...more }), go = (to, code = 302) => send(code, '', 'text/plain', { location: to });
    const read = async max => { let n = 0; const l = []; for await (const c of q) { if ((n += c.length) > max) { q.destroy(); throw new Error('too large'); } l.push(c); } return Buffer.concat(l); };
    try {
      if (!this.wide && !LOOP.includes(q.socket.remoteAddress)) return q.socket.destroy(); // until it is set up, only this device itself is answered
      const host = hostOf(q.headers.host); let u; try { u = new URL(q.url, 'http://x'); } catch { return send(400, 'Not a valid address'); } const p = u.pathname, near = LOOP.includes(q.socket.remoteAddress), local = near && (host === 'localhost' || host === '127.0.0.1') && !secure;
      // Strangers may knock, but not fill this device's memory or keep it busy: large messages only from devices we know, and 900 requests a minute at most.
      const ip = q.socket.remoteAddress, now = Date.now(); if (now - (this.minute?.at || 0) > MIN) this.minute = { at: now, n: new Map() }; const n = (this.minute.n.get(ip) || 0) + 1; this.minute.n.set(ip, n); if (n > 900 && !near && !(this.known.get(ip) > now - HOUR)) return send(429, 'Too many requests. Try again in a minute.', undefined, { 'retry-after': '60' });
      if (p === '/ring' && q.method === 'POST' && Number(q.headers['content-length'] || 1e9) > 3e5 && !(this.known.get(ip) > now - HOUR)) return send(413, 'Too large');
      if (p === '/ring' && q.method === 'POST') { const off = []; a.once('close', () => { if (!a.writableFinished) off.forEach(f => f()); }); const r = await this.ring.receive(await read(2.2e7), f => off.push(f)); if (r) this.known.set(ip, now); return r ? send(200, r, 'application/octet-stream') : send(404, 'Not found'); }
      if (p === '/ring/join' && q.method === 'POST') { const r = this.ring.invites.size ? this.ring.welcome(await read(5000)) : null; if (r) { this.log('a new device has joined'); this.ring.soon(3000); } return r ? send(200, r, 'application/octet-stream') : send(404, 'Not found'); }
      if (p.startsWith('/.well-known/acme-challenge/')) { const t = this.store.text('acme:' + p.slice(28)); return t ? send(200, t) : send(404, 'Not found'); }
      const www = host.replace(/^www\./, ''), atHome = www === this.home, mine = this.records().find(r => r.open && (this.isOwn(r) && r.host === www || this.home && host === `${r.name}.${this.home}`)), direct = isIp(host);
      if (!local && !atHome && !mine && !direct) return send(421, 'There is no website for this name here.');
      if (!secure && !local && !direct && this.certFor(host)) return go(`https://${host}${this.outsidePorts[1] === 443 ? '' : ':' + this.outsidePorts[1]}${q.url}`, 301);
      if (mine && !atHome) return await this.website(q, send, go, mine, p, u);
      if (atHome && host !== this.home) return go(`http${secure ? 's' : ''}://${this.home}${q.url}`, 301);
      const base = local ? `http://${q.headers.host}/` : direct ? `http${secure ? 's' : ''}://${q.headers.host}/` : this.homeUrl();

      if (/^\/(host|desk|s)\//.test(p)) {
        if (p === '/host/' || p === '/host/index.html') return local ? go('/') : secure || this.quick ? html(page('desk.html').replace('"@CFG@"', () => inPage({ api: '', home: base, own: true })), { 'x-frame-options': 'DENY' }) : send(503, 'The desk opens once this website has its security certificate. That usually takes a few minutes.');
        if (p === '/host/sw.js') return send(200, PHONE, 'text/javascript', { 'cache-control': 'no-cache' });
        const size = Number(q.headers['x-size']) || 0, trusted = local && q.headers['x-desk-local'] === this.token, h = { 'x-desk': q.headers['x-desk'] || '', 'x-size': String(size) }, req = b => new Request(base.replace(/\/$/, '') + q.url, { method: q.method, headers: h, body: b }), changes = p.startsWith('/desk/') && q.method !== 'OPTIONS'; if (changes && local && !trusted) return json({ error: 'The desk works only on the device that runs the program.' }, 401);
        // A large piece is only taken in after its signature has been checked.
        if (changes && q.method === 'PUT' && !trusted && !await HOST.allowed(this.db, req(), p, size, '')) return json({ error: 'This desk is not approved yet.' }, 401);
        const body = q.method === 'PUT' ? await read(Math.min(size, 14.1e6)) : q.method === 'POST' ? await read(20000) : undefined;
        if (p === '/desk/own' || p === '/desk/own/') { const text = body ? body.toString('utf8') : ''; if (!trusted && !await HOST.allowed(this.db, req(), p, size, text)) return json({ error: 'This desk is not approved yet.' }, 401); const who = trusted ? { boss: true, local: true } : this.store.json('desk', []).find(d => d.id === h['x-desk'].split('.')[0]) || {}; if (q.method === 'GET') return json(this.state(who)); try { return json(await this.command(JSON.parse(text), who)); } catch (e) { return json({ error: e.message }, 400); } }
        let r; try { r = await HOST.handle(req(body), this.db, { trusted, home: base }); } catch (e) { if (e.message !== 'damaged piece') throw e; return json({ error: 'That piece arrived damaged. Try again.' }, 400); } if (r) { if (changes && q.method !== 'GET' && !p.startsWith('/desk/pieces/')) this.ring.soon(); a.writeHead(r.status, Object.fromEntries(r.headers)); return a.end(Buffer.from(await r.arrayBuffer())); } return send(404, 'Not found');
      }
      if (p === '/mcp') { if (q.method === 'OPTIONS') return send(204, '', 'text/plain', { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST' }); if (q.method !== 'POST') return send(405, '', 'text/plain', { allow: 'POST' }); const [status, x] = await mcp({ sites: () => this.all(), words: s => this.words(s), health: () => this.health(), places: () => this.places(base), page: () => page('chat.html'), home: base }, (await read(1e5)).toString('utf8')); return x ? json(x, status) : send(status); }
      if (q.method !== 'GET' && q.method !== 'HEAD') return send(404, 'Not found'); let m;
      if ((m = p.match(/^\/at\/([0-9a-f]{16})\/(index\.json|pieces\/(.+))$/))) { if (m[3]) { const b = PIECE.test(m[3]) ? await this.ring.piece(m[3]) : null; return b ? send(200, b, 'application/json', { 'access-control-allow-origin': '*' }) : json({ error: 'Not found' }, 404); } const id = u.searchParams.get('id') || '', l = HEX.test(id) ? this.ring.shown(m[1], id) : []; return json({ place: this.store.json('dev:' + m[1])?.name || '', pieces: l }); }
      if (p === '/status') return json(this.health()); if (p === '/program.zip') return send(200, this.zip(), 'application/zip', { 'content-disposition': 'attachment; filename="scatternet66-program.zip"' });
      if (p === '/server.sh') return send(200, page('server.sh'));
      if (local && p === '/') return html(page('desk.html').replace('"@CFG@"', () => inPage({ api: '', home: this.homeUrl(), local: base, token: this.token, own: true })), { 'x-frame-options': 'DENY' });
      const name = p.replace(/^\/|\/$/g, ''), first = p.split('/')[1]?.toLowerCase(), byName = this.records().find(r => r.open && r.name === first);
      // By a bare number address there is no secure page, so the browser can't unlock pieces itself. The device then shows the site, boxed off from everything else.
      if (direct && !local) { if (!byName) return send(p === '/' ? 200 : 404, p === '/' ? 'Scatternet66 is running here.' : 'There is no site at this address.'); if (p === '/' + first) return go(p + '/'); return await this.website(q, (s, b, t, x) => send(s, b, t, { ...x, 'content-security-policy': 'sandbox allow-scripts allow-forms allow-popups allow-downloads' }), to => go('/' + first + to), byName, p.slice(first.length + 1), u); }
      const whole = this.records().find(r => r.open && this.isOwn(r) && r.host === first); if (whole) return go(`/#${whole.code}`);
      if (atHome && !secure && !this.quick) return send(503, 'This website is waiting for its security certificate. That usually takes a few minutes.', undefined, { 'retry-after': '120' }); // a browser only unlocks pieces on a secure page
      if (p === '/' || p === '/open' || HOST.NAME.test(name)) return html(page('opener.html').replace('"@PLACES@"', () => inPage({ list: this.places(base).map(x => ({ name: x.name, at: [x.at] })), names: '/s/', example: this.records().find(r => r.open && this.isOwn(r))?.code, home: base, note: this.ring.members().length > 2 ? 'The pieces live on the owner’s own devices and move to the next one about every 15 minutes. If a device is lost, the others rebuild its pieces.' : 'The pieces live on the owner’s own devices.' })).replace('<!--DESK-->', local ? '' : '<p style="margin-bottom:10px"><a href="/host/" style="color:var(--lime)">Hosting desk</a></p>')); send(404, 'Not found');
    } catch (e) { if (e.message !== 'too large') this.log('could not answer ' + String(q.url).slice(0, 60) + ': ' + e.message); try { a.headersSent ? a.destroy() : send(e.message === 'too large' ? 413 : 500, 'Something went wrong'); } catch {} }
  }
  // A real website on its own domain name, served straight from its pieces.
  async website(q, send, go, r, p, u) {
    if (q.method !== 'GET' && q.method !== 'HEAD') return send(405, 'This website can’t receive forms. Please use the phone number or email address.'); const x = await this.site(r).catch(() => null); if (!x) return send(503, 'This website is being put back together. Please try again in a minute.', undefined, { 'retry-after': '60' });
    const { site, swaps, tags } = x; let f, at, status = 200; const kept = p.startsWith('/.kept/') && swaps.find(s => s[1] === p); if (kept) { at = p; f = site.remote.get(kept[0]); }
    else { at = AIN.find(site, p); if (at && /(^|\/)index\.html$/.test(at) && !p.endsWith('/') && !/index\.html$/.test(p)) return go(p + '/' + u.search, 301); if (!at) { at = site.files.has('404.html') ? '404.html' : null; status = 404; } f = at && site.files.get(at); } if (!f) return send(404, 'That page is not here.');
    let t = tags.get(at); if (!t) { let b = Buffer.from(f.bytes); if (swaps.length && /^text\/(html|javascript|css)/.test(f.mime)) { let s = b.toString('utf8'); for (const [from, to] of swaps) s = s.split(from).join(to); b = Buffer.from(s); } const words = /^text\/|json|xml|javascript/.test(f.mime); t = { b, z: words && b.length > 1000 ? gzipSync(b) : null, tag: '"' + createHash('sha256').update(b).digest('base64url').slice(0, 22) + '"', type: words ? f.mime.replace(/;.*/, '') + '; charset=utf-8' : f.mime }; tags.set(at, t); }
    const h = { etag: t.tag, 'cache-control': /html/.test(f.mime) ? 'no-cache' : 'public, max-age=600', 'accept-ranges': 'bytes', ...(t.z ? { vary: 'accept-encoding' } : {}) }; if (status === 200 && q.headers['if-none-match']?.includes(t.tag)) return send(304, '', t.type, h);
    const g = status === 200 && !q.headers['if-range'] && String(q.headers.range || '').match(/^bytes=(\d*)-(\d*)$/); if (g && (g[1] || g[2])) { const n = t.b.length, from = g[1] ? +g[1] : Math.max(0, n - +g[2]), to = Math.min(n - 1, g[1] && g[2] ? +g[2] : n - 1); if (from > to) return send(416, '', t.type, { 'content-range': `bytes */${n}` }); return send(206, t.b.subarray(from, to + 1), t.type, { ...h, 'content-range': `bytes ${from}-${to}/${n}`, 'content-length': to - from + 1 }); }
    const squeeze = t.z && /\bgzip\b/.test(q.headers['accept-encoding'] || ''), b = squeeze ? t.z : t.b; send(status, b, t.type, { ...h, 'content-length': b.length, ...(squeeze ? { 'content-encoding': 'gzip' } : {}) });
  }
  // The program itself, without anything private, so a new device can get it from an old one.
  zip() {
    if (this.packed) return this.packed; const crc = b => { if (crcNode) return crcNode(b); let c = ~0; for (const x of b) { c ^= x; for (let i = 0; i < 8; i++) c = c >>> 1 ^ (c & 1 ? 0xedb88320 : 0); } return ~c >>> 0; }, out = [], dir = []; let at = 0, n = 0;
    for (const f of FILES) { if (!existsSync(join(here, f))) continue; const b = readFileSync(join(here, f)), name = Buffer.from('scatternet66-program/' + f), c = crc(b), h = Buffer.alloc(30), d = Buffer.alloc(46); h.writeUInt32LE(0x04034b50); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x5c21, 12); h.writeUInt32LE(c, 14); h.writeUInt32LE(b.length, 18); h.writeUInt32LE(b.length, 22); h.writeUInt16LE(name.length, 26); d.writeUInt32LE(0x02014b50); d.writeUInt16LE(0x0314, 4); d.writeUInt16LE(20, 6); d.writeUInt16LE(0x5c21, 14); d.writeUInt32LE(c, 16); d.writeUInt32LE(b.length, 20); d.writeUInt32LE(b.length, 24); d.writeUInt16LE(name.length, 28); d.writeUInt32LE(((f.endsWith('.sh') ? 0o100755 : 0o100644) << 16) >>> 0, 38); d.writeUInt32LE(at, 42); out.push(h, name, b); dir.push(d, name); at += 30 + name.length + b.length; n++; }
    const x = Buffer.concat(dir), e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50); e.writeUInt16LE(n, 8); e.writeUInt16LE(n, 10); e.writeUInt32LE(x.length, 12); e.writeUInt32LE(at, 16); return this.packed = Buffer.concat([...out, x, e]);
  }

  // ---- certificates ----
  certFor(host) { const c = this.store.json('cert:' + host.replace(/^www\./, '')); return c && c.names.includes(host) && c.until > Date.now() ? c : null; }
  context(host) { host = hostOf(host); if (!this.contexts.has(host)) { const c = this.certFor(host); if (!c) return null; this.contexts.set(host, createSecureContext({ cert: c.cert, key: c.key })); } return this.contexts.get(host); }
  names() { return [...(this.home ? [this.home] : []), ...this.records().filter(r => r.open && this.isOwn(r)).map(r => r.host)]; }
  async pointsHere(name) { try { const at = await this.lookup(name), ours = this.ring.devices().map(d => d.ip).filter(Boolean); return { at, ok: at.length > 0 && at.every(ip => ours.includes(ip)) }; } catch { return { at: [], ok: false }; } }
  async certs() { return this.certing ||= this.certsNow().finally(() => { this.certing = null; }); }
  async certsNow() {
    this.points ||= {}; for (const name of [...new Set(this.names())]) {
      const p = await this.pointsHere(name); this.points[name] = p; if (!p.ok || !this.ring.leader() || !this.set.agree) continue; const c = this.store.json('cert:' + name), w = await this.pointsHere('www.' + name), names = [name, ...(w.ok ? ['www.' + name] : [])]; if (!old(c) && names.every(n => c.names.includes(n))) continue;
      const f = this.store.json('trouble:' + name); if (f && Date.now() < f.next) continue;
      try { this.log('asking for a certificate for ' + names.join(' and ')); const account = this.store.json('acme') || newAccount(); this.store.set('acme', account); const got = await getCert({ names, account, office: this.office, show: async (t, x) => { this.store.set('acme:' + t, x); await this.ring.flush(); await wait(300); }, hide: t => this.store.del('acme:' + t) }); this.store.set('acme', account); this.store.set('cert:' + name, got); await this.store.del('trouble:' + name); this.log(`${name} has a certificate until ${dayOf(got.until)}`); }
      catch (e) { const n = (f?.n || 0) + 1; this.store.set('trouble:' + name, { n, why: e.message.slice(0, 200), next: Date.now() + Math.min(12, 2 ** (n - 1)) * HOUR }); this.log(`no certificate for ${name} yet: ${e.message}`); }
    }
  }

  // ---- the front door ----
  urls() { const l = []; if (this.outside && (this.open || !isPrivate(this.outside) && addresses().includes(this.outside))) l.push(`http://${this.outside}${this.outsidePorts[0] === 80 ? '' : ':' + this.outsidePorts[0]}`); if (this.wide && !this.bind) for (const a of addresses()) l.push(`http://${a}:${this.port}`); if (this.bind) l.push(`http://${this.bind}:${this.port}`); return [...new Set(l)].slice(0, 6); }
  async checkDoor() {
    const own = addresses().find(a => !isPrivate(a)); let ip = own || null, asked = null; if (!own && this.router) asked = await openDoor([[this.outsidePorts[0], this.port], [this.outsidePorts[1], this.httpsPort]]).catch(() => null);
    if (!ip) ip = this.seenAs || (asked?.ip && !isPrivate(asked.ip) ? asked.ip : null); this.outside = ip; this.shared = !own && !!asked?.ip && !!ip && asked.ip !== ip; // the router's own address differs from what the world sees: the provider shares one address among many homes
    let open = null; if (ip) for (const d of this.ring.others()) if (this.ring.alive(d.id) && d.ip !== ip) try { open = (await this.ring.call(d.id, { op: 'knock', url: `http://${ip}${this.outsidePorts[0] === 80 ? '' : ':' + this.outsidePorts[0]}` })).head.open; break; } catch {} this.open = open ?? (!!own || !!asked?.open && !this.shared); this.proved = open !== null; this.ring.publish();
    const n = this.store.json('secret:dns'); if (n && this.open && ip && this.ring.leader() && this.store.json('dns:told') !== ip) try { await tellNames(n, ip); this.store.set('dns:told', ip); this.log('told Namecheap this line’s new address'); } catch (e) { this.log('Namecheap: ' + e.message); }
  }

  // ---- the watchman ----
  async peek(s) { if (this.lookAt) return this.lookAt(s); try { const r = await fetch(s.url || `https://${s.host}/`, { redirect: 'follow', signal: AbortSignal.timeout(20000), headers: { 'user-agent': `Scatternet66 (+${this.homeUrl()})` } }), t = await r.text(); if (!r.ok) return `The site answered with error ${r.status}${r.status === 526 || r.status === 525 ? ', which usually means its security certificate has a problem' : ''}.`; return s.expect && !t.includes(s.expect) ? `The site answers, but the page doesn’t mention “${s.expect}”. It may be showing the wrong page.` : null; } catch (e) { return e?.name === 'TimeoutError' ? 'The site did not answer in time.' : 'The site could not be reached.'; } }
  toWatch() { const l = new Map(this.store.json('watch', []).map(s => [s.host, s])); for (const n of this.names()) if (this.certFor(n) && !l.has(n)) l.set(n, { host: n }); return [...l.values()]; }
  // A look from inside the same house can fail while the world gets through, so a device elsewhere is asked too before anyone is woken up.
  async judge(s) { const why = await this.peek(s); if (!why) return null; for (const d of this.ring.others()) if (this.ring.alive(d.id) && d.ip !== this.outside) try { return (await this.ring.call(d.id, { op: 'look', s }, undefined, 30000)).head.why; } catch {}
    if (this.names().includes(s.host) && this.certFor(s.host) && (await this.pointsHere(s.host)).ok) { const r = this.records().find(r => r.host === s.host); if (!r || await this.site(r).catch(() => null)) return null; } return why; } // many home routers can't show a device its own outside address
  async watch() {
    const gap = this.quick ? 50 : MIN, list = this.toWatch(), check = async l => new Map((await Promise.all(l.map(async s => [s.host, await this.judge(s)]))).filter(x => x[1])); let bad = await check(list); for (let i = 0; i < 2 && bad.size; i++) { await wait(gap); bad = await check(list.filter(s => bad.has(s.host))); }
    if (list.length && bad.size === list.length && (await Promise.all(this.store.json('control', ['https://example.com/', 'https://www.wikipedia.org/']).map(url => this.peek({ url })))).every(Boolean)) { this.seenSites = { quiet: 'This device has no internet at the moment.' }; return; }
    this.seenSites = Object.fromEntries(list.map(s => [s.host, bad.get(s.host) || 'fine'])); this.watched = Date.now();
    for (const s of list) { const kept = this.records().some(r => r.host === s.host); await this.alarm('site:' + s.host, bad.has(s.host) ? `${s.host} is down` : null, bad.has(s.host) ? `${bad.get(s.host)} First seen at ${when(Date.now())}.${kept ? ` Its copy still opens at ${this.homeUrl()}${s.host}/` : ''}` : `${s.host} is back`); }
  }
  async guard() {
    const r = this.ring, up = Date.now() - r.since; if (up < (this.quick ? 0 : 5 * MIN)) return; for (const d of r.devices()) { const away = d.id === this.me.id ? 0 : r.seen.has(d.id) ? r.ago(d.id) : up; await this.alarm('dev:' + d.id, away > (this.missAfter ?? 30 * MIN) ? `${d.name} is not answering` : null, away > (this.missAfter ?? 30 * MIN) ? `The device ${d.name} has been away for ${Math.round(away / MIN)} minutes. Check its power and internet. Your sites ${r.shortOf().every(x => x.up >= 2) ? 'still open' : 'may not open'}.` : `${d.name} is back`); }
    const lost = r.shortOf().filter(x => x.up < 2); await this.alarm('pieces', lost.length ? 'A site has too few pieces' : null, lost.length ? `${lost.map(x => x.name || 'A site').join(', ')} can’t be put together from the devices that are up. Switch the missing devices on.` : 'All sites can be put together again');
    const late = this.names().map(n => [n, this.store.json('cert:' + n)]).filter(([, c]) => c && c.until - Date.now() < (c.until - c.from) / 6); await this.alarm('certs', late.length ? 'A certificate is running out' : null, late.length ? `${late.map(([n, c]) => `${n} until ${dayOf(c.until)}`).join(', ')}. ${this.store.json('trouble:' + late[0][0])?.why || ''}` : 'The certificates are in order');
  }
  // One alert when something goes wrong and one when it is right again.
  async alarm(what, title, text) { if (!this.ring.leader()) return; const on = this.store.json('alarms', {}); if (!title === !on[what]) return; const back = !title; if (title) on[what] = { at: Date.now(), title }; else { const n = Math.max(1, Math.round((Date.now() - on[what].at) / MIN)); text += /^(site|dev):/.test(what) ? `, after about ${n < 90 ? n + (n === 1 ? ' minute' : ' minutes') : Math.round(n / 60) + ' hours'}.` : '.'; delete on[what]; } this.store.set('alarms', on); await this.notify(back ? 'All right again' : title, text, what); }
  async notify(title, text, tag) { this.store.set('news', [{ at: Date.now(), title, text }, ...this.store.json('news', [])].slice(0, 30)); this.log(`${title}: ${text}`); const sender = this.sender(); let n = 0; for (const [k, r] of [...this.store.rows]) if (k.startsWith('push:') && r[2]) { const how = await send(sender, JSON.parse(r[2]), { title, text, tag, url: '/host/' }, this.homeUrl()); if (how === 'gone') await this.store.del(k); if (how === 'sent') n++; } return n; }
  sender() { let s = this.store.json('vapid'); if (!s) this.store.set('vapid', s = newSender()); return s; }

  // ---- what the desk and Claude are told ----
  problems() { const out = [], r = this.ring; for (const d of r.others()) if (!r.alive(d.id)) out.push(`${d.name} is not answering.`); for (const x of r.shortOf()) if (x.up < x.n) out.push(`${x.name || 'A site'} has ${x.up} of its ${x.n} pieces up${x.up < 2 ? ' and can’t be opened' : ''}.`); for (const [h, w] of Object.entries(this.seenSites || {})) if (w !== 'fine' && h !== 'quiet') out.push(`${h}: ${w}`); if (this.seenSites?.quiet) out.push(this.seenSites.quiet); for (const n of this.names()) { const t = this.store.json('trouble:' + n); if (t) out.push(`${n} has no new certificate yet: ${t.why}`); } return out; }
  health() { const r = this.ring, bad = this.problems(); return { all_fine: !bad.length, needs_attention: bad, runs_on: 'the owner’s own devices', devices: r.devices().map(d => ({ name: d.name, up: r.alive(d.id), pieces: d.id === this.me.id ? this.store.held.size : Object.keys(r.have.get(d.id)?.l || {}).length })), public_sites: this.records().filter(x => x.open).length, sites_checked: this.watched ? new Date(this.watched).toISOString() : 'not yet', sites: this.seenSites || {}, pieces: r.members().length > 2 ? `move about every ${Math.round(r.every() / MIN)} minutes` : 'every device keeps all of them', certificates: this.names().map(n => { const c = this.certFor(n); return `${n}: ${c ? 'until ' + dayOf(c.until) : 'none yet'}`; }), can_lose: Math.max(0, r.devices().filter(d => r.alive(d.id)).length === 1 ? 0 : r.members().length > 2 ? 2 : 1) }; }
  state(who) {
    const r = this.ring, h = this.health(); return { ...h, boss: !!who.boss, local: !!who.local, home: this.home, me: this.me.id, ip: this.outside || null, door: this.shared ? 'shared' : this.open ? this.proved ? 'open' : 'maybe' : 'closed', devices: r.devices().map(d => ({ id: d.id, name: d.name, up: r.alive(d.id), ago: r.seen.has(d.id) || d.id === this.me.id ? r.ago(d.id) : null, pieces: d.id === this.me.id ? this.store.held.size : Object.keys(r.have.get(d.id)?.l || {}).length, open: !!d.open, ip: d.ip || null })),
      names: this.names().map(n => ({ name: n, ok: !!this.points?.[n]?.ok, at: this.points?.[n]?.at || [], until: this.certFor(n)?.until || null })), agree: !!this.set.agree, desks: this.store.json('desk', []).map(({ id, name, boss }) => ({ id, name, boss: !!boss })), news: this.store.json('news', []).slice(0, 10), vapid: this.sender().pub, public: this.owner().show, dns: this.store.json('secret:dns')?.domain || null, sites_here: this.records().length, lines: who.local ? this.lines.slice(-12) : undefined };
  }
  async command(x, who) {
    const s = this.store, r = this.ring, boss = () => { if (!who.boss) throw new Error('Only the owner’s own desk can do that.'); };
    switch (x.do) {
      case 'push': { if (!/^https:\/\//.test(x.sub?.endpoint || '') || !x.sub.keys?.p256dh || !x.sub.keys?.auth) throw new Error('This phone did not give an address for alerts.'); const id = createHash('sha256').update(x.sub.endpoint).digest('hex').slice(0, 16); s.set('push:' + id, { endpoint: x.sub.endpoint, keys: { p256dh: String(x.sub.keys.p256dh), auth: String(x.sub.keys.auth) } }); const how = await send(this.sender(), x.sub, { title: 'Alerts are on', text: 'You’ll hear from Scatternet66 when something is wrong, and again when it’s right.', url: '/host/' }, this.homeUrl()); if (how !== 'sent') { await s.del('push:' + id); throw new Error('The test alert did not go through. Try again in a minute.'); } return { ok: 1 }; }
      case 'home': { boss(); const home = AIN.cleanHost(x.home); if (!home) throw new Error('Type your address like this: scatternet66.com'); s.set('settings', { ...this.set, home, agree: !!x.agree }); this.check(); return { ok: 1 }; }
      case 'name': { boss(); this.me.name = String(x.name || '').replace(/[^\p{L}\p{N} .'-]/gu, '').trim().slice(0, 30) || this.me.name; this.saveMe(); r.publish(); return { ok: 1 }; }
      case 'approve': { boss(); const pub = String(x.number || '').trim(); if (!/^B[A-Za-z0-9_-]{86}$/.test(pub)) throw new Error('That is not a full desk number.'); const id = await HOST.deskId(pub); try { await crypto.subtle.importKey('raw', Buffer.from(pub, 'base64url'), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']); } catch { throw new Error('That is not a full desk number.'); } s.set('desk', [...s.json('desk', []).filter(d => d.id !== id), { id, pub, name: String(x.name || 'A phone').slice(0, 40), ...(x.boss ? { boss: true } : {}) }]); return { ok: 1, id }; }
      case 'unapprove': { boss(); s.set('desk', s.json('desk', []).filter(d => d.id !== x.id)); return { ok: 1 }; }
      case 'invite': { boss(); this.lan = true; const urls = [...(this.home && this.certFor(this.home) ? [this.homeUrl().replace(/\/$/, '')] : []), ...this.urls()]; if (!urls.length) throw new Error('This device can’t be reached by others yet.'); return { code: r.invite(urls) }; }
      case 'join': { if (!who.local) throw new Error('Do this on the new device itself.'); if (this.records().length) throw new Error('This device already holds sites of its own. Use an empty one.'); const a = await Ring.join(x.code, this.me); s.rows.clear(); r.have.clear(); r.rekey(a.key); this.saveMe(); s.merge(a.rows); r.publish(); await r.round(); r.soon(); this.contexts.clear(); this.check(); return { ok: 1, devices: r.devices().length }; }
      case 'remove': { boss(); return { ok: 1, ...await r.remove(x.id) }; }
      case 'newkey': { if (!who.local) throw new Error('Do this on one of the devices itself.'); const k = newKey(); s.set('own', { pub: k.pub.toString('hex'), secret: k.secret.toString('hex') }); return { public: this.owner().show }; }
      case 'dns': { boss(); const domain = AIN.cleanHost(x.domain); if (!domain || !/^\w{16,64}$/.test(x.password || '')) throw new Error('Give the domain and its Dynamic DNS password from Namecheap.'); s.set('secret:dns', { domain, password: x.password }); await s.del('dns:told'); this.checkDoor().catch(() => {}); return { ok: 1 }; }
      case 'bring': { boss(); return await this.bring(); }
      case 'test': { boss(); return { sent: await this.notify('Test', 'This is only a test. Everything is fine.', 'test') }; }
      default: throw new Error('Not known here.');
    }
  }

  // ---- moving over from GitHub and Cloudflare: can be done again and again until the switch ----
  async bring() {
    const list = await js(this.from.list), out = { sites: [], texts: [], skipped: [], missing: [] }; if (!list) throw new Error('The present list could not be reached. Check the internet connection.'); const cloud = this.from.cloud, was = this.store.json('brought', {}), at = [...list.places.map(p => p.at), cloud + 'nomad/'];
    const fetchSet = async (bases, id) => { const pile = RS.pile(); await Promise.all(bases.map(async b => { const ix = await js(`${b}index.json?id=${id}`); await Promise.all((ix?.pieces || []).filter(f => PIECE.test(f) && f.startsWith(id)).slice(0, 20).map(async f => { const j = await js(`${b}pieces/${f}`, 9e4); if (j?.id === id && await RS.check(j)) pile.add(j, b); })); })); const s = pile.best(); return s && s.got.size >= s.k ? s : null; };
    const putAll = async s => { const one = [...s.got.values()][0], c = RS.cut(RS.whole(s), s.n, s.k); let n = 0; for (let p = 0; p < s.n; p++) { const t = JSON.stringify({ ...one, t: s.t || 1, p, b: RS.b64(c[p]) }); n += t.length; await this.store.putPiece(`${one.id}.${p}.json`, t); } return n; };
    const post = async r => { const a = await HOST.handle(new Request('http://x/desk/sites', { method: 'POST', body: JSON.stringify(r) }), this.db, { trusted: true }); if (!a.ok) throw new Error((await a.json()).error); };
    for (const s of list.ai) try {
      const w = await fetchSet(at, s.id); if (!w) { out.skipped.push(s.host + ': too few pieces answered'); continue; }
      if (!s.whole) { await putAll(w); const t = this.store.json('texts', []).filter(x => x.host !== s.host); this.store.set('texts', [...t, { host: s.host, name: s.name, kind: s.kind, id: s.id, key: s.key }]); this.store.set('hid:' + s.id, { n: w.n, t: w.t || 1, name: s.host }); out.texts.push(s.host); continue; }
      const name = [s.host.split('.')[0], s.host.replace(/\./g, '-')].find(n => { const r = this.store.json('site:' + n); return !r || r.host === s.host; }), have = this.store.json('site:' + name); if (have && have.t !== was[s.host]?.t) { out.skipped.push(s.host + ': it was changed here since'); continue; }
      const f = await fetchSet(at, s.whole.id); if (!f) { out.skipped.push(s.host + ': too few pieces answered'); continue; } if (have && was[s.host].from === (f.t || 1) && !was[s.host].gone) { out.sites.push(s.host); continue; }
      const b = RS.whole(f), site = await AIN.unseal({ iv: AIN.b64(b.subarray(0, 12)), body: b.subarray(12) }, s.whole.code), [more, gone] = await this.topUp(site), t = more ? Date.now() : f.t || 1; let set = f; if (more) { const box = await AIN.seal(site, s.whole.code), blob = Buffer.concat([Buffer.from(box.iv, 'base64'), Buffer.from(box.body)]); const l = await RS.make(box.id, new Uint8Array(blob), 3, 2, t); set = RS.pile(); l.forEach(j => set.add(j, 0)); set = set.best(); }
      const bytes = await putAll(set) + await putAll(w); await post({ name, title: s.name, host: s.host, id: s.whole.id, n: set.n, k: set.k, t, bytes, replace: !!have, code: s.whole.code, words: { id: s.id, key: s.key, n: 3 } }); this.store.set('hid:' + s.id, { n: 3, t: w.t || 1, name }); was[s.host] = { from: f.t || 1, t, gone: gone.length }; out.missing.push(...gone.map(g => s.host + g)); this.store.set('brought', was); out.sites.push(s.host + (more ? ` (with ${more} more files)` : ''));
    } catch (e) { out.skipped.push(`${s.host}: ${e.message}`); }
    for (const s of (await js(cloud + 'host/open.json'))?.sites || []) try {
      const have = this.store.json('site:' + s.name); if (have && have.t !== was['desk ' + s.name]?.t) { out.skipped.push(s.name + ': it was changed here since'); continue; } if (have?.t === s.t) { out.sites.push(s.name); continue; }
      const f = await fetchSet([cloud + 'host/'], s.id), w = s.words && await fetchSet([cloud + 'host/'], s.words.id); if (!f) { out.skipped.push(s.name + ': too few pieces answered'); continue; } await putAll(f); if (w) await putAll(w); await post({ ...s, replace: !!have }); was['desk ' + s.name] = { t: s.t }; this.store.set('brought', was); out.sites.push(s.name);
    } catch (e) { out.skipped.push(`${s.name}: ${e.message}`); }
    if (list.watch && !this.store.json('watch')) { this.store.set('watch', list.watch.map(({ host, url, expect }) => ({ host, ...(url ? { url } : {}), ...(expect ? { expect } : {}) }))); if (list.control) this.store.set('control', list.control); } this.ring.soon(); this.log(`brought over: ${out.sites.length} sites and ${out.texts.length} texts`); return out;
  }
  // The spare copies leave out files such as downloads. A real website needs them, so what its pages link to is fetched from the present site.
  async topUp(site) { let n = 0; const miss = new Set(), gone = []; for (const [p, f] of site.files) if (/html|css/.test(f.mime)) for (const m of new TextDecoder().decode(f.bytes).matchAll(/(?:href|src|poster)\s*=\s*["']([^"'#?]+)|url\(\s*["']?([^"')#?]+)/gi)) { const w = AIN.where(site, p, (m[1] || m[2]).trim()); if (w.gone && w.gone !== '/' && !/[<>{}$+\s]/.test(decodeURIComponent(w.gone))) miss.add(w.gone); } for (const g of [...miss].slice(0, 200)) try { const r = await fetch((this.from.real || 'https://*').replace('*', site.host) + g, { signal: AbortSignal.timeout(30000) }); if (!r.ok) { if (r.status !== 404) gone.push(g); continue; } const mime = (r.headers.get('content-type') || 'application/octet-stream').split(';')[0], b = new Uint8Array(await r.arrayBuffer()); if (b.length > 2e7) { gone.push(g); continue; } const p = decodeURIComponent(g).replace(/^\/+/, ''); site.files.set(p.endsWith('/') ? p + 'index.html' : p, { mime, bytes: b }); n++; } catch { gone.push(g); } return [n, gone]; }

  // ---- running ----
  check() { clearTimeout(this.checking); this.checking = setTimeout(() => this.checkDoor().then(() => this.certs()).catch(e => this.log(e.message)), 500); this.checking.unref(); }
  async old() { // the map and the texts on the old network, by one device, once an hour
    const net = netOf(this.data, this.dht); try { const n = await net.join(); if (net.seenAs) this.seenAs = net.seenAs(); if (!n) { this.oldSays = 'did not answer'; return this.log('the old network did not answer. This connection may block it.'); } if (!this.ring.leader()) return; const at = [this.homeUrl() + 'host/', ...this.ring.devices().filter(d => d.open && d.ip).map(d => `http://${d.ip}/host/`)].filter(u => !u.includes('localhost') || this.quick), o = await round(net, this.owner(), { page: this.homeUrl(), at, sites: this.all(), blob: async id => { const w = await this.ring.gather(id); return w && RS.whole(w); } }); this.oldSays = o; this.log(`old network: ${o}`); } finally { net.keep(); net.leave(); }
  }
  async start() {
    await this.store.settle(); this.owner(); const where = this.bind;
    const open = async (make, list) => { let err; for (const port of list) { const s = make(); s.headersTimeout = 20000; s.maxConnections = 600; try { await new Promise((ok, no) => { s.once('error', no); s.listen(port, where, ok); }); s.on('error', () => {}); return s; } catch (e) { err = e; } } throw err; };
    this.http = await open(() => createServer((q, a) => this.serve(q, a, false)), this.ports[0]); this.port = this.http.address().port; const tls = { SNICallback: (n, cb) => { const c = this.context(n); cb(c ? null : new Error('no certificate'), c); } }; this.https = await open(() => { const s = createSecure(tls, (q, a) => this.serve(q, a, true)); s.on('tlsClientError', () => {}); return s; }, this.ports[1]); this.httpsPort = this.https.address().port;
    this.running = true; this.ring.start(); this.ring.soon(); swap(join(this.data, 'local.json'), JSON.stringify({ port: this.port, token: this.token, at: this.bind || '127.0.0.1' })); const loop = async (f, ms, first) => { await wait(first); while (this.running) { try { await f(); } catch (e) { this.log(e.message); } await wait(typeof ms === 'function' ? ms() : ms); } };
    if (!this.quick) { loop(() => this.checkDoor(), 20 * MIN, 3000); loop(() => this.certs(), 2 * MIN, 15000); loop(() => this.ring.leader() ? this.watch() : null, 10 * MIN, 90000); loop(() => this.guard(), MIN, 30000); if (this.oldnet) loop(() => this.old(), () => HOUR - Date.now() % HOUR + MIN + Math.random() * 4 * MIN, 1500); }
    loop(async () => { const db = this.db; await HOST.tidy({ ...db, list: p => p === 'h:' ? [] : db.list(p) }); }, 15 * MIN, 60000); return this.port;
  }
  async stop() { this.running = false; clearTimeout(this.checking); this.ring.stop(); for (const s of [this.http, this.https]) if (s) await new Promise(r => { s.close(r); s.closeAllConnections?.(); }); }
}
