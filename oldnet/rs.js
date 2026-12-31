// Nomad pieces: cuts sealed bytes into n pieces so that any k of them rebuild the whole. Each piece is 1/k of the size.
// It works on sealed data only, so whoever moves or repairs pieces never needs the code. Used by the page and by hop.mjs.
globalThis.RS = (() => {
  const E = new Uint8Array(512), L = new Uint8Array(256);
  for (let i = 0, x = 1; i < 255; i++) { E[i] = E[i + 255] = x; L[x] = i; x ^= x << 1; if (x & 256) x ^= 0x11b; }
  const mul = (a, b) => a && b ? E[L[a] + L[b]] : 0, inv = a => E[255 - L[a]];
  const table = c => Uint8Array.from({ length: 256 }, (_, v) => mul(c, v));
  const addInto = (out, src, c) => { if (!c) return; const t = table(c); for (let i = 0; i < src.length; i++) out[i] ^= t[src[i]]; };
  function cut(data, n, k) {
    const r = Math.ceil(data.length / k), rows = Array.from({ length: k }, (_, j) => data.subarray(j * r, (j + 1) * r));
    return Array.from({ length: n }, (_, p) => { const o = new Uint8Array(r); let c = 1; for (const row of rows) { addInto(o, row, c); c = mul(c, p + 1); } return o; });
  }
  function join(got, k, len) { // got: [[p, bytes], ...]
    got = got.slice(0, k); if (got.length < k) throw new Error('too few pieces');
    const m = got.map(([p], i) => { const row = []; let c = 1; for (let j = 0; j < k; j++) { row.push(c); c = mul(c, p + 1); } for (let j = 0; j < k; j++) row.push(+(i === j)); return row; });
    for (let c = 0; c < k; c++) {
      const s = m.findIndex((r, i) => i >= c && r[c]); [m[c], m[s]] = [m[s], m[c]];
      const v = inv(m[c][c]); m[c] = m[c].map(x => mul(x, v));
      for (let i = 0; i < k; i++) if (i !== c && m[i][c]) { const f = m[i][c]; m[i] = m[i].map((x, j) => x ^ mul(f, m[c][j])); }
    }
    const r = got[0][1].length, out = new Uint8Array(r * k);
    for (let j = 0; j < k; j++) got.forEach(([, b], i) => addInto(out.subarray(j * r, (j + 1) * r), b, m[j][k + i]));
    return out.subarray(0, len);
  }
  const sha = async b => [...new Uint8Array(await crypto.subtle.digest('SHA-256', b))].map(x => x.toString(16).padStart(2, '0')).join('');
  const b64 = u => { let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); };
  const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  // t is when the copy was saved, so a newer copy can take the place of an older one.
  async function make(id, data, n, k, t) { const c = cut(data, n, k), h = await Promise.all(c.map(sha)); return c.map((b, p) => ({ nomad: 1, id, p, n, k, ...(t ? { t } : {}), len: data.length, h, b: b64(b) })); }
  // Returns the piece's bytes if it is well formed and unaltered, or null.
  async function check(j) {
    try {
      if (j?.nomad !== 1 || !/^[0-9a-f]{32}$/.test(j.id) || !(Number.isInteger(j.p) && j.p >= 0 && j.p < j.n && j.n <= 20 && j.k >= 1 && j.k <= j.n) || j.h?.length !== j.n || !(j.t === undefined || Number.isSafeInteger(j.t))) return null;
      const b = unb64(j.b); return b.length === Math.ceil(j.len / j.k) && await sha(b) === j.h[j.p] ? b : null;
    } catch { return null; }
  }
  const file = j => `${j.id}.${j.p}.json`, group = j => [j.id, j.t || 0, j.n, j.k, j.len, ...j.h].join('|');
  // Sorts pieces into copies and gives the newest copy that has enough pieces, or else the one that comes closest.
  function pile() {
    const sets = new Map(); return {
      add(j, where) { const g = group(j), s = sets.get(g) || sets.set(g, { g, t: j.t || 0, n: j.n, k: j.k, len: j.len, got: new Map(), at: new Map() }).get(g); if (!s.got.has(j.p)) s.got.set(j.p, j); s.at.set(j.p, [...(s.at.get(j.p) || []), where]); return s; },
      best() { return [...sets.values()].sort((a, b) => (b.got.size >= b.k) - (a.got.size >= a.k) || (a.got.size >= a.k ? b.t - a.t : b.got.size - a.got.size))[0] || null; },
    };
  }
  const whole = s => join([...s.got.values()].map(j => [j.p, unb64(j.b)]), s.k, s.len).slice();
  return { cut, join, make, check, file, group, pile, whole, b64, unb64, sha };
})();
