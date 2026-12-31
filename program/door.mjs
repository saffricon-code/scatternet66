// The front door: finds out whether people outside can reach this device, and asks the router to let them in.
import dgram from 'node:dgram';
import { networkInterfaces } from 'node:os';
export const isPrivate = ip => { const [a, b] = String(ip).split('.').map(Number); return !/^\d+\.\d+\.\d+\.\d+$/.test(ip) || a === 0 || a === 10 || a === 127 || a >= 224 || (a === 172 && b >= 16 && b < 32) || (a === 192 && b === 168) || (a === 169 && b === 254) || (a === 100 && b >= 64 && b < 128); };
export const addresses = () => Object.values(networkInterfaces()).flat().filter(l => l.family === 'IPv4' && !l.internal).map(l => l.address);
const text = async (u, o) => { const r = await fetch(u, { ...o, signal: AbortSignal.timeout(6000) }); return [r.ok, await r.text()]; }, tag = (x, t) => x.match(new RegExp(`<(?:\\w+:)?${t}>([^<]*)<`, 'i'))?.[1]?.trim();

// Most home routers let a program open a door for itself (UPnP). Only our own two doors are asked for, for two hours at a time.
async function router(ms = 2500, to = ['239.255.255.250', 1900]) {
  const found = await new Promise(done => { const s = dgram.createSocket('udp4'), l = new Set(); s.on('message', m => { const u = m.toString().match(/^location:\s*(http:\/\/\S+)/im)?.[1]; if (u) l.add(u); }); s.on('error', () => done([])); s.bind(() => { for (const st of ['urn:schemas-upnp-org:device:InternetGatewayDevice:1', 'urn:schemas-upnp-org:device:InternetGatewayDevice:2']) s.send(`M-SEARCH * HTTP/1.1\r\nHOST: 239.255.255.250:1900\r\nMAN: "ssdp:discover"\r\nMX: 2\r\nST: ${st}\r\n\r\n`, to[1], to[0], () => {}); setTimeout(() => { s.close(); done([...l]); }, ms); }); });
  for (const u of found) try { const [ok, x] = await text(u); if (!ok) continue; for (const m of x.matchAll(/<service>([\s\S]*?)<\/service>/gi)) { const type = tag(m[1], 'serviceType'), at = tag(m[1], 'controlURL'); if (/WAN(IP|PPP)Connection/.test(type) && at) return { type, at: new URL(at, tag(x, 'URLBase') || u).href, from: new URL(u).hostname }; } } catch {}
  return null;
}
const order = async (r, name, args = {}) => { const [ok, x] = await text(r.at, { method: 'POST', headers: { 'content-type': 'text/xml; charset="utf-8"', soapaction: `"${r.type}#${name}"` }, body: `<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/"><s:Body><u:${name} xmlns:u="${r.type}">${Object.entries(args).map(([k, v]) => `<${k}>${v}</${k}>`).join('')}</u:${name}></s:Body></s:Envelope>` }); if (!ok) throw new Error(tag(x, 'errorDescription') || 'The router said no.'); return x; };
// ports: [[outside, inside], ...]. Returns the router's outside address and whether both doors were opened.
export async function openDoor(ports, look) {
  const r = await router(2500, look); if (!r) return null; const mine = addresses().find(a => a.split('.').slice(0, 3).join('.') === r.from.split('.').slice(0, 3).join('.')) || addresses()[0] || '127.0.0.1'; let ip = null, open = 0; try { ip = tag(await order(r, 'GetExternalIPAddress'), 'NewExternalIPAddress'); } catch {}
  for (const [out, inside] of ports) for (const life of [7200, 0]) try { await order(r, 'AddPortMapping', { NewRemoteHost: '', NewExternalPort: out, NewProtocol: 'TCP', NewInternalPort: inside, NewInternalClient: mine, NewEnabled: 1, NewPortMappingDescription: 'Scatternet66', NewLeaseDuration: life }); open++; break; } catch {} // some routers only take doors without an end time
  return { ip, open: open === ports.length };
}
// Tells Namecheap this device's present address, for a line whose address changes. The password is the domain's own Dynamic DNS password.
export async function tellNames({ domain, password, hosts = ['@', 'www'] }, ip, office = 'https://dynamicdns.park-your-domain.com/update') { for (const host of hosts) { const [ok, x] = await text(`${office}?${new URLSearchParams({ host, domain, password, ip })}`); if (!ok || Number(tag(x, 'ErrCount') || 0) > 0) throw new Error(tag(x, 'Err1') || 'Namecheap did not accept it.'); } return true; }
