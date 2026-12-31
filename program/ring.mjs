// The ring: your own devices, holding each other's pieces. It takes the place of the GitHub and Cloudflare stores and of their timers.
//   Every message between devices is locked with the ring's key, so it makes no difference who carries it.
//   A device that nobody can reach from outside (a phone line, a farm router) phones the others itself and keeps the line open for questions.
//   One or two devices: each keeps every piece. Three or more: every piece is on two devices and moves on every quarter of an hour,
//   so any two devices may go down and every site still opens.
import { randomBytes, createHash, createCipheriv, createDecipheriv } from 'node:crypto';
import { PIECE } from './store.mjs';
import './rs.js';
const { RS } = globalThis, NONE = Buffer.alloc(0), sha = b => createHash('sha256').update(b).digest(), wait = ms => new Promise(r => setTimeout(r, ms).unref?.());
export const QUARTER = 9e5, ALIVE = 1e5, GONE = 6 * 36e5, PER_DAY = 1e9;

export function pack(key, what, head, body = NONE) { const iv = randomBytes(12), h = Buffer.from(JSON.stringify(head)), n = Buffer.alloc(4), c = createCipheriv('aes-256-gcm', key, iv); n.writeUInt32BE(h.length); c.setAAD(Buffer.from(what)); return Buffer.concat([iv, c.update(n), c.update(h), c.update(body), c.final(), c.getAuthTag()]); }
export function unpack(key, what, b) { const d = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12)); d.setAAD(Buffer.from(what)); d.setAuthTag(b.subarray(b.length - 16)); const x = Buffer.concat([d.update(b.subarray(12, b.length - 16)), d.final()]), n = x.readUInt32BE(0); return { head: JSON.parse(x.toString('utf8', 4, 4 + n)), body: x.subarray(4 + n) }; }

export class Ring {
  // me: { id, name, key } as kept in device.json. urls(): the addresses at which this device may be reached.
  constructor({ store, me, urls = () => [], about = () => ({}), log = () => {}, extra = {}, pace = {} }) {
    Object.assign(this, { about, quarter: QUARTER, patience: 8000, up: ALIVE, gone: GONE, greetEvery: 20000, settle: 3 * 6e4, ...pace, store, me, urls, log, extra, key: Buffer.from(me.key, 'hex'), seen: new Map(), good: new Map(), bad: new Map(), skew: new Map(), nonces: new Map(), waiting: new Map(), jobs: new Map(), have: new Map(), direct: new Set(), invites: new Map(), cache: new Map(), on: false, moved: 0, since: Date.now() });
    store.onChange = (keys, fromRing) => { if (!fromRing) this.tell(keys); if (keys.some(k => k.startsWith('hid:') || k.startsWith('dev:'))) this.soon(); this.changed?.(keys); };
    store.onPiece = () => { this.sumHave = null; };
  }
  devices() { return [...this.store.rows].filter(([k, r]) => k.startsWith('dev:') && r[2]).map(([, r]) => JSON.parse(r[2])).sort((a, b) => a.id < b.id ? -1 : 1); }
  others() { return this.devices().filter(d => d.id !== this.me.id); }
  ago(id) { return id === this.me.id ? 0 : Date.now() - (this.seen.get(id) || 0); }
  alive(id) { return this.ago(id) < this.up; }
  // Devices that count for sharing out the pieces. One that has been away for six hours no longer counts until it is back.
  members() { return this.devices().filter(d => d.id === this.me.id || this.ago(d.id) < this.gone || Date.now() - this.since < this.settle).map(d => d.id); }
  // One device does the jobs that must be done once: the map, the certificates, the alarms. If it goes down, the next one takes over.
  leader() { const up = this.devices().filter(d => this.alive(d.id)); return (up.find(d => d.open) || up[0])?.id === this.me.id; }
  publish() { const old = this.store.json('dev:' + this.me.id), d = { ...old, id: this.me.id, name: this.me.name, urls: this.urls(), ...this.about() }; if (JSON.stringify(old) !== JSON.stringify(d)) this.store.set('dev:' + this.me.id, d); }

