// Talks to the Mainline network (BitTorrent's distributed hash table, running since 2005). No other software needed.
// It uses the network's own published rules: BEP 5 (finding computers), BEP 44 (storing small signed notes) and BEP 43 (being a polite guest).
import dgram from 'node:dgram';
import { lookup } from 'node:dns/promises';
import { createHash, createPublicKey, createPrivateKey, generateKeyPairSync, randomBytes, sign as edSign, verify as edVerify } from 'node:crypto';

// ---- the network's language ("bencode") ----
export function enc(x) {
  if (x?.ready) return x.ready; // already in the network's language, such as a signed value that must not change
  if (typeof x === 'number') return Buffer.from(`i${x}e`); if (typeof x === 'string') x = Buffer.from(x);
  if (x instanceof Uint8Array) return Buffer.concat([Buffer.from(x.length + ':'), x]);
  if (Array.isArray(x)) return Buffer.concat([Buffer.from('l'), ...x.map(enc), Buffer.from('e')]);
  return Buffer.concat([Buffer.from('d'), ...Object.keys(x).filter(k => x[k] !== undefined).sort().flatMap(k => [enc(k), enc(x[k])]), Buffer.from('e')]);
}
export function dec(b) {
  let i = 0; const until = c => { const j = b.indexOf(c, i); if (j < 0) throw 0; const s = b.toString('latin1', i, j); i = j + 1; return s; };
  const one = depth => {
    if (depth > 12 || i >= b.length) throw 0; const c = b[i];
    if (c === 0x69) { i++; const s = until('e'); if (!/^-?\d+$/.test(s)) throw 0; return Number(s); }
    if (c === 0x6c) { i++; const l = []; while (b[i] !== 0x65) l.push(one(depth + 1)); i++; return l; }
    if (c === 0x64) { i++; const d = Object.create(null); while (b[i] !== 0x65) { const k = one(depth + 1); if (!Buffer.isBuffer(k)) throw 0; const from = i; d[k.toString('latin1')] = one(depth + 1); if (k.length === 1 && k[0] === 0x76) d.rawv = b.subarray(from, i); } i++; return d; }
    const n = until(':'); if (!/^\d{1,5}$/.test(n) || i + +n > b.length) throw 0; i += +n; return b.subarray(i - +n, i);
  };
  return one(0);
}

// ---- signed notes ----
const b64u = b => Buffer.from(b).toString('base64url');
export const newKey = () => { const j = generateKeyPairSync('ed25519').privateKey.export({ format: 'jwk' }); return { pub: Buffer.from(j.x, 'base64url'), secret: Buffer.from(j.d, 'base64url') }; };
const priv = k => createPrivateKey({ key: { kty: 'OKP', crv: 'Ed25519', x: b64u(k.pub), d: b64u(k.secret) }, format: 'jwk' }), pubk = p => createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: b64u(p) }, format: 'jwk' });
const signed = (salt, seq, v) => Buffer.concat([Buffer.from(salt ? `4:salt${Buffer.byteLength(salt)}:${salt}` : ''), Buffer.from(`3:seqi${seq}e1:v`), v]);
export const address = (pub, salt = '') => createHash('sha1').update(pub).update(salt).digest();
export const checkNote = (pub, salt, n) => { try { return Number.isSafeInteger(n.seq) && n.sig?.length === 64 && n.v.length <= 1000 && edVerify(null, signed(salt, n.seq, n.v), pubk(pub), n.sig); } catch { return false; } };
export function note(key, salt, seq, value) { const v = enc(value); if (v.length > 1000) throw new Error('A note can be 1000 bytes at most'); return { k: key.pub, salt, seq, v, sig: edSign(null, signed(salt, seq, v), priv(key)) }; }

