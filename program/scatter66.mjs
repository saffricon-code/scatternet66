#!/usr/bin/env node
// Scatternet66, the program. It needs Node 20 or newer and nothing else.
//   node scatter66.mjs start                  the hosting platform on this device: hosting desk, own store of pieces, and the old network
//   node scatter66.mjs scatter                one round on the old network: the signed map and the text of every public site
//   node scatter66.mjs map PUBLIC             fetch the map from the old network alone and show it
//   node scatter66.mjs restore SITE PUBLIC    find a site through the map and put the whole site back in a folder
//   node scatter66.mjs read SITE PUBLIC       read a site's text from the old network alone, even if every place is gone
//
// How a scatter rides on another scatter:
//   The big scatter holds whole websites in pieces at a few places. The old network can only hold tiny notes, so it carries the map:
//   which places hold the pieces now, and which public sites there are. The owner signs the map, so nobody else can send you to a false place.
//   All you need to find everything again is the owner's public address.
//
// On the old network every pack is cut into slices of at most 960 bytes, any k of n rebuild it, and slice p has a new address every hour:
//   SHA-1(owner's public key + pack id + p + hour). Old addresses fade by themselves, because the network forgets a note after about two hours.
import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync, unlinkSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { randomBytes, createHash } from 'node:crypto';
import { dirname, join, resolve, sep } from 'node:path';
import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';
import './rs.js'; import './engine.js'; import './hosting.js';
import { Mainline, newKey, note, dec } from './mainline.mjs';
const { RS, AIN, HOST } = globalThis, HOUR = 36e5, SLICE = 960, here = dirname(fileURLToPath(import.meta.url));
export const hourOf = t => Math.floor(t / HOUR), saltOf = (id, p, hour) => `${id}.${p}.${hour}`, MAP = createHash('sha256').update('scatternet66 map').digest('hex').slice(0, 32);
export const spread = len => { const k = Math.max(1, Math.ceil(len / SLICE)); return { k, n: k + Math.max(2, Math.ceil(k / 2)) }; };
const pipe = async (b, t) => new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(t)).arrayBuffer()), zip = x => pipe(JSON.stringify(x), new CompressionStream('gzip')), unzip = async b => JSON.parse(new TextDecoder().decode(await pipe(b, new DecompressionStream('gzip'))));