  // ---- messages ----
  async post(url, head, body, ms = 15000, again) {
    const n = randomBytes(12).toString('hex'), r = await fetch(url.replace(/\/$/, '') + '/ring', { method: 'POST', redirect: 'error', headers: { 'content-type': 'application/octet-stream' }, signal: AbortSignal.timeout(ms), body: pack(this.key, 'ask', { ...head, from: this.me.id, at: Date.now() + (this.skew.get(url) || 0), n }, body) });
    if (!r.ok) throw new Error('refused'); const a = unpack(this.key, 'answer' + n, Buffer.from(await r.arrayBuffer()));
    if (a.head.error === 'clock' && !again) { this.skew.set(url, a.head.now - Date.now()); return this.post(url, head, body, ms, true); } if (a.head.me) this.seen.set(a.head.me, Date.now()); if (a.head.error) throw Object.assign(new Error(a.head.error), { said: true }); return a;
  }
  // Asks one device something, by whichever way works: straight, down the line it keeps open to us, or through another device.
  async call(id, head, body, ms = 15000) {
    const d = this.store.json('dev:' + id); if (!d) throw new Error('unknown device'); const last = this.good.get(id); let err;
    const all = [...new Set([last, ...(d.urls || [])])].filter(Boolean), fresh = all.filter(u => u === last || !(this.bad.get(u) > Date.now())); // addresses that just failed are only tried when there is nothing better
    for (const u of fresh.length ? fresh : all) { try { const a = await this.post(u, { ...head, to: id }, body, u === last ? ms : Math.min(ms, 5000)); this.good.set(id, u); return a; } catch (e) { if (e.said) throw e; err = e; this.bad.set(u, Date.now() + 6e4); if (u === last) this.good.delete(id); } }
    if (this.waiting.get(id)?.length) return this.line(id, head, body, ms);
    if (!head.via) for (const x of this.others()) if (x.id !== id && this.alive(x.id) && this.good.has(x.id)) try { return await this.post(this.good.get(x.id), { op: 'pass', to: x.id, for: id, head: { ...head, via: this.me.id } }, body, ms + 3000); } catch (e) { err = e; }
    throw err || new Error('out of reach');
  }
  line(id, head, body = NONE, ms) { return new Promise((ok, no) => { const job = randomBytes(8).toString('hex'), w = this.waiting.get(id).shift(); this.jobs.set(job, { ok, no, id }); setTimeout(() => { if (this.jobs.delete(job)) no(new Error('no answer')); }, ms).unref?.(); w({ head: { job, ask: head }, body }); }); }
  // A locked message has arrived. Returns the locked answer, or null when it isn't ours.
  async receive(buf, gone) {
    let m; try { m = unpack(this.key, 'ask', buf); } catch { return null; } const { from, at, n, to } = m.head, say = (head, body) => pack(this.key, 'answer' + n, { me: this.me.id, ...head }, body);
    if (from === this.me.id || (to && to !== this.me.id)) return null; if (!this.store.json('dev:' + from) && m.head.op !== 'hello') return say({ error: 'unknown' }); if (Math.abs(Date.now() - at) > 12e4) return say({ error: 'clock', now: Date.now() });
    for (const [k, t] of this.nonces) if (t < Date.now() - 6e5) this.nonces.delete(k); else break; if (this.nonces.has(n)) return null; this.nonces.set(n, Date.now()); this.seen.set(from, Date.now());
    try { const a = await this.answer(m.head, m.body, from, gone); return say(a.head || a, a.body); } catch (e) { return say({ error: String(e.message || 'failed').slice(0, 200) }); }
  }
  async answer(h, body, from, gone) {
    const s = this.store;
    switch (h.op) {
      case 'hello': { if (h.dev?.id === from) s.merge([h.dev.row].filter(Boolean)); this.heard(h); return { sum: s.sum(), pieces: this.haveSum(), ago: this.agos(), direct: this.good.has(from) }; }
      case 'sync': { const c = s.compare(h.index || {}); return { rows: c.send, want: c.want }; }
      case 'push': return { ok: s.merge(h.rows).length };
      case 'have': return { have: this.mine() };
      case 'get': { const b = PIECE.test(h.f) && s.piece(h.f); return b ? { head: { t: s.held.get(h.f)?.t }, body: b } : { none: 1 }; }
      case 'wait': return new Promise(ok => { const l = this.waiting.get(from) || this.waiting.set(from, []).get(from), w = x => { clearTimeout(t); const i = l.indexOf(w); if (i >= 0) l.splice(i, 1); ok(x); }, t = setTimeout(() => w({ head: { none: 1 } }), 25000); t.unref?.(); gone?.(() => w({ head: { none: 1 } })); l.push(w); while (l.length > 4) l[0]({ head: { none: 1 } }); });
      case 'done': { const j = this.jobs.get(h.job); if (j?.id === from) { this.jobs.delete(h.job); h.reply?.error ? j.no(new Error(h.reply.error)) : j.ok({ head: h.reply, body: Buffer.from(body) }); } return { ok: 1 }; }
      case 'pass': return this.call(h.for, h.head, body, 60000);
      case 'rekey': { if (!/^[0-9a-f]{64}$/.test(h.key || '')) throw new Error('not a key'); setTimeout(() => this.extra.rekey?.(h.key), 150); return { ok: 1 }; } // the answer still goes out under the old key
      default: { const f = this.extra[h.op]; if (!f) throw new Error('not known here'); return f(h, body, from); }
    }
  }
  // A device out of reach keeps two lines open to every device it can reach, and answers what comes down them.
  async keepLine(id) { if (this.lines?.has(id)) return; (this.lines ||= new Set()).add(id); const one = async () => { let slow = 1000; while (this.on && this.good.has(id) && !this.direct.has(id)) { try { const a = await this.post(this.good.get(id), { op: 'wait', to: id }, NONE, 40000); slow = 1000; if (a.head.job) (async () => { let r; try { const x = await this.answer(a.head.ask, a.body, id); r = x.head ? x : { head: x }; } catch (e) { r = { head: { error: e.message } }; } await this.post(this.good.get(id), { op: 'done', to: id, job: a.head.job, reply: r.head }, r.body, 60000); })().catch(() => {}); } catch { await wait(slow); slow = Math.min(slow * 2, 15000); } } }; await Promise.all([one(), one()]); this.lines.delete(id); }

