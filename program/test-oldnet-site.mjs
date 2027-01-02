// One whole website on the old network, once, started by hand. "put" cuts the locked bje66.com into small notes, signs them with a throw-away key and
// leaves them with strangers' computers. "get", on another machine, knows only the public key. It proves what fits there; it is not how sites are served.
import { appendFileSync } from 'node:fs'; import { createHash, randomBytes } from 'node:crypto';
import './rs.js'; import './engine.js'; import { Mainline, newKey, note, dec } from './mainline.mjs';
const { RS, AIN } = globalThis, SLICE = 960, RAW = 'https://raw.githubusercontent.com/saffricon-code/', [what, arg] = process.argv.slice(2), host = 'bje66.com', sha = b => createHash('sha256').update(b).digest('hex').slice(0, 16), t0 = Date.now(), took = () => Math.round((Date.now() - t0) / 1000) + ' s';
const js = async u => { const r = await fetch(u); return r.ok ? r.json() : null; }, site = (await js(RAW + 'scatternet66/main/net.json')).ai.find(a => a.host === host).whole;
const net = new Mainline(); console.log('first computers met:', await net.join()); let up = 0, down = 0; const send = net.s.send.bind(net.s); net.s.send = (b, ...a) => { up += b.length + 28; return send(b, ...a); }; net.s.on('message', m => { down += m.length + 28; });
const salt = (slot, p) => `site.${slot}.${p}`, pool = async (l, n, f) => { let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < l.length) await f(l[i++]); })); }, mb = n => (n / 1e6).toFixed(1) + ' MB';
const holders = new Map(); const keep = (slot, ip) => (holders.get(slot) || holders.set(slot, new Set()).get(slot)).add(ip); const ask = net.ask.bind(net); let now = 0;

if (what === 'put') {
  const pile = RS.pile(); for (const r of ['Aiinnernet-', 'bje66-', 'ppuindex']) { const b = RAW + r + '/main/nomad/', ix = await js(b + 'index.json'); for (const f of ix?.pieces || []) if (f.startsWith(site.id + '.')) { const j = await js(b + 'pieces/' + f); if (await RS.check(j)) pile.add(j, r); } }
  const blob = RS.whole(pile.best()), k = Math.ceil(blob.length / SLICE), n = Math.min(255, Math.ceil(k * 1.5)), key = newKey(), cut = RS.cut(blob, n, k); console.log(`${host}: ${blob.length} locked bytes, ${n} notes of at most 1 KB, any ${k} rebuild it`);
  net.ask = async (x, q, a) => { const r = await ask(x, q, a); if (q === 'put' && r) keep(now, x.ip); return r; };
  const round = async (slot, ps) => { now = slot; const c = []; await pool(ps, 8, async p => { const h = Buffer.alloc(12); h[0] = 66; h[1] = 2; h[2] = k; h[3] = n; h[4] = p; h.writeUInt32BE(blob.length, 5); const x = note(key, salt(slot, p), Math.floor(Date.now() / 1000), Buffer.concat([h, cut[p]])); let g = await net.put(x); if (g < 4) g = Math.max(g, await net.put(x)); c.push(g); }); return c.sort((a, b) => a - b); };
  const c = await round(1, cut.map((_, p) => p)); console.log(`left with ${holders.get(1).size} different computers in ${took()}. Takers per note: fewest ${c[0]}, middle ${c[c.length >> 1]}, most ${c.at(-1)}. Sent ${mb(up)}, received ${mb(down)}, ${net.sent} messages`);
  const c2 = await round(2, cut.map((_, p) => p).slice(0, 24)), same = [...holders.get(2)].filter(x => holders.get(1).has(x)).length; console.log(`the next turn of the clock, tried with 24 notes: ${holders.get(2).size} computers, of which ${same} were also in the first group. Fewest takers ${c2[0]}`);
  console.log('fingerprint', sha(blob)); appendFileSync(process.env.GITHUB_OUTPUT || '/dev/null', `key=${key.pub.toString('hex')}\nmark=${sha(blob)}\n`);
} else {
  const [hex, mark] = arg.split(':'), pub = Buffer.from(hex, 'hex'), got = new Map(), who = new Set(); let k = 0, n = 255, len = 0, asked = 0;
  const take = async p => { if (k && got.size >= k || p >= n) return; asked++; const r = await net.get(pub, salt(1, p), 1); r.holders.forEach(x => who.add(x)); let v; try { v = r.note && dec(r.note.v); } catch {} if (!Buffer.isBuffer(v) || v[0] !== 66 || v[4] !== p) return; k = v[2]; n = v[3]; len = v.readUInt32BE(5); got.set(p, v.subarray(12)); };
  await take(0); await take(1); await pool(Array.from({ length: 253 }, (_, i) => i + 2), 24, take); if (!k || got.size < k) { console.log(`only ${got.size} of ${k} notes found`); process.exit(1); }
  const blob = RS.join([...got].slice(0, k), k, len).slice(); console.log(`asked for ${asked} notes, found ${got.size}, on ${who.size} different computers, in ${took()}. Sent ${mb(up)}, received ${mb(down)}`); console.log('the same as what was sent:', sha(blob) === mark);
  const s = await AIN.unseal({ iv: AIN.b64(blob.subarray(0, 12)), body: blob.subarray(12) }, site.code), live = Buffer.from(await (await fetch(`https://${host}/`)).arrayBuffer()), mine = Buffer.from(s.files.get('index.html').bytes); console.log(`opened: ${s.files.size} files. Front page ${mine.length} bytes, the same as the live site: ${live.equals(mine)}`); if (sha(blob) !== mark) process.exit(1);
}
net.leave(); process.exit(0);
