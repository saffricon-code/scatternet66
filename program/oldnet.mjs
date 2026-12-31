// What we keep on the old network (BitTorrent's distributed hash table): a signed map, and the locked text of every public site.
//   The ring holds whole websites. The old network can only hold tiny notes, so it carries the map: where the pieces are now and which public sites there are.
//   The owner signs the map, so nobody else can send you to a false place. The owner's public address is all you need to find everything again.
// Every pack is cut into slices of at most 960 bytes, any k of n rebuild it, and slice p has a new address every hour:
//   SHA-1(owner's public key + pack id + p + hour). Old addresses fade by themselves, because the network forgets a note after about two hours.
import { createHash } from 'node:crypto';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, resolve, sep, join } from 'node:path';
import './rs.js'; import './engine.js';
import { Mainline, note, dec } from './mainline.mjs';
import { load, swap } from './store.mjs';
const { RS, AIN } = globalThis, HOUR = 36e5, SLICE = 960;
export const hourOf = t => Math.floor(t / HOUR), saltOf = (id, p, hour) => `${id}.${p}.${hour}`, MAP = createHash('sha256').update('scatternet66 map').digest('hex').slice(0, 32);
export const spread = len => { const k = Math.max(1, Math.ceil(len / SLICE)); return { k, n: k + Math.max(2, Math.ceil(k / 2)) }; };
const pipe = async (b, t) => new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(t)).arrayBuffer()), zip = x => pipe(JSON.stringify(x), new CompressionStream('gzip')), unzip = async b => JSON.parse(new TextDecoder().decode(await pipe(b, new DecompressionStream('gzip'))));

export async function scatter(net, key, id, blob, now = Date.now()) {
  const { k, n } = spread(blob.length), hour = hourOf(now), seq = Math.floor(now / 1000), copies = []; if (n > 40) throw new Error('Too large for the old network');
  const cut = RS.cut(blob, n, k).map((b, p) => { const h = Buffer.alloc(12); h[0] = 66; h[1] = 1; h[2] = k; h[3] = n; h[4] = p; h.writeUInt32BE(blob.length, 5); return note(key, saltOf(id, p, hour), seq, Buffer.concat([h, b])); });
  for (let i = 0; i < cut.length; i += 4) copies.push(...await Promise.all(cut.slice(i, i + 4).map(x => net.put(x))));
  for (const [i, c] of copies.entries()) if (c < 4) copies[i] = Math.max(c, await net.put(cut[i])); // a slice that found too few takers is offered once more
  return { k, n, copies };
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
// ---- the signed map. sites: [{ host, name, id, key, code }] ----
export const makeMap = ({ page, at, sites }, now = Date.now()) => zip({ v: 1, t: now, page, at, sites: sites.map(s => ({ s: s.host, n: s.name, ...(s.id ? { w: [s.id, s.key] } : {}), ...(s.code ? { c: s.code } : {}) })) });
const PLACE = /^https:\/\/|^http:\/\/\d+\.\d+\.\d+\.\d+[:/]/; // a bare number address has no certificate, but the pieces are locked and checked anyway
export async function readMap(net, pub, now) { const r = await gather(net, pub, MAP, now); if (!r) return null; const m = await unzip(r.blob); if (m.v !== 1 || !Array.isArray(m.at) || !Array.isArray(m.sites)) return null; m.at = m.at.filter(u => typeof u === 'string' && PLACE.test(u)); return { ...m, holders: r.holders }; }
export const netOf = (data, options = {}) => { const file = join(data, 'friends.json'), net = new Mainline({ friends: load(file, []), ...options }); net.keep = () => { try { swap(file, JSON.stringify(net.friendsNow())); } catch {} }; return net; };
// One round: the map, and the text of every public site.
export async function round(net, key, { page, at, sites, blob }, now = Date.now()) { const m = await makeMap({ page, at, sites }, now), r = await scatter(net, key, MAP, m, now); let n = 0, least = Math.min(...r.copies); const map = r.copies.join(', '); for (const s of sites) if (s.id) try { const b = await blob(s.id); if (!b || spread(b.length).n > 40) continue; const x = await scatter(net, key, s.id, b, now); least = Math.min(least, ...x.copies); n++; } catch {} return `the map and the texts of ${n} sites are with ${net.met.size} strangers' computers, at least ${least} copies of each slice (map: ${map})`; }

// ---- getting things back ----
const js = async u => { try { const r = await fetch(u, { signal: AbortSignal.timeout(30000) }); return r.ok ? await r.json() : null; } catch { return null; } };
export async function pieces(at, id) { const pile = RS.pile(); await Promise.all(at.map(async base => { const ix = await js(`${base}index.json?id=${id}`); await Promise.all((ix?.pieces || []).filter(f => String(f).startsWith(id + '.')).slice(0, 20).map(async f => { const j = await js(`${base}pieces/${f}`); if (j?.id === id && await RS.check(j)) pile.add(j, base); })); })); const s = pile.best(); return s && s.got.size >= s.k ? s : null; }
export async function words(blob, id, key) { const k = await crypto.subtle.importKey('raw', RS.unb64(key), 'AES-GCM', false, ['decrypt']); return unzip(new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: blob.subarray(0, 12), additionalData: new TextEncoder().encode(id) }, k, blob.subarray(12)))); }
export async function whole(at, code) { const { id } = await AIN.derive(code), s = await pieces(at, id); if (!s) return null; const b = RS.whole(s); return { site: await AIN.unseal({ iv: AIN.b64(b.subarray(0, 12)), body: b.subarray(12) }, code), from: new Set([...s.at.values()].flat()).size }; }
export function saveSite(site, folder) { const root = resolve(folder); let n = 0; for (const [p, f] of site.files) { const to = resolve(root, p); if (!to.startsWith(root + sep)) continue; mkdirSync(dirname(to), { recursive: true }); writeFileSync(to, f.bytes); n++; } return n; }