  // ---- staying in step ----
  agos() { return Object.fromEntries(this.devices().filter(d => d.id !== this.me.id && this.seen.has(d.id)).map(d => [d.id, this.ago(d.id)])); }
  heard(h) { for (const [id, a] of Object.entries(h.ago || {})) if (id !== this.me.id && Number.isFinite(a)) this.seen.set(id, Math.max(this.seen.get(id) || 0, Math.min(Date.now(), Date.now() - a))); }
  mine() { return Object.fromEntries([...this.store.held].map(([f, m]) => [f, m.t])); }
  haveSum() { return this.sumHave ||= sha(JSON.stringify(Object.entries(this.mine()).sort())).toString('hex').slice(0, 24); }
  async greet(id) {
    const row = this.store.take(['dev:' + this.me.id])[0], a = (await this.call(id, { op: 'hello', dev: { id: this.me.id, row }, ago: this.agos() }, NONE, 8000)).head; this.seen.set(id, Date.now()); this.heard(a);
    if (a.direct) this.direct.add(id); else { this.direct.delete(id); if (this.good.has(id)) this.keepLine(id).catch(() => {}); }
    if (a.sum !== this.store.sum()) await this.even(id); if (this.have.get(id)?.sum !== a.pieces) this.have.set(id, { sum: a.pieces, l: (await this.call(id, { op: 'have' })).head.have || {} });
  }
  async even(id) { const a = (await this.call(id, { op: 'sync', index: this.store.index() }, NONE, 30000)).head; this.store.merge(a.rows); if (a.want?.length) await this.call(id, { op: 'push', rows: this.store.take(a.want) }, NONE, 30000); }
  tell(keys) { (this.news ||= new Set()); keys.forEach(k => this.news.add(k)); clearTimeout(this.telling); this.telling = setTimeout(() => this.flush(), 40); this.telling.unref?.(); }
  async flush() { const rows = this.store.take([...this.news || []]); this.news = new Set(); if (rows.length) await Promise.allSettled(this.others().filter(d => this.alive(d.id)).map(d => this.call(d.id, { op: 'push', rows }))); }
  async round() { this.publish(); await Promise.allSettled(this.others().map(d => this.greet(d.id))); for (const id of [...this.have.keys()]) if (!this.store.json('dev:' + id)) this.have.delete(id); }