// ---- finding computers and talking to them ----
const far = (a, b) => { for (let i = 0; i < 20; i++) if (a[i] !== b[i]) return a[i] - b[i]; return 0; }, xor = (a, b) => Buffer.from(a.map((x, i) => x ^ b[i]));
const outside = ip => { const [a, b] = ip.split('.').map(Number); return !(a === 0 || a === 10 || a === 127 || a >= 224 || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b < 128)); };
export class Mainline {
  constructor({ start = [['router.bittorrent.com', 6881], ['dht.transmissionbt.com', 6881], ['router.utorrent.com', 6881], ['dht.libtorrent.org', 25401]], local = false, patience = 2500, friends = [] } = {}) { Object.assign(this, { start, local, patience, friends, id: randomBytes(20), open: new Map(), known: new Map(), n: 0, sent: 0, met: new Set(), votes: new Map() }); }
  async join() {
    this.s = dgram.createSocket('udp4'); this.s.on('message', (m, from) => { try { this.hear(m, from); } catch {} }); this.s.on('error', () => {});
    await new Promise((ok, no) => { this.s.once('error', no); this.s.bind(0, this.local ? '127.0.0.1' : undefined, ok); });
    const at = (await Promise.all(this.start.map(async ([h, port]) => { try { return { ip: this.local ? h : (await lookup(h, 4)).address, port }; } catch { return null; } }))).filter(Boolean).concat(this.friends); // friends: computers met before, so the well-known front doors are not essential
    this.gates = at; await this.near(this.id, null, at); return this.known.size;
  }
  friendsNow(n = 60) { return [...this.known.values()].slice(-n).map(({ ip, port }) => ({ ip, port })); }
  // Anything can arrive from strangers, so every field is looked at before it is used.
  hear(m, from) { const d = dec(m); if (Buffer.isBuffer(d.ip) && d.ip.length >= 4) { const me = [...d.ip.subarray(0, 4)].join('.'); this.votes.set(me, (this.votes.get(me) || 0) + 1); } if (!Buffer.isBuffer(d.t)) return; const t = d.t.toString('hex'), w = this.open.get(t); if (!w || w.at !== from.address + ':' + from.port) return; this.open.delete(t); clearTimeout(w.timer); const r = d.r, b = x => Buffer.isBuffer(x) ? x : undefined; w.done(b(d.y)?.[0] === 0x72 && b(r?.id)?.length === 20 ? { id: r.id, nodes: b(r.nodes), token: b(r.token), k: b(r.k), sig: b(r.sig), rawv: b(r.rawv), seq: Number.isSafeInteger(r.seq) ? r.seq : undefined } : null, d); }
  // The outside address of this line, as the other computers see it. Many of them mention it in their answers.
  seenAs() { const l = [...this.votes].sort((a, b) => b[1] - a[1])[0]; return l && l[1] >= 3 && (this.local || outside(l[0])) ? l[0] : null; }
  leave() { try { this.s.close(); } catch {} }
  ask(n, q, a) { return new Promise(done => { const t = Buffer.alloc(4); t.writeUInt32BE(++this.n); const at = n.ip + ':' + n.port, timer = setTimeout(() => { this.open.delete(t.toString('hex')); done(null); }, this.patience); this.open.set(t.toString('hex'), { at, done, timer }); this.sent++; this.s.send(enc({ a: { id: this.id, ...a }, q, ro: 1, t, y: 'q' }), n.port, n.ip, e => { if (e) { clearTimeout(timer); this.open.delete(t.toString('hex')); done(null); } }); }); }
  // Walks from computer to computer, each time closer to the target. "seen" is told every answer on the way and can say "enough".
  async near(target, seen, first) {
    const all = new Map(), add = n => { const at = n.ip + ':' + n.port; if (!all.has(at)) all.set(at, { ...n, d: n.id ? xor(n.id, target) : null, st: 0 }); };
    if (first) first.forEach(add); else { [...this.known.values()].map(n => ({ n, d: xor(n.id, target) })).sort((a, b) => far(a.d, b.d)).slice(0, 24).forEach(x => add(x.n)); if (all.size < 8) this.gates.forEach(add); }
    const line = () => [...all.values()].filter(n => n.d && n.st !== 3).sort((a, b) => far(a.d, b.d));
    let busy = 0, stop = false; await new Promise(done => {
      const go = () => {
        if (stop) return;
        const l = line(), top = l.slice(0, 16), next = [...all.values()].filter(n => !n.d && !n.st).concat(top.filter(n => !n.st));
        while (busy < 10 && next.length) { const n = next.shift(); n.st = 1; busy++; this.ask(n, seen ? 'get' : 'find_node', { target }).then(r => { busy--; if (!r) n.st = 3; else { n.st = 2; n.id = Buffer.from(r.id); n.d = xor(n.id, target); n.token = r.token; this.known.set(n.ip + ':' + n.port, { ip: n.ip, port: n.port, id: n.id }); this.met.add(n.ip); if (this.known.size > 3000) this.known.delete(this.known.keys().next().value); if (r.nodes?.length % 26 === 0) for (let i = 0; i < r.nodes.length; i += 26) { const ip = [...r.nodes.subarray(i + 20, i + 24)].join('.'), port = r.nodes.readUInt16BE(i + 24); if (port && (this.local || outside(ip))) add({ id: Buffer.from(r.nodes.subarray(i, i + 20)), ip, port }); } if (!stop && seen?.(r, n)) { stop = true; done(); } } go(); }); }
        if (!busy) done();
      }; go();
    });
    return line().filter(n => n.st === 2).slice(0, 16);
  }
  // Fetches a signed note. Only a note with the owner's signature counts; the newest wins.
  async get(pub, salt, enough = Infinity) { let best = null, copies = 0; const holders = []; const at = await this.near(address(pub, salt), (r, n) => { if (!r.rawv || !r.k || !pub.equals(r.k)) return; const x = { k: pub, salt, seq: r.seq, v: Buffer.from(r.rawv), sig: Buffer.from(r.sig || '') }; if (!checkNote(pub, salt, x)) return; copies++; holders.push(n.ip); if (!best || x.seq > best.seq) best = x; return copies >= enough; }); return { note: best, copies, at, holders }; }
  // Leaves a signed note with the computers closest to its address.
  async put(x) { const { at } = await this.get(x.k, x.salt), r = await Promise.all(at.filter(n => n.token).map(n => this.ask(n, 'put', { k: x.k, salt: x.salt || undefined, seq: x.seq, sig: x.sig, token: n.token, v: { ready: x.v } }))); return r.filter(Boolean).length; }
}
