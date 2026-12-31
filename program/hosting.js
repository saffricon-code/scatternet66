// The hosting platform. The same code runs in the Cloudflare helper and in the program on your own device.
// It stores locked pieces and a small record for each site. It never sees a code for a site that is "only with the code".
// Every change must be signed by a hosting desk that the owner has approved. The desk's private key never leaves the owner's phone.
globalThis.HOST = (() => {
  const te = new TextEncoder(), NAME = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/, HEX = /^[0-9a-f]{32}$/, FILE = /^([0-9a-f]{32})\.(\d{1,2})\.json$/, MOST = 14e6, SITES = 100, ALL = 6e8;
  const KEPT = new Set('host nomad oldnet program chat status mcp desk index www api admin help about claude scatternet66 open'.split(' '));
  const cors = { 'access-control-allow-origin': '*', 'cache-control': 'no-store' }, json = (x, status = 200) => new Response(JSON.stringify(x), { status, headers: { 'content-type': 'application/json', ...cors } }), no = (status, error) => json({ error }, status);
  const un = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)), hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
  const deskId = async pub => hex(await crypto.subtle.digest('SHA-256', un(pub))).slice(0, 12), read = async (db, k, or) => JSON.parse(await db.get(k) || 'null') ?? or;
  const line = (method, path, time, size, hash) => te.encode([method, path, time, size, hash].join('\n'));

  async function allowed(db, req, path, size, body) {
    const [who, time, sig] = (req.headers.get('x-desk') || '').split('.'); if (!sig || !(Math.abs(Date.now() - time) < 3e5)) return false;
    const desk = (await read(db, 'desk', [])).find(d => d.id === who); if (!desk) return false;
    try { const key = await crypto.subtle.importKey('raw', un(desk.pub), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']); return await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, un(sig), line(req.method, path, time, size, body ? hex(await crypto.subtle.digest('SHA-256', te.encode(body))) : '')); } catch { return false; }
  }
  const files = r => [[r.id, r.n], ...(r.words ? [[r.words.id, r.words.n]] : [])].flatMap(([id, n]) => Array.from({ length: n }, (_, p) => `${id}.${p}.json`));
  async function drop(db, r, keep = new Set()) { for (const f of files(r)) if (!keep.has(f)) await db.del('h:' + f); for (const id of [r.id, r.words?.id]) if (id && ![...keep].some(f => f.startsWith(id))) await db.del('hid:' + id); }
  function record(x) { // only what is expected goes in
    const w = x.words, s = (v, n) => String(v ?? '').slice(0, n), ok = Number.isInteger(x.n) && x.n > 1 && x.n <= 7 && Number.isInteger(x.k) && x.k > 0 && x.k <= x.n && HEX.test(x.id) && Number.isSafeInteger(x.t);
    if (!ok || (w && !(HEX.test(w.id) && w.id !== x.id && /^[A-Za-z0-9+/=]{40,48}$/.test(w.key) && w.n === 3))) return null;
    return { name: x.name, title: s(x.title, 60) || x.name, host: s(x.host, 100), id: x.id, n: x.n, k: x.k, t: x.t, bytes: Math.max(0, Number(x.bytes) || 0), open: !!x.code, ...(x.code ? { code: s(x.code, 60), ...(w ? { words: { id: w.id, key: w.key, n: 3 } } : {}) } : {}) };
  }
  const short = ({ title, id, n, t, bytes, open, words }) => ({ title, id, n, t, bytes, open, ...(words ? { w: words.id } : {}) });

  // Returns a Response, or null when the address isn't the platform's. "trusted" is for the program's own screen on the owner's device.
  async function handle(req, db, { trusted = false, home = 'https://scatternet66.com/' } = {}) {
    const u = new URL(req.url), p = u.pathname; let m;
    if (p === '/host/index.json') { const id = u.searchParams.get('id') || '', r = HEX.test(id) ? await read(db, 'hid:' + id) : null, l = r ? Array.from({ length: r.n }, (_, i) => `${id}.${i}.json`) : []; return json({ place: 'Hosting', pieces: l, t: Object.fromEntries(l.map(f => [f, r.t])) }); }
    if (p === '/host/open.json') return json({ sites: await read(db, 'open', []) });
    if ((m = p.match(/^\/host\/pieces\/(.+)$/))) { const b = FILE.test(m[1]) ? await db.get('h:' + m[1], 'stream') : null; return b ? new Response(b, { headers: { 'content-type': 'application/json', ...cors } }) : no(404, 'Not found'); }
    if ((m = p.match(/^\/s\/([a-z0-9-]+)(\.json)?\/?$/))) { const r = await read(db, 'site:' + m[1]); if (!r?.open) return m[2] ? no(404, 'Not found') : new Response('No public site has that name.', { status: 404 }); return m[2] ? json({ name: r.name, title: r.title, code: r.code, t: r.t }) : Response.redirect(home + r.name, 302); }
    if (!p.startsWith('/desk/')) return null;
    if (req.method === 'OPTIONS') return new Response(null, { headers: { ...cors, 'access-control-allow-headers': 'x-desk, x-size, content-type', 'access-control-allow-methods': 'GET, POST, PUT, DELETE', 'access-control-max-age': '600' } });
    const size = Number(req.headers.get('x-size') || 0), body = req.method === 'POST' ? (await req.text()).slice(0, 20000) : '';
    if (!trusted && !await allowed(db, req, p, size, body)) return no(401, 'This desk is not approved yet.');
    if (req.method === 'PUT' && (m = p.match(/^\/desk\/pieces\/(.+)$/))) { if (!FILE.test(m[1]) || !(size > 0 && size <= MOST)) return no(413, 'That piece is too large.'); await db.put('h:' + m[1], req.body, { at: Date.now() }); return json({ ok: true }); }
    if (p === '/desk/sites' && req.method === 'GET') { const l = await db.list('site:'); return json({ sites: l.map(x => ({ name: x.name.slice(5), ...x.metadata })), used: l.reduce((a, x) => a + (x.metadata?.bytes || 0), 0), room: ALL }); }
    if ((m = p.match(/^\/desk\/sites\/([a-z0-9-]+)$/))) {
      const r = await read(db, 'site:' + m[1]); if (!r) return no(404, 'That site is not here.'); if (req.method === 'GET') return json(r);
      if (req.method === 'DELETE') { await db.put('open', JSON.stringify((await read(db, 'open', [])).filter(x => x.name !== r.name))); await db.del('site:' + r.name); await drop(db, r); return json({ ok: true }); }
    }
    if (p === '/desk/sites' && req.method === 'POST') {
      let x; try { x = JSON.parse(body); } catch {} if (!NAME.test(x?.name || '') || KEPT.has(x.name)) return no(400, 'Choose another address: 3 to 40 small letters, numbers or dashes.');
      const r = record(x); if (!r) return no(400, 'That site did not arrive properly. Try again.'); const old = await read(db, 'site:' + r.name), l = await db.list('site:');
      if (old && !x.replace) return no(409, 'There is already a site at that address.'); if (!old && l.length >= SITES) return no(507, 'The desk is full.'); if (l.reduce((a, y) => a + (y.name === 'site:' + r.name ? 0 : y.metadata?.bytes || 0), r.bytes) > ALL) return no(507, 'There is no more room.');
      for (const [id, n] of [[r.id, r.n], ...(r.words ? [[r.words.id, 3]] : [])]) await db.put('hid:' + id, JSON.stringify({ n, t: r.t, name: r.name }));
      await db.put('site:' + r.name, JSON.stringify(r), short(r)); if (old) await drop(db, old, new Set(files(r)));
      const rest = (await read(db, 'open', [])).filter(y => y.name !== r.name); await db.put('open', JSON.stringify(r.open ? [...rest, r] : rest)); return json({ ok: true, name: r.name });
    }
    return no(404, 'Not found');
  }
  // Clears pieces that never became a site, and puts the public list right again if two changes came too close together.
  async function tidy(db) { const every = await db.list('site:'), used = new Set(every.flatMap(x => [x.metadata?.id, x.metadata?.w])); for (const x of (await db.list('h:')).filter(x => !used.has(x.name.slice(2, 34)) && Date.now() - (x.metadata?.at || 0) > 36e5).slice(0, 20)) await db.del(x.name); const l = every.filter(x => x.metadata?.open), o = await read(db, 'open', []), out = []; for (const x of l) { const name = x.name.slice(5), have = o.find(y => y.name === name && y.t === x.metadata.t); const r = have || await read(db, x.name); if (r?.open) out.push(r); } if (JSON.stringify(out.map(x => [x.name, x.t]).sort()) !== JSON.stringify(o.map(x => [x.name, x.t]).sort())) await db.put('open', JSON.stringify(out)); return out.length; }
  return { handle, tidy, allowed, deskId, line, hex, NAME, KEPT };
})();
