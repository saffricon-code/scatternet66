#!/usr/bin/env node
// Scatternet66 on the old network. Usage:
//   node oldnet.mjs scatter            fetch the sealed text packs from the usual places and scatter them on the old network
//   node oldnet.mjs keep               the same, again every hour, for as long as it runs
//   node oldnet.mjs read SITE [PUBLIC] put a site's text together from the old network alone
//
// The algorithm:
//   1. A sealed pack is cut into slices of at most 960 bytes, with a third or more to spare: any k of the n slices rebuild it.
//   2. Slice p has a new address every hour: SHA-1(owner's public key + pack id + p + hour). So every hour it lands on other computers.
//   3. Nothing is deleted. The network forgets a note by itself after about two hours, so old addresses fade away.
//   4. A reader works out this hour's addresses alone, checks the owner's signature on every slice, and rebuilds. If this hour isn't there yet, it looks back up to two hours.
// The computers that hold the slices can't read them: the packs are locked before they are cut.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import './rs.js';
import { Mainline, address, newKey, note, dec } from './mainline.mjs';
const { RS } = globalThis, HOUR = 36e5, SLICE = 960;
export const hourOf = t => Math.floor(t / HOUR), saltOf = (id, p, hour) => `${id}.${p}.${hour}`;
export const spread = len => { const k = Math.max(1, Math.ceil(len / SLICE)); return { k, n: k + Math.max(2, Math.ceil(k / 2)) }; };