  // ---- where the pieces belong ----
  // Moving costs data, so with many or large sites the moves come further apart: never more than about 1 GB a day through all devices together.
  every() { let n = 0; for (const [k, r] of this.store.rows) if (k.startsWith('site:') && r[2]) n += r[3]?.bytes || 0; return this.quarter * Math.max(1, Math.ceil(n * 864e5 / QUARTER / PER_DAY)); }
  slot(now = Date.now()) { return Math.floor(now / this.every()); }
  homes(id, p, ring = this.members(), slot = this.slot()) { const n = ring.length; if (n < 3) return ring; const a = (parseInt(id.slice(0, 8), 16) + p + slot) % n; return [ring[a], ring[(a + 1) % n]]; }
  wanted() { return [...this.store.rows].filter(([k, r]) => k.startsWith('hid:') && r[2]).map(([k, r]) => [k.slice(4), JSON.parse(r[2])]); }
  soon(ms = 700) { if (!this.on) return; clearTimeout(this.soonT); this.soonT = setTimeout(() => this.turn().catch(e => this.log('move: ' + e.message)), ms); this.soonT.unref?.(); }
  // Fetches what belongs here, rebuilds what is lost, and lets go of a piece only when both of its next homes say they have checked it and hold it.
  async turn() {
    if (this.turning) { this.oncemore = true; return this.turning; }
    return this.turning = (async () => {
      const s = this.store, out = { got: 0, rebuilt: 0, let_go: 0, waiting: 0, short: 0 }, ring = this.members(), slot = this.slot(); await Promise.allSettled(this.others().filter(d => this.alive(d.id)).map(async d => { const h = (await this.call(d.id, { op: 'have' })).head.have || {}; this.have.set(d.id, { sum: null, l: h }); }));
      const ids = new Map(this.wanted());
      const jobs = []; for (const [id, { n, t }] of ids) for (let p = 0; p < n; p++) jobs.push([id, p, t]); const one = async ([id, p, t]) => {
        const f = `${id}.${p}.json`, home = this.homes(id, p, ring, slot), h = s.held.get(f); if (h && h.t > t && Date.now() - h.at < 36e5) return; // a newer version is being put online right now
        if (home.includes(this.me.id)) { if (s.has(f, t)) return; const how = await this.fetch(f, t); if (how) { await s.putPiece(f, how.text); out[how.made ? 'rebuilt' : 'got']++; } else out.short++; }
        else if (s.has(f) && home.every(d => this.alive(d) && this.have.get(d)?.l[f] === t)) { s.dropPiece(f); out.let_go++; } else if (h) out.waiting++;
      };
      await Promise.all([1, 2, 3].map(async () => { while (jobs.length) await one(jobs.shift()); })); // three at a time, so one slow device doesn't hold up the rest
      for (const [f, m] of [...s.held]) { const id = f.slice(0, 32); if (!ids.has(id) && (s.rows.has('hid:' + id) || Date.now() - m.at > 36e5)) s.dropPiece(f); } // pieces of a site that was taken down, or that never became a site
      for (const id of [...this.cache.keys()]) if (!s.held.has(id) && !ids.has(id.slice(0, 32))) this.cache.delete(id);
      this.moved = Date.now(); this.lastTurn = out; if (out.waiting && !this.oncemore) this.soon(Math.min(15000, this.quarter / 5)); // looks again shortly, once the next homes have had time to fetch
      if (out.got || out.rebuilt || out.let_go) this.log(`moved: ${out.got} fetched, ${out.rebuilt} rebuilt, ${out.let_go} let go`); return out;
    })().finally(() => { this.turning = null; if (this.oncemore) { this.oncemore = false; this.soon(200); } });
  }
  async ask(id, f, t) { try { const a = await this.call(id, { op: 'get', f }, NONE, 9e4); if (!a.body?.length) return null; const text = a.body.toString('utf8'), j = JSON.parse(text); return await RS.check(j) && RS.file(j) === f && (t === undefined || (j.t || 0) === t) ? { text, j } : null; } catch { return null; } }
  // Asks the holders one after the other. When one is slow to answer, the next is asked as well, and the first good piece wins.
  race(ids, f, t, patience = this.patience || 8000) { return new Promise(done => { let i = 0, open = 0, over = false; const next = () => { clearTimeout(timer); if (over) return; if (i >= ids.length) { if (!open) { over = true; done(null); } return; } const id = ids[i++]; open++; timer = setTimeout(next, patience); this.ask(id, f, t).then(a => { open--; if (over) return; if (a) { over = true; clearTimeout(timer); done({ ...a, from: id }); } else next(); }); }; let timer; next(); }); }
  holders(f, t) { const l = this.others().filter(d => this.alive(d.id)), sure = l.filter(d => t === undefined ? f in (this.have.get(d.id)?.l || {}) : this.have.get(d.id)?.l[f] === t); return [...sure, ...l.filter(d => !sure.includes(d))].map(d => d.id); }
  async fetch(f, t) {
    const a = await this.race(this.holders(f, t), f, t); if (a) return a;
    const [, id, p] = f.match(PIECE), w = await this.gather(id, { fast: true }); if (!w || (w.t || 0) !== t) return null; const one = [...w.got.values()][0], j = { ...one, p: +p, b: RS.b64(RS.cut(RS.whole(w), w.n, w.k)[+p]) }; return await RS.check(j) ? { text: JSON.stringify(j), j, made: true } : null;
  }
  // Any piece of any site we keep, from here or from another device. This is what a visitor's browser asks for.
  async piece(f) {
    const [, id] = f.match(PIECE) || [], w = id && this.store.json('hid:' + id); if (!w) return null; const b = this.store.has(f, w.t) && this.store.piece(f); if (b) return b; const c = this.cache.get(f); if (c?.t === w.t) return c.b;
    { const a = await this.race(this.holders(f, w.t), f, w.t); if (a) { const x = Buffer.from(a.text); this.cache.set(f, { t: w.t, b: x }); let n = 0; for (const v of this.cache.values()) n += v.b.length; for (const k of this.cache.keys()) { if (n < 6e7 || k === f) break; n -= this.cache.get(k).b.length; this.cache.delete(k); } return x; } } const old = this.store.piece(f); return old || null;
  }
  // Enough pieces to put one site together.
  async gather(id, { fast } = {}) {
    const w = this.store.json('hid:' + id); if (!w) return null; const pile = RS.pile(), full = () => { const s = pile.best(); return s && s.got.size >= s.k && (s.t || 0) === (w.t || 0) ? s : null; };
    for (let p = 0; p < w.n && !full(); p++) { const b = this.store.piece(`${id}.${p}.json`); if (b) try { const j = JSON.parse(b.toString('utf8')); if (await RS.check(j)) pile.add(j, this.me.id); } catch {} }
    for (let p = 0; p < w.n && !full(); p++) { const f = `${id}.${p}.json`; if (this.store.has(f, w.t)) continue; const a = await this.race(this.holders(f, w.t), f, w.t); if (a) pile.add(a.j, a.from); }
    const s = full(); if (s) return s; const any = pile.best(); return !fast && any && any.got.size >= any.k ? any : null;
  }
  // For the map on the front page: every piece is shown at one device that is up and holds it.
  shown(dev, id) { const w = this.store.json('hid:' + id); if (!w) return []; const up = [this.me.id, ...this.others().filter(d => this.alive(d.id)).map(d => d.id)].sort(), at = f => up.filter(d => d === this.me.id ? this.store.has(f, w.t) : this.have.get(d)?.l[f] === w.t); return Array.from({ length: w.n }, (_, p) => `${id}.${p}.json`).filter((f, p) => { const l = at(f); return l.length ? l[p % l.length] === dev : dev === this.me.id; }); }
  shortOf() { const out = []; for (const [id, { n, t, name }] of this.wanted()) { const up = [...Array(n).keys()].filter(p => { const f = `${id}.${p}.json`; return this.store.has(f, t) || this.others().some(d => this.alive(d.id) && this.have.get(d.id)?.l[f] === t); }).length; if (up < n) out.push({ id, name, up, n }); } return out; }