// ---- the old network ----
export async function scatter(net, key, id, blob, now = Date.now()) {
  const { k, n } = spread(blob.length), hour = hourOf(now), seq = Math.floor(now / 1000), copies = []; if (n > 40) throw new Error('Too large for the old network');
  const cut = RS.cut(blob, n, k).map((b, p) => { const h = Buffer.alloc(12); h[0] = 66; h[1] = 1; h[2] = k; h[3] = n; h[4] = p; h.writeUInt32BE(blob.length, 5); return note(key, saltOf(id, p, hour), seq, Buffer.concat([h, b])); });
  for (let i = 0; i < cut.length; i += 4) copies.push(...await Promise.all(cut.slice(i, i + 4).map(x => net.put(x)))); return { k, n, copies };
}
export async function gather(net, pub, id, now = Date.now()) {
  const hour = hourOf(now), holders = new Set();
  for (const h of [hour, hour - 1, hour - 2, hour + 1]) {
    const got = new Map(); let k = 0, n = 3, len = 0;
    const take = async p => { const r = await net.get(pub, saltOf(id, p, h), 2); r.holders.forEach(x => holders.add(x)); let v; try { v = r.note && dec(r.note.v); } catch {} if (!Buffer.isBuffer(v) || v[0] !== 66 || v[1] !== 1 || v[4] !== p || !v[2] || v[3] < v[2]) return; k = v[2]; n = v[3]; len = v.readUInt32BE(5); got.set(p, new Uint8Array(v.subarray(12))); };
    await Promise.all([0, 1, 2].map(take)); if (!k) continue; for (let p = 3; p < n && got.size < k; p += 4) await Promise.all([0, 1, 2, 3].map(i => p + i).filter(x => x < n).map(take));
    if (got.size >= k) return { blob: RS.join([...got], k, len).slice(), k, n, found: got.size, holders: holders.size };
  }
  return null;
}
// ---- the signed map ----
export const makeMap = (list, open, now = Date.now()) => zip({ v: 1, t: now, page: 'https://scatternet66.com/', at: [...list.places.map(p => p.at), 'https://scatternet66.saffricon.workers.dev/nomad/', 'https://scatternet66.saffricon.workers.dev/host/'], sites: [...list.ai.map(s => ({ s: s.host, n: s.name, w: [s.id, s.key], ...(s.whole ? { c: s.whole.code } : {}) })), ...open.map(s => ({ s: s.name, n: s.title, c: s.code, ...(s.words ? { w: [s.words.id, s.words.key] } : {}) }))] });
export async function readMap(net, pub, now) { const r = await gather(net, pub, MAP, now); if (!r) return null; const m = await unzip(r.blob); if (m.v !== 1 || !Array.isArray(m.at) || !Array.isArray(m.sites)) return null; m.at = m.at.filter(u => typeof u === 'string' && /^https:\/\/|^http:\/\/127\.0\.0\.1[:/]/.test(u)); return { ...m, holders: r.holders }; }
// ---- the big scatter ----
const js = async u => { try { const r = await fetch(u, { signal: AbortSignal.timeout(30000) }); return r.ok ? await r.json() : null; } catch { return null; } };
export async function pieces(at, id) { const pile = RS.pile(); await Promise.all(at.map(async base => { const ix = await js(`${base}index.json?id=${id}`); await Promise.all((ix?.pieces || []).filter(f => String(f).startsWith(id + '.')).slice(0, 20).map(async f => { const j = await js(`${base}pieces/${f}`); if (j?.id === id && await RS.check(j)) pile.add(j, base); })); })); const s = pile.best(); return s && s.got.size >= s.k ? s : null; }
export async function words(blob, id, key) { const k = await crypto.subtle.importKey('raw', RS.unb64(key), 'AES-GCM', false, ['decrypt']); return unzip(new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: blob.subarray(0, 12), additionalData: new TextEncoder().encode(id) }, k, blob.subarray(12)))); }
export async function whole(at, code) { const { id } = await AIN.derive(code), s = await pieces(at, id); if (!s) return null; const b = RS.whole(s); return { site: await AIN.unseal({ iv: AIN.b64(b.subarray(0, 12)), body: b.subarray(12) }, code), from: new Set([...s.at.values()].flat()).size }; }
export function saveSite(site, folder) { const root = resolve(folder); let n = 0; for (const [p, f] of site.files) { const to = resolve(root, p); if (!to.startsWith(root + sep)) continue; mkdirSync(dirname(to), { recursive: true }); writeFileSync(to, f.bytes); n++; } return n; }

