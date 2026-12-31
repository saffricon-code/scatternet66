// What this device keeps, in plain files in one folder.
//   records.json   small notes: which sites there are, approved desks, certificates, the ring's devices. Every device in the ring has the same notes.
//   pieces/        locked pieces of websites. Which pieces are here changes all the time.
// Everything is written to a new file first and then swapped in, so a power cut can't leave half a file.
import { readFileSync, writeFileSync, renameSync, existsSync, mkdirSync, readdirSync, unlinkSync, openSync, fsyncSync, closeSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import './rs.js';
const { RS } = globalThis;
export const PIECE = /^([0-9a-f]{32})\.(\d{1,2})\.json$/, load = (f, or) => { try { return JSON.parse(readFileSync(f, 'utf8')); } catch { return or; } };
export function swap(file, data, mode = 0o600) { const t = file + '.new', h = openSync(t, 'w', mode); try { writeFileSync(h, data); fsyncSync(h); } finally { closeSync(h); } renameSync(t, file); }
const DAY = 864e5, newer = (a, b) => !b || a[0] > b[0] || (a[0] === b[0] && a[1] > b[1]);

export class Store {
  // rows: key -> [time, device, text or null when deleted, extra]
  constructor(folder, by) {
    this.dir = join(folder, 'pieces'); this.file = join(folder, 'records.json'); this.side = join(folder, 'pieces.json'); this.by = by; this.last = 0; this.onChange = () => {}; this.onPiece = () => {};
    mkdirSync(this.dir, { recursive: true }); if (existsSync(this.file) && !load(this.file)) throw new Error('records.json is damaged. Take it out of the my-data folder and join this device again.');
    this.rows = new Map(Object.entries(load(this.file, {}))); for (const r of this.rows.values()) this.last = Math.max(this.last, r[0]);
    const side = load(this.side, {}); this.held = new Map(); this.unsure = [];
    for (const f of readdirSync(this.dir)) if (PIECE.test(f)) { if (side[f]) this.held.set(f, side[f]); else this.unsure.push(f); } else try { unlinkSync(join(this.dir, f)); } catch {}
  }
  // Pieces that are here but not in our own list (after a power cut) are read and checked once.
  async settle() { for (const f of this.unsure.splice(0)) await this.recheck(f); this.saveSide(); return this; }
  async recheck(f) { let j = null; try { j = JSON.parse(readFileSync(join(this.dir, f), 'utf8')); } catch {} if (await RS.check(j) && RS.file(j) === f) { this.held.set(f, { at: this.held.get(f)?.at || Date.now(), t: j.t || 0, size: j.b.length }); return true; } this.held.delete(f); try { unlinkSync(join(this.dir, f)); } catch {} return false; }
  saveSide() { swap(this.side, JSON.stringify(Object.fromEntries(this.held))); }
  tick() { return this.last = Math.max(Date.now(), this.last + 1); }

  // ---- the shape hosting.js expects ----
  async get(k) { if (k.startsWith('h:')) { const b = this.piece(k.slice(2)); return b && b.toString('utf8'); } return this.text(k); }
  text(k) { return this.rows.get(k)?.[2] ?? null; }
  json(k, or = null) { try { return JSON.parse(this.text(k)) ?? or; } catch { return or; } }
  async put(k, v, m) { if (k.startsWith('h:')) return this.putPiece(k.slice(2), await new Response(v).text()); this.set(k, typeof v === 'string' ? v : await new Response(v).text(), m); }
  set(k, v, m) { const old = this.rows.get(k); if (typeof v !== 'string') v = JSON.stringify(v); if (old && old[2] === v && JSON.stringify(old[3]) === JSON.stringify(m)) return; this.rows.set(k, [this.tick(), this.by, v, ...(m ? [m] : [])]); this.save(); this.onChange([k]); }
  async del(k) { if (k.startsWith('h:')) return this.dropPiece(k.slice(2)); if (this.rows.get(k)?.[2] == null) return; this.rows.set(k, [this.tick(), this.by, null]); this.save(); this.onChange([k]); }
  async list(p) { return p.startsWith('h:') ? [...this.held].filter(([f]) => ('h:' + f).startsWith(p)).map(([f, m]) => ({ name: 'h:' + f, metadata: m })) : [...this.rows].filter(([k, r]) => r[2] !== null && k.startsWith(p)).map(([name, r]) => ({ name, metadata: r[3] })); }
  save() { for (const [k, r] of this.rows) if (r[2] === null && r[0] < Date.now() - 60 * DAY) this.rows.delete(k); swap(this.file, JSON.stringify(Object.fromEntries(this.rows))); }

  // ---- sharing notes with the other devices: the newest note wins ----
  index() { return Object.fromEntries([...this.rows].map(([k, r]) => [k, [r[0], r[1]]])); }
  sum() { return createHash('sha256').update(JSON.stringify([...this.rows].map(([k, r]) => [k, r[0], r[1]]).sort((a, b) => a[0] < b[0] ? -1 : 1))).digest('hex').slice(0, 24); }
  compare(ix) { const send = [], want = []; for (const [k, r] of this.rows) if (newer(r, ix[k])) send.push([k, ...r]); for (const [k, r] of Object.entries(ix)) { const m = this.rows.get(k); if (newer(r, m)) want.push(k); } return { send, want }; }
  take(keys) { return keys.filter(k => this.rows.has(k)).map(k => [k, ...this.rows.get(k)]); }
  merge(list) {
    const done = []; for (const [k, t, by, v, m] of list || []) { if (typeof k !== 'string' || !Number.isSafeInteger(t) || t > Date.now() + DAY || !(v === null || typeof v === 'string')) continue; if (!newer([t, by], this.rows.get(k))) continue; this.rows.set(k, [t, by, v, ...(m ? [m] : [])]); this.last = Math.max(this.last, t); done.push(k); }
    if (done.length) { this.save(); this.onChange(done, true); } return done;
  }

  // ---- pieces ----
  has(f, t) { const h = this.held.get(f); return !!h && (t === undefined || h.t === t); }
  piece(f) { if (!this.held.has(f)) return null; try { return readFileSync(join(this.dir, f)); } catch { this.held.delete(f); return null; } }
  async putPiece(f, text) { let j = null; try { j = JSON.parse(text); } catch {} if (!PIECE.test(f) || !await RS.check(j) || RS.file(j) !== f) throw new Error('damaged piece'); swap(join(this.dir, f), text); this.held.set(f, { at: Date.now(), t: j.t || 0, size: text.length }); this.saveSide(); this.onPiece(); return j; }
  dropPiece(f) { if (!this.held.delete(f)) return; try { unlinkSync(join(this.dir, f)); } catch {} this.saveSide(); this.onPiece(); }
  bytes() { let n = 0; for (const h of this.held.values()) n += h.size || 0; return n; }
  // Reads one piece a minute from the disk, the longest unread first, to find damage before it matters.
  async scrub() { const f = [...this.held].sort((a, b) => (a[1].ok || 0) - (b[1].ok || 0))[0]; if (!f || Date.now() - (f[1].ok || 0) < DAY) return null; if (await this.recheck(f[0])) { this.held.get(f[0]).ok = Date.now(); return true; } this.saveSide(); this.onPiece(); return f[0]; }
}
