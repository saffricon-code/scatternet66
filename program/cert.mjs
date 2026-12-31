// Security certificates, so that browsers and Claude accept this device as a proper https website. GitHub and Cloudflare did this for us.
// It speaks the open ACME rules (RFC 8555) with Let's Encrypt, a non-profit that gives certificates to anyone for nothing.
import { createHash, generateKeyPairSync, createPrivateKey, createPublicKey, sign, X509Certificate, randomBytes } from 'node:crypto';
export const OFFICE = 'https://acme-v02.api.letsencrypt.org/directory';
const b64u = x => Buffer.from(typeof x === 'string' ? x : x instanceof Uint8Array ? x : JSON.stringify(x)).toString('base64url'), wait = ms => new Promise(r => setTimeout(r, ms));
const newKey = () => generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey.export({ type: 'pkcs8', format: 'pem' });

// ---- the request form for a certificate (PKCS#10), written out by hand because Node has no function for it ----
const tlv = (tag, ...p) => { const b = Buffer.concat(p), l = b.length < 128 ? [b.length] : b.length < 256 ? [0x81, b.length] : [0x82, b.length >> 8, b.length & 255]; return Buffer.concat([Buffer.from([tag, ...l]), b]); };
const oid = s => { const [a, b, ...r] = s.split('.').map(Number), o = [a * 40 + b]; for (let x of r) { const l = [x & 127]; while (x >>= 7) l.unshift((x & 127) | 128); o.push(...l); } return tlv(6, Buffer.from(o)); };
export function form(key, names) {
  const k = createPrivateKey(key), pub = createPublicKey(k).export({ type: 'spki', format: 'der' }), san = tlv(0x30, ...names.map(n => tlv(0x82, Buffer.from(n))));
  const ext = tlv(0xa0, tlv(0x30, oid('1.2.840.113549.1.9.14'), tlv(0x31, tlv(0x30, tlv(0x30, oid('2.5.29.17'), tlv(4, san)))))), info = tlv(0x30, tlv(2, Buffer.from([0])), tlv(0x30), pub, ext);
  return tlv(0x30, info, tlv(0x30, oid('1.2.840.10045.4.3.2')), tlv(3, Buffer.from([0]), sign('sha256', info, k)));
}

// Gets one certificate for the given names. show(token, text) must put the office's test text on this website, hide(token) takes it away.
export async function getCert({ names, account, office = OFFICE, show, hide, contact }) {
  const go = async (u, o) => { const r = await fetch(u, { ...o, signal: AbortSignal.timeout(30000) }); return r; }, dir = await (await go(office)).json(), key = createPrivateKey(account.key), j = createPublicKey(key).export({ format: 'jwk' }), jwk = { crv: j.crv, kty: j.kty, x: j.x, y: j.y }, print = createHash('sha256').update(JSON.stringify(jwk)).digest('base64url'); let nonce = null;
  async function ask(url, body, again = 0) {
    nonce ||= (await go(dir.newNonce, { method: 'HEAD' })).headers.get('replay-nonce'); const head = b64u({ alg: 'ES256', nonce, url, ...(account.kid ? { kid: account.kid } : { jwk }) }), load = body === null ? '' : b64u(body), signature = sign('sha256', Buffer.from(head + '.' + load), { key, dsaEncoding: 'ieee-p1363' }).toString('base64url'); nonce = null;
    const r = await go(url, { method: 'POST', headers: { 'content-type': 'application/jose+json' }, body: JSON.stringify({ protected: head, payload: load, signature }) }); nonce = r.headers.get('replay-nonce'); const text = await r.text(); let x = text; try { x = JSON.parse(text); } catch {}
    if (!r.ok) { if (/badNonce/.test(x?.type) && again < 5) return ask(url, body, again + 1); throw new Error(x?.detail || x?.subproblems?.[0]?.detail || 'The certificate office answered ' + r.status); } return { x, at: r.headers.get('location'), later: Number(r.headers.get('retry-after')) || 0 };
  }
  const until = async (url, good) => { for (let i = 0; i < 40; i++) { const { x, later } = await ask(url, null); if (good.includes(x.status)) return x; if (x.status === 'invalid') throw new Error(x.error?.detail || x.challenges?.find(c => c.error)?.error?.detail || 'The certificate office could not reach this website.'); await wait(Math.min(Math.max(later, 1), 10) * 1000); } throw new Error('The certificate office took too long.'); };
  if (!account.kid) { const r = await ask(dir.newAccount, { termsOfServiceAgreed: true, ...(contact ? { contact: ['mailto:' + contact] } : {}) }); account.kid = r.at; }
  const order = await ask(dir.newOrder, { identifiers: names.map(value => ({ type: 'dns', value })) }), shown = [];
  try {
    for (const a of order.x.authorizations) { const { x } = await ask(a, null); if (x.status === 'valid') continue; const c = x.challenges.find(c => c.type === 'http-01'); if (!c) throw new Error('No suitable test was offered.'); shown.push(c.token); await show(c.token, c.token + '.' + print); await ask(c.url, {}); await until(a, ['valid']); }
    let o = await until(order.at, ['ready']); const mine = newKey(); await ask(o.finalize, { csr: form(mine, names).toString('base64url') }); o = await until(order.at, ['valid']); const { x: cert } = await ask(o.certificate, null), info = new X509Certificate(cert);
    if (!info.checkPrivateKey(createPrivateKey(mine))) throw new Error('The certificate does not fit its key.'); return { cert, key: mine, names, from: Date.parse(info.validFrom), until: Date.parse(info.validTo) };
  } finally { for (const t of shown) await hide(t); }
}
export const newAccount = () => ({ key: newKey(), kid: null });
// Renewed when a third of its life is left, whatever its length is. The office is shortening them from 90 to 64 and then 45 days.
export const old = (c, now = Date.now()) => !c || now > c.until - (c.until - c.from) / 3;