// ---- the platform's own store: plain files in one folder ----
export function shelf(folder) {
  mkdirSync(folder, { recursive: true }); const file = k => join(folder, encodeURIComponent(k)), side = join(folder, '.notes.json'); let notes = {}; try { notes = JSON.parse(readFileSync(side, 'utf8')); } catch {} const save = () => writeFileSync(side, JSON.stringify(notes));
  return { get: async (k, type) => { try { const b = readFileSync(file(k)); return type ? b : b.toString('utf8'); } catch { return null; } }, put: async (k, v, m) => { writeFileSync(file(k), typeof v === 'string' ? v : Buffer.from(await new Response(v).arrayBuffer())); if (m) { notes[k] = m; save(); } }, del: async k => { try { unlinkSync(file(k)); } catch {} if (notes[k]) { delete notes[k]; save(); } }, list: async p => readdirSync(folder).filter(f => !f.startsWith('.')).map(decodeURIComponent).filter(k => k.startsWith(p)).map(name => ({ name, metadata: notes[name] })) };
}
export function platform({ data, port = 6600, lan = false, desk, opener }) {
  const db = shelf(join(data, 'store')), token = randomBytes(24).toString('base64url'), mirror = join(data, 'pieces'); mkdirSync(mirror, { recursive: true });
  const okHost = h => { const n = String(h || '').replace(/:\d+$/, ''); return n === 'localhost' || n === '127.0.0.1' || (lan && /^\d+\.\d+\.\d+\.\d+$/.test(n)); };
  const server = createServer(async (q, a) => {
    const send = (status, body, type = 'text/plain; charset=utf-8', more = {}) => { a.writeHead(status, { 'content-type': type, 'x-content-type-options': 'nosniff', ...more }); a.end(body); };
    try {
      if (!okHost(q.headers.host)) return send(403, 'Not here'); const mine = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(q.socket.remoteAddress), base = `http://${q.headers.host}/`, u = new URL(q.url, base), p = u.pathname;
      // The desk works only on this device itself, and only from the page this program made. Others on the Wi-Fi can open sites, not change them.
      if (p === '/') return mine ? send(200, desk(token, base), 'text/html; charset=utf-8', { 'x-frame-options': 'DENY' }) : send(200, 'Scatternet66 is running here.');
      if (/^\/(host|desk|s)\//.test(p)) {
        let size = 0; const parts = []; for await (const c of q) { if ((size += c.length) > 15e6) return send(413, 'Too large'); parts.push(c); } const trusted = mine && q.headers['x-desk-local'] === token; if (p.startsWith('/desk/') && !trusted) return send(401, '{"error":"The desk works only on the device that runs the program."}', 'application/json');
        const r = await HOST.handle(new Request(u, { method: q.method, headers: { 'x-size': q.headers['x-size'] || '0' }, body: ['GET', 'HEAD', 'OPTIONS', 'DELETE'].includes(q.method) ? undefined : Buffer.concat(parts) }), db, { trusted, home: base }); if (r) { a.writeHead(r.status, Object.fromEntries(r.headers)); return a.end(Buffer.from(await r.arrayBuffer())); }
      }
      if (q.method !== 'GET') return send(404, 'Not found'); const cors = { 'access-control-allow-origin': '*', 'cache-control': 'no-store' };
      if (p === '/nomad/index.json') return send(200, JSON.stringify({ place: 'My own device', pieces: readdirSync(mirror).filter(f => /^[0-9a-f]{32}\.\d+\.json$/.test(f)).sort() }), 'application/json', cors); const m = p.match(/^\/nomad\/pieces\/([0-9a-f]{32}\.\d{1,2}\.json)$/); if (m) return existsSync(join(mirror, m[1])) ? send(200, readFileSync(join(mirror, m[1])), 'application/json', cors) : send(404, 'Not found');
      if (p === '/open' || HOST.NAME.test(p.replace(/^\/|\/$/g, ''))) return send(200, opener(base), 'text/html; charset=utf-8'); send(404, 'Not found');
    } catch (e) { try { send(500, 'Something went wrong'); } catch {} }
  });
  // Keeps a full set of the sealed pieces of every public site on this device.
  async function keepCopies(list, open) { let n = 0; const want = [...list.ai.flatMap(s => [s.id, ...(s.whole ? [s.whole.id] : [])]).map(id => [id, list.places.map(p => p.at).concat('https://scatternet66.saffricon.workers.dev/nomad/')]), ...open.flatMap(s => [s.id, s.words?.id].filter(Boolean)).map(id => [id, ['https://scatternet66.saffricon.workers.dev/host/']])]; for (const [id, at] of want) { const s = await pieces(at, id); if (!s) continue; const one = [...s.got.values()][0], held = join(mirror, `${id}.0.json`); if (existsSync(held)) try { if (RS.group(JSON.parse(readFileSync(held, 'utf8'))) === s.g) { n++; continue; } } catch {} const c = RS.cut(RS.whole(s), s.n, s.k); for (let p = 0; p < s.n; p++) writeFileSync(join(mirror, `${id}.${p}.json`), JSON.stringify({ ...one, p, b: RS.b64(c[p]) })); n++; } return { kept: n, of: want.length }; }
  return { db, token, keepCopies, listen: () => new Promise((ok, no) => { server.once('error', no); server.listen(port, lan ? '0.0.0.0' : '127.0.0.1', () => ok(server.address().port)); }), close: () => new Promise(r => { server.closeAllConnections?.(); server.close(r); }) };
}

