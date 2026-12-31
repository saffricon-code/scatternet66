// Aiinnernet engine: makes site codes, seals a site under its code, opens it again, and draws its pages.
globalThis.AIN = (() => {
  const A = '0123456789ABCDEFGHJKMNPQRSTVWXYZ', te = new TextEncoder(), td = new TextDecoder();
  const cleanHost = s => { s = String(s || '').trim().toLowerCase().replace(/^[a-z]+:\/\//, '').replace(/^www\./, '').split(/[/?#\s]/)[0]; return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(s) ? s : ''; };
  const slug = h => h.split('.')[0].toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 14) || 'SITE';
  const b64 = u => { let s = ''; for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768)); return btoa(s); };
  const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const pipe = async (u, t) => new Uint8Array(await new Response(new Blob([u]).stream().pipeThrough(t)).arrayBuffer());

  function newCode(host) {
    const r = crypto.getRandomValues(new Uint8Array(16)), s = [...r].map(x => A[x & 31]).join('');
    return slug(host) + '-' + s.match(/.{4}/g).join('-');
  }
  // Accepts lower case, spaces and missing dashes, and O/0 or I/L/1 mix-ups in the random part.
  function parseCode(t) {
    const s = String(t || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (s.length < 17) return null;
    const k = s.slice(-16).replace(/O/g, '0').replace(/[IL]/g, '1');
    if ([...k].some(c => !A.includes(c))) return null;
    return s.slice(0, -16) + '-' + k.match(/.{4}/g).join('-');
  }
  // The whole code, site name included, gives both the place the site is kept and the key that opens it.
  async function derive(code) {
    const k = await crypto.subtle.importKey('raw', te.encode(code), 'PBKDF2', false, ['deriveBits']);
    const b = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: te.encode('aiinnernet-code-v1'), iterations: 200000 }, k, 384));
    return { id: [...b.subarray(0, 16)].map(x => x.toString(16).padStart(2, '0')).join(''), key: await crypto.subtle.importKey('raw', b.subarray(16), 'AES-GCM', false, ['encrypt', 'decrypt']) };
  }
  // site = {host, name, made, files: Map(path -> {mime, bytes}), remote: Map(url -> {mime, bytes})}
  async function seal(site, code) {
    const { id, key } = await derive(code), parts = []; let off = 0;
    const list = m => [...m].map(([p, f]) => { parts.push(f.bytes); const r = [p, f.mime, off, f.bytes.length]; off += f.bytes.length; return r; });
    const head = te.encode(JSON.stringify({ v: 1, host: site.host, name: site.name, made: site.made, files: list(site.files), remote: list(site.remote || new Map()) }));
    const len = new Uint8Array(4); new DataView(len.buffer).setUint32(0, head.length);
    const raw = new Uint8Array(await new Blob([len, head, ...parts]).arrayBuffer());
    const z = await pipe(raw, new CompressionStream('gzip')), iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode(id) }, key, z));
    return { id, iv: b64(iv), body: ct };
  }
  async function unseal(box, code) {
    const { id, key } = await derive(code);
    const z = new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(box.iv), additionalData: te.encode(id) }, key, box.body));
    const raw = await pipe(z, new DecompressionStream('gzip')), n = new DataView(raw.buffer).getUint32(0);
    const h = JSON.parse(td.decode(raw.subarray(4, 4 + n))), at = 4 + n;
    const map = l => new Map(l.map(([p, mime, o, len]) => [p, { mime, bytes: raw.subarray(at + o, at + o + len) }]));
    return { host: h.host, name: h.name, made: h.made, files: map(h.files), remote: map(h.remote) };
  }

  // ---- reading the files a person picks ----
  const MIME = { html: 'text/html', htm: 'text/html', css: 'text/css', js: 'text/javascript', mjs: 'text/javascript', json: 'application/json', txt: 'text/plain', md: 'text/plain', xml: 'application/xml', svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', avif: 'image/avif', ico: 'image/x-icon', woff: 'font/woff', woff2: 'font/woff2', ttf: 'font/ttf', otf: 'font/otf', mp4: 'video/mp4', webm: 'video/webm', mp3: 'audio/mpeg', pdf: 'application/pdf', csv: 'text/csv', webmanifest: 'application/json' };
  const ext = p => (p.split('/').pop().match(/\.([a-z0-9]+)$/i) || [])[1]?.toLowerCase() || '';
  const mimeOf = p => MIME[ext(p)] || '';
  const isPage = p => /\.html?$/i.test(p);
  async function unzip(buf) {
    const d = new DataView(buf), u = new Uint8Array(buf), out = []; let e = buf.byteLength - 22;
    while (e >= 0 && d.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw new Error('not a zip');
    let p = d.getUint32(e + 16, true); const n = d.getUint16(e + 10, true); let total = 0;
    for (let i = 0; i < n; i++) {
      if (d.getUint32(p, true) !== 0x02014b50) break;
      const m = d.getUint16(p + 10, true), cs = d.getUint32(p + 20, true), us = d.getUint32(p + 24, true), nl = d.getUint16(p + 28, true), xl = d.getUint16(p + 30, true), cl = d.getUint16(p + 32, true), lo = d.getUint32(p + 42, true);
      const name = td.decode(u.subarray(p + 46, p + 46 + nl)); p += 46 + nl + xl + cl;
      if (name.endsWith('/') || name.startsWith('__MACOSX')) continue;
      if ((total += us) > 6e7) throw new Error('too big');
      const s = lo + 30 + d.getUint16(lo + 26, true) + d.getUint16(lo + 28, true), c = u.subarray(s, s + cs);
      out.push([name, m === 8 ? await pipe(c, new DecompressionStream('deflate-raw')) : c.slice()]);
    }
    return out;
  }
  // Turns picked files into a site, leaving out server files, keys and anything unknown.
  function sort(raw) {
    raw = raw.map(([p, b]) => [p.replace(/\\/g, '/').replace(/^\.?\//, ''), b]);
    const home = raw.map(r => r[0]).filter(p => /(^|\/)index\.html?$/i.test(p)).sort((a, b) => a.split('/').length - b.split('/').length)[0] || raw.map(r => r[0]).filter(isPage)[0];
    if (!home) return { files: new Map(), left: raw.map(r => r[0]), warn: new Map() };
    const root = home.includes('/') ? home.slice(0, home.lastIndexOf('/') + 1) : '';
    const files = new Map(), left = [], warn = new Map();
    for (const [p, bytes] of raw) {
      const q = p.startsWith(root) ? p.slice(root.length) : null;
      if (q === null || /(^|\/)(\.|node_modules\/)/.test(q) || !mimeOf(q) || /passw|credential|secret|private[-_ ]?key/i.test(q)) { left.push(p); continue; }
      files.set(q, { mime: mimeOf(q), bytes });
      if (/^text\/(html|plain|javascript)|json/.test(mimeOf(q))) {
        const t = td.decode(bytes);
        if (/\bconfidential\b|not (be )?(copied|shared|distributed)/i.test(t)) warn.set(q, 'Mentions something confidential');
        else if (/\b(password|passwd|pin|api[_-]?key|secret)\b\s*[:=]\s*["'][^"'\s]{4,}["']/i.test(t)) warn.set(q, 'May hold a password or PIN');
      }
    }
    return { files, left, warn };
  }

  // ---- drawing a page from the sealed files ----
  const dec = f => td.decode(f.bytes);
  const dataUri = f => `data:${f.mime};base64,${b64(f.bytes)}`;
  function find(site, path) {
    let p = path.replace(/^\/+/, ''); try { p = decodeURIComponent(p); } catch {}
    for (const c of [p, p + (p && !p.endsWith('/') ? '/' : '') + 'index.html', p + '.html', p + '.htm']) if (site.files.has(c)) return c;
    return null;
  }
  // Where does this link go? {page} inside the site, {out} elsewhere, or {gone}.
  function where(site, from, href) {
    let u; try { u = new URL(href, `https://${site.host}/${from}`); } catch { return {}; }
    if (/^(mailto|tel|sms):$/.test(u.protocol)) return { talk: u.href };
    if (!/^https?:$/.test(u.protocol)) return {};
    if (u.hostname.replace(/^www\./, '') !== site.host) return { out: u.href };
    const f = find(site, u.pathname); if (!f) return { gone: u.pathname };
    return isPage(f) ? { page: f, hash: u.hash } : { file: f };
  }
  const local = (site, from, href) => { if (!href || /^(data|blob|javascript|#)/i.test(href.trim())) return null; const w = where(site, from, href.trim()); return w.file ? site.files.get(w.file) : null; };
  function css(site, from, t, deep = 0) {
    t = t.replace(/@import\s+(?:url\()?\s*["']?([^"')\s;]+)["']?\s*\)?\s*;/g, (m, h) => { const w = where(site, from, h); return w.file && deep < 4 ? css(site, w.file, dec(site.files.get(w.file)), deep + 1) : m; });
    return t.replace(/url\(\s*(["']?)([^"')]+)\1\s*\)/g, (m, q, h) => { const f = local(site, from, h); return f ? `url("${dataUri(f)}")` : m; });
  }
  // Site scripts ask "location" where they are. Here that question is answered with the site's own address.
  const loc = t => t.replace(/(^|[^.\w$'"-])((?:window|document|self|top|parent)\.)?location(?=\s*\.\s*(?:href|hostname|host|origin|pathname|search|hash|protocol|replace|assign|reload)\b)/g, '$1__ain');

  function shim(here) { // runs inside the site's page
    const post = (k, v) => parent.postMessage({ ain: 1, k, v }, '*'), wait = {}; let n = 0, u = new URL(here);
    const set = v => post('go', String(v));
    window.__ain = { get href() { return u.href; }, set href(v) { set(v); }, get hash() { return u.hash; }, set hash(v) { u.hash = v; dispatchEvent(new Event('hashchange')); }, host: u.host, hostname: u.hostname, origin: u.origin, pathname: u.pathname, protocol: u.protocol, get search() { return u.search; }, set search(v) {}, replace: set, assign: set, reload() { set(here); } };
    const store = () => { const m = new Map(); return { getItem: k => m.has(k + '') ? m.get(k + '') : null, setItem: (k, v) => { m.set(k + '', v + ''); }, removeItem: k => { m.delete(k + ''); }, clear: () => m.clear(), key: i => [...m.keys()][i] ?? null, get length() { return m.size; } }; };
    for (const k of ['localStorage', 'sessionStorage']) { const s = store(); try { Object.defineProperty(window, k, { configurable: true, get: () => s }); } catch {} }
    for (const k of ['pushState', 'replaceState']) { const f = history[k].bind(history); history[k] = (s, t) => { try { f(s, t); } catch {} }; }
    window.open = v => { set(v); return null; };
    window.fetch = (r, o) => new Promise((ok, no) => { const i = ++n; wait[i] = [ok, no]; post('fetch', { i, u: typeof r === 'string' ? r : r.url || String(r) }); });
    addEventListener('message', e => {
      const d = e.data; if (e.source !== parent || !d || d.ain !== 1) return;
      if (d.k === 'file') { const w = wait[d.i]; delete wait[d.i]; if (w) d.bytes ? w[0](new Response(d.bytes, { headers: { 'content-type': d.mime } })) : w[1](new TypeError('Failed to fetch')); }
      if (d.k === 'read') post('text', { t: (document.body?.innerText || '').slice(0, 24000), title: document.title });
      if (d.k === 'hash') jump(d.hash);
    });
    const jump = h => { try { u.hash = h; const id = decodeURIComponent(h.slice(1)); (id ? document.getElementById(id) || document.getElementsByName(id)[0] : document.documentElement)?.scrollIntoView({ behavior: 'smooth' }); } catch {} };
    addEventListener('click', e => {
      const a = e.target.closest?.('a[href],area[href]'); if (!a || e.defaultPrevented) return;
      const h = a.getAttribute('href'); if (/^javascript:/i.test(h)) return;
      e.preventDefault(); h.startsWith('#') ? jump(h) : post('go', h);
    });
    addEventListener('submit', e => { if (!e.defaultPrevented) { e.preventDefault(); post('form'); } });
    addEventListener('load', () => post('ready', { title: document.title }));
  }

  function page(site, path) {
    const d = new DOMParser().parseFromString(dec(site.files.get(path)), 'text/html');
    const go = d.querySelector('meta[http-equiv="refresh" i]')?.content.match(/url\s*=\s*['"]?([^'"]+)/i);
    if (go) { const w = where(site, path, go[1]); if (w.page && w.page !== path) return { moved: w.page }; }
    d.querySelectorAll('meta[http-equiv],base').forEach(x => x.remove());
    for (const l of d.querySelectorAll('link[rel~="stylesheet" i][href]')) { const f = local(site, path, l.getAttribute('href')); if (f) { const s = d.createElement('style'); if (l.media) s.media = l.media; s.textContent = css(site, where(site, path, l.getAttribute('href')).file, dec(f)); l.replaceWith(s); } }
    d.querySelectorAll('style').forEach(s => { if (/url\(|@import/.test(s.textContent)) s.textContent = css(site, path, s.textContent); });
    d.querySelectorAll('[style*="url("]').forEach(x => x.setAttribute('style', css(site, path, x.getAttribute('style'))));
    for (const x of d.querySelectorAll('img[src],source[src],video[src],audio[src],input[src],video[poster],image')) for (const a of ['src', 'poster', 'href', 'xlink:href']) { const f = local(site, path, x.getAttribute(a)); if (f) x.setAttribute(a, dataUri(f)); }
    for (const x of d.querySelectorAll('[srcset]')) { const c = x.getAttribute('srcset'); if (!/^\s*data:/.test(c)) { const s = c.split(',').map(p => { const [h, z] = p.trim().split(/\s+/), f = local(site, path, h); return f ? `${dataUri(f)} ${z || ''}` : p; }); x.setAttribute('srcset', s.join(', ')); } }
    for (const s of d.querySelectorAll('script')) {
      if (s.type && !/javascript|module/i.test(s.type)) continue;
      const f = local(site, path, s.getAttribute('src')), late = s.defer;
      if (f) { s.removeAttribute('src'); s.textContent = dec(f); }
      if (!s.src) s.textContent = loc(s.textContent).replace(/<\/script/gi, '<\\/script');
      if (f && late && s.type !== 'module') d.body.append(s);
    }
    for (const x of d.querySelectorAll('[onclick]')) x.setAttribute('onclick', loc(x.getAttribute('onclick')));
    const s = d.createElement('script'); s.textContent = `(${shim})(${JSON.stringify(`https://${site.host}/${path.replace(/(^|\/)index\.html$/, '$1')}`)})`; d.head.prepend(s);
    return { html: '<!DOCTYPE html>' + d.documentElement.outerHTML, title: d.title };
  }
  // The words on a page, for answering from.
  function words(site, path) {
    const d = new DOMParser().parseFromString(dec(site.files.get(path)), 'text/html'), title = d.title;
    const about = d.querySelector('meta[name="description"]')?.content || '';
    d.querySelectorAll('script,style,svg,noscript,template').forEach(x => x.remove());
    d.querySelectorAll('p,div,li,h1,h2,h3,h4,h5,tr,section,br,button,option,td').forEach(x => x.after('\n'));
    return { path, title, text: (about + '\n' + d.body.textContent).replace(/[ \t\u00a0]+/g, ' ').replace(/ ?\n[\s]*/g, '\n').trim() };
  }
  const pages = site => [...site.files.keys()].filter(isPage).sort((a, b) => (b === 'index.html') - (a === 'index.html') || a.split('/').length - b.split('/').length || a.localeCompare(b));
  return { cleanHost, slug, newCode, parseCode, derive, seal, unseal, unzip, sort, page, words, pages, where, find, isPage, b64, unb64 };
})();