export async function scatter(net, key, id, blob, now = Date.now()) {
  const { k, n } = spread(blob.length), hour = hourOf(now), seq = Math.floor(now / 1000), put = [];
  const cut = RS.cut(blob, n, k).map((b, p) => { const h = Buffer.alloc(12); h[0] = 66; h[1] = 1; h[2] = k; h[3] = n; h[4] = p; h.writeUInt32BE(blob.length, 5); return note(key, saltOf(id, p, hour), seq, Buffer.concat([h, b])); });
  for (let i = 0; i < cut.length; i += 4) put.push(...await Promise.all(cut.slice(i, i + 4).map(x => net.put(x))));
  return { k, n, copies: put };
}
export async function gather(net, pub, id, now = Date.now()) {
  const hour = hourOf(now), holders = new Set();
  for (const h of [hour, hour - 1, hour - 2, hour + 1]) {
    const got = new Map(); let k = 0, n = 3, len = 0;
    const take = async p => { const r = await net.get(pub, saltOf(id, p, h), 2); r.holders.forEach(x => holders.add(x)); let v; try { v = r.note && dec(r.note.v); } catch {} if (!Buffer.isBuffer(v) || v[0] !== 66 || v[1] !== 1 || v[4] !== p || !v[2] || v[3] < v[2]) return; k = v[2]; n = v[3]; len = v.readUInt32BE(5); got.set(p, new Uint8Array(v.subarray(12))); };
    await Promise.all([0, 1, 2].map(take)); if (!k) continue;
    for (let p = 3; p < n && got.size < k; p += 4) await Promise.all([0, 1, 2, 3].map(i => p + i).filter(x => x < n).map(take));
    if (got.size >= k) return { blob: RS.join([...got], k, len).slice(), k, n, found: got.size, hour: h, holders: holders.size };
  }
  return null;
}
export async function unlock(blob, id, key) {
  const k = await crypto.subtle.importKey('raw', RS.unb64(key), 'AES-GCM', false, ['decrypt']), z = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: blob.subarray(0, 12), additionalData: new TextEncoder().encode(id) }, k, blob.subarray(12));
  return JSON.parse(await new Response(new Blob([z]).stream().pipeThrough(new DecompressionStream('gzip'))).text());
}
// Rebuilds a sealed pack from the usual places. Needs no code and can't read it.
export async function sealed(list, id) {
  const pile = RS.pile(), js = async u => { try { const r = await fetch(u, { signal: AbortSignal.timeout(25000) }); return r.ok ? await r.json() : null; } catch { return null; } };
  await Promise.all([...list.places.map(p => p.at), 'https://scatternet66.saffricon.workers.dev/nomad/'].map(async at => { const ix = await js(at + 'index.json'); for (const f of ix?.pieces || []) if (f.startsWith(id + '.')) { const j = await js(at + 'pieces/' + f); if (j?.id === id && await RS.check(j)) pile.add(j, at); } }));
  const s = pile.best(); return s && s.got.size >= s.k ? RS.whole(s) : null;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const here = dirname(fileURLToPath(import.meta.url)), [, , cmd, site, given] = process.argv, KEY = process.env.OLDNET_KEY_FILE || join(here, 'owner-key.json');
  const LIST = 'https://raw.githubusercontent.com/saffricon-code/scatternet66/main/net.json', local = join(here, 'net.json');
  const getList = async () => { try { const r = await fetch(LIST, { signal: AbortSignal.timeout(20000) }); if (r.ok) { const t = await r.text(); JSON.parse(t); writeFileSync(local, t); } } catch {} return JSON.parse(readFileSync(local, 'utf8')); };
  const FRIENDS = join(here, 'friends.json'), connect = async () => { let friends = []; try { friends = JSON.parse(readFileSync(FRIENDS, 'utf8')); } catch {} const net = new Mainline({ friends }), n = await net.join(); if (!n) throw new Error('The old network did not answer. This connection may block it.'); console.log('Joined the old network. First computers met:', n); return net; };
  const round = async () => {
    if (!existsSync(KEY)) { const k = newKey(); writeFileSync(KEY, JSON.stringify({ note: 'Private. Never share this file.', pub: k.pub.toString('hex'), secret: k.secret.toString('hex') }), { mode: 0o600 }); }
    const j = JSON.parse(readFileSync(KEY, 'utf8')), key = { pub: Buffer.from(j.pub, 'hex'), secret: Buffer.from(j.secret, 'hex') }, list = await getList(), net = await connect(); console.log('Public address (not secret):', j.pub);
    for (const s of list.ai) { const b = await sealed(list, s.id); if (!b) { console.log(s.host + ': too few pieces answered'); continue; } const r = await scatter(net, key, s.id, b); console.log(`${s.host}: ${b.length} locked bytes, ${r.n} slices, any ${r.k} rebuild it. Copies taken by strangers' computers: ${r.copies.join(', ')}`); }
    console.log(`Spoke to ${net.met.size} computers with ${net.sent} small messages.`); writeFileSync(FRIENDS, JSON.stringify(net.friendsNow())); net.leave();
  };
  if (cmd === 'scatter') await round();
  else if (cmd === 'keep') for (;;) { await round().catch(e => console.log('Skipped this hour:', e.message)); const now = Date.now(); await new Promise(r => setTimeout(r, HOUR - now % HOUR + 6e4 + Math.random() * 24e4)); }
  else if (cmd === 'read' && site) {
    const list = existsSync(local) ? JSON.parse(readFileSync(local, 'utf8')) : await getList(), s = list.ai.find(x => x.host === site), pub = given || list.oldnet; if (!s || !pub) throw new Error('Unknown site, or no public address given');
    const net = await connect(), t0 = Date.now(), r = await gather(net, Buffer.from(pub, 'hex'), s.id); if (!r) { console.log('Not found on the old network.'); net.leave(); process.exit(1); }
    const w = await unlock(r.blob, s.id, s.key); console.log(`${s.host} is back together from the old network alone, in ${((Date.now() - t0) / 1000).toFixed(1)} seconds: ${r.found} slices found, ${r.k} needed, held by ${r.holders} computers.`); console.log(`Saved ${w.made.slice(0, 10)}. Pages: ${w.pages.map(p => p.p).join(', ')}`); console.log('Begins:', w.pages[0].x.slice(0, 160).replace(/\n/g, ' | ')); net.leave();
  } else console.log('Use: scatter, keep, or read SITE');
}