// ---- the commands ----
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2), flag = f => args.includes(f) && !!args.splice(args.indexOf(f), 1), lan = flag('--wifi'), [cmd, site, given, folder] = args, data = process.env.SCATTER66_DATA || join(here, 'my-data'), KEY = join(data, 'owner-key.json'), FRIENDS = join(data, 'friends.json'), load = (f, or) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return or; } }; mkdirSync(data, { recursive: true });
  const LIST = 'https://raw.githubusercontent.com/saffricon-code/scatternet66/main/net.json', clock = () => new Date().toTimeString().slice(0, 5);
  const lists = async () => { const l = await js(LIST) || load(join(data, 'list.json')); if (!l) throw new Error('No connection, and no list from an earlier time.'); writeFileSync(join(data, 'list.json'), JSON.stringify(l)); return [l, (await js('https://scatternet66.saffricon.workers.dev/host/open.json'))?.sites || []]; };
  const join66 = async () => { const net = new Mainline({ friends: load(FRIENDS, []) }), n = await net.join(); if (!n) { net.leave(); throw new Error('The old network did not answer. This connection may block it.'); } return net; }, leave = net => { writeFileSync(FRIENDS, JSON.stringify(net.friendsNow())); net.leave(); };
  const owner = () => { if (!existsSync(KEY)) { const k = newKey(); writeFileSync(KEY, JSON.stringify({ note: 'Private. Never share this file.', pub: k.pub.toString('hex'), secret: k.secret.toString('hex') }), { mode: 0o600 }); } const j = load(KEY); return { pub: Buffer.from(j.pub, 'hex'), secret: Buffer.from(j.secret, 'hex'), show: j.pub }; };
  async function round() {
    const key = owner(), [list, open] = await lists(), net = await join66(); try { const m = await makeMap(list, open), r = await scatter(net, key, MAP, m); console.log(`Map: ${m.length} bytes in ${r.n} slices, any ${r.k} rebuild it, copies per slice: ${r.copies.join(', ')}`);
      for (const s of [...list.ai.map(s => ({ name: s.host, id: s.id, at: list.places.map(p => p.at).concat('https://scatternet66.saffricon.workers.dev/nomad/') })), ...open.filter(s => s.words).map(s => ({ name: s.name, id: s.words.id, at: ['https://scatternet66.saffricon.workers.dev/host/'] }))]) { const x = await pieces(s.at, s.id); if (!x) { console.log(`${s.name}: too few pieces answered`); continue; } const b = RS.whole(x); if (spread(b.length).n > 40) { console.log(`${s.name}: its text is too long for the old network`); continue; } const r = await scatter(net, key, s.id, b); console.log(`${s.name}: ${b.length} locked bytes in ${r.n} slices, copies per slice: ${r.copies.join(', ')}`); }
      console.log(`Spoke to ${net.met.size} computers. Your public address (not secret): ${key.show}`); } finally { leave(net); }
  }
  const pubOf = () => { const p = given || (existsSync(KEY) ? owner().show : ''); if (!/^[0-9a-f]{64}$/.test(p)) throw new Error('Give the owner’s public address: 64 letters and numbers.'); return Buffer.from(p, 'hex'); };
  try {
    if (cmd === 'start') {
      const page = f => readFileSync(join(here, f), 'utf8'), app = platform({ data, lan, port: Number(process.env.PORT) || 6600, desk: (token, base) => page('desk.html').replace('"@CFG@"', () => JSON.stringify({ api: '', home: base, token })), opener: base => page('opener.html').replace('"@PLACES@"', () => JSON.stringify({ list: [{ name: 'This device', at: [base + 'nomad/', base + 'host/'] }, ...(load(join(data, 'list.json'))?.places || []).map(p => ({ name: p.name, at: [p.at] })), { name: 'Cloudflare', at: ['https://scatternet66.saffricon.workers.dev/nomad/', 'https://scatternet66.saffricon.workers.dev/host/'] }], names: base + 's/', home: base + 'open', note: 'This device is one of the places.' })) });
      const port = await app.listen(); console.log(`The hosting platform is running.\nOpen this on this device: http://localhost:${port}/`); if (lan) for (const l of Object.values(networkInterfaces()).flat()) if (l.family === 'IPv4' && !l.internal) console.log(`Others on your Wi-Fi can open sites at: http://${l.address}:${port}/NAME`);
      for (;;) { try { const [l, o] = await lists(), k = await app.keepCopies(l, o); console.log(`${clock()} Sealed copies on this device: ${k.kept} of ${k.of}.`); await HOST.tidy(app.db); } catch (e) { console.log(clock(), e.message); } try { await round(); } catch (e) { console.log(clock(), 'Old network skipped this hour:', e.message); } const now = Date.now(); await new Promise(r => setTimeout(r, HOUR - now % HOUR + 6e4 + Math.random() * 24e4)); }
    } else if (cmd === 'scatter') await round();
    else if (cmd === 'map') { const net = await join66(), pub = Buffer.from(site || owner().show, 'hex'), t = Date.now(), m = await readMap(net, pub); leave(net); if (!m) throw new Error('No map found on the old network.'); console.log(`Map found on ${m.holders} strangers' computers in ${((Date.now() - t) / 1000).toFixed(1)} seconds, signed ${new Date(m.t).toISOString().slice(0, 16)}.`); console.log('Places:', m.at.map(u => new URL(u).host + new URL(u).pathname).join('\n        ')); console.log('Sites: ', m.sites.map(s => s.s + (s.c ? '' : ' (text only)')).join(', ')); }
    else if (cmd === 'restore' && site) { const net = await join66(), m = await readMap(net, pubOf()); leave(net); if (!m) throw new Error('No map found on the old network.'); const s = m.sites.find(x => x.s === site); if (!s) throw new Error('That site is not on the map.'); if (!s.c) throw new Error('Only the text of this site is kept. Use read.'); const r = await whole(m.at, s.c); if (!r) throw new Error('The map was found, but too few pieces answered. Use read for the text.'); const to = folder || site.replace(/[^\w.-]/g, '-'); console.log(`${site} is whole again: ${saveSite(r.site, to)} files in the folder "${to}", saved ${r.site.made.slice(0, 10)}. The map came from the old network, the pieces from ${r.from} places on it.`); }
    else if (cmd === 'read' && site) { const net = await join66(), pub = pubOf(), m = await readMap(net, pub), s = m?.sites.find(x => x.s === site), r = s?.w && await gather(net, pub, s.w[0]); leave(net); if (!r) throw new Error('Not found on the old network.'); const w = await words(r.blob, ...s.w); console.log(`${site}, saved ${w.made.slice(0, 10)}, from ${r.holders} strangers' computers and nothing else.\n`); for (const p of w.pages) console.log(`== ${p.t}\n${p.x.slice(0, process.env.SHORT ? 150 : 1e6)}\n`); }
    else console.log('Use: start, scatter, map, restore SITE PUBLIC, or read SITE PUBLIC');
  } catch (e) { console.log(e.message); process.exitCode = 1; }
  if (cmd !== 'start') process.exit();
}