  // ---- letting a new device in, and putting one out ----
  invite(urls, minutes = 15) { const secret = randomBytes(16); this.invites.set(secret.toString('hex'), Date.now() + minutes * 6e4); return 'join-' + Buffer.concat([secret, Buffer.from(urls.join(' '))]).toString('base64url'); }
  static readInvite(code) { const b = Buffer.from(String(code).trim().replace(/^join-/, ''), 'base64url'); if (b.length < 24) return null; const urls = b.toString('utf8', 16).split(' ').filter(u => /^https?:\/\/[\w.:[\]-]+\/?$/.test(u)); return urls.length ? { secret: b.subarray(0, 16), urls } : null; }
  // Answers a new device that holds an invitation. Each invitation works once.
  welcome(buf) { for (const [hex, until] of this.invites) { if (until < Date.now()) { this.invites.delete(hex); continue; } const k = sha(Buffer.from(hex, 'hex')); let m; try { m = unpack(k, 'join', buf); } catch { continue; } if (!/^[0-9a-f]{16}$/.test(m.head.id || '')) return null; this.invites.delete(hex); this.store.set('dev:' + m.head.id, { id: m.head.id, name: String(m.head.name || 'Device').slice(0, 40), urls: [], open: false }); this.seen.set(m.head.id, Date.now()); return pack(k, 'welcome', { key: this.key.toString('hex'), rows: this.store.take([...this.store.rows.keys()]) }); } return null; }
  static async join(code, me) { const v = Ring.readInvite(code); if (!v) throw new Error('That is not a full joining code.'); const k = sha(v.secret); let err; for (const u of v.urls) try { const r = await fetch(u.replace(/\/$/, '') + '/ring/join', { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15000), body: pack(k, 'join', { id: me.id, name: me.name }) }); if (!r.ok) { err = new Error('The code was refused. It works once, for 15 minutes. Make a new one.'); continue; } return { ...unpack(k, 'welcome', Buffer.from(await r.arrayBuffer())).head, url: u }; } catch (e) { err ||= new Error('The other device could not be reached from here.'); } throw err; }
  // After a device is put out, the others get a new key, so the old one no longer opens anything between them.
  async remove(id) { const d = this.store.json('dev:' + id); if (!d || id === this.me.id) throw new Error('That device can’t be taken out from here.'); await this.store.del('dev:' + id); await this.flush(); this.have.delete(id); this.seen.delete(id); const key = randomBytes(32).toString('hex'), left = this.others(), r = await Promise.allSettled(left.map(x => this.call(x.id, { op: 'rekey', key }))); this.extra.rekey?.(key); return { missed: left.filter((_, i) => r[i].status === 'rejected').map(x => x.name) }; }
  rekey(key) { this.key = Buffer.from(key, 'hex'); this.me.key = key; this.bad.clear(); for (const l of this.waiting.values()) for (const w of [...l]) w({ head: { none: 1 } }); for (const j of this.jobs.values()) j.no(new Error('new key')); this.jobs.clear(); } // open lines still speak under the old key, so they are closed

  start() {
    this.on = true; this.publish(); const loop = async (f, ms) => { while (this.on) { try { await f(); } catch (e) { this.log(e.message); } await wait(typeof ms === 'function' ? ms() : ms); } };
    loop(() => this.round(), () => this.others().every(d => this.alive(d.id)) ? this.greetEvery : this.greetEvery / 2); let was = this.slot(); loop(async () => { const s = this.slot(); if (s !== was || Date.now() - this.moved > 3e5) { was = s; await this.turn(); } }, Math.min(5000, this.quarter / 8)); loop(() => this.store.scrub().then(f => { if (typeof f === 'string') { this.log('found a damaged piece and threw it out'); this.soon(); } }), Math.min(60000, this.greetEvery * 3));
  }
  stop() { this.on = false; clearTimeout(this.soonT); clearTimeout(this.telling); for (const l of this.waiting.values()) for (const w of [...l]) w({ head: { none: 1 } }); }
}
