#!/usr/bin/env node
// Scatternet66, the program: a hosting platform on devices of your own. It needs Node 20 or newer and nothing else.
// Run without a command to see what it can do.
import { mkdirSync, existsSync, writeFileSync, chownSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { load } from './store.mjs';
const here = dirname(fileURLToPath(import.meta.url)), args = process.argv.slice(2), flag = f => args.includes(f) && !!args.splice(args.indexOf(f), 1), wifi = flag('--wifi'), agree = flag('--agree'), ownerPhone = flag('--owner'), [cmd, a, b, c] = args, data = process.env.SCATTER66_DATA || join(here, 'my-data');
const HELP = `
  node scatter66.mjs start                  run the platform; then open the address it shows, on this device
                                            --behind when a hosting company stands in front and does the certificates
                                            --no-oldnet leaves the old network alone
  node scatter66.mjs install                run it by itself from now on, also after a power cut (Linux, with sudo)

With the platform running, from a second window:
  node scatter66.mjs status                 what is up, what needs attention
  node scatter66.mjs check                  look at everything once now, and send alerts if something is wrong
  node scatter66.mjs home ADDRESS --agree   your platform's own address, such as scatternet66.com.
                                            --agree accepts the terms of Let's Encrypt (letsencrypt.org/repository) for free certificates
  node scatter66.mjs approve NUMBER [--owner]   let a phone host sites; --owner lets it manage devices and phones too
  node scatter66.mjs bring                  copy your sites from GitHub and Cloudflare to here, and follow what changed there; nothing changes there
  node scatter66.mjs bring FOLDER           put everything back from an unpacked copy of the private safe (scatternet66-vault)
  node scatter66.mjs invite                 make a code that lets one new device join
  node scatter66.mjs join CODE              on the new device: join the others
  node scatter66.mjs newkey                 after a device was stolen: a new owner's key and public address for the map

When everything else is gone, on any computer:
  node scatter66.mjs map PUBLIC             fetch the signed map from the old network
  node scatter66.mjs restore SITE PUBLIC [FOLDER]   find a site through the map and put the whole site back in a folder
  node scatter66.mjs read SITE PUBLIC       read a site's text from the old network alone
`;
// The commands talk to the running program on this device, with a word that only someone with access to its folder can read.
async function tell(method, body) { const l = load(join(data, 'local.json')); if (!l) { try { readdirSync(data); } catch (e) { if (e.code === 'EACCES') throw new Error('The program runs under another name here. Put sudo in front of the command.'); } throw new Error('Start the program first: node scatter66.mjs start'); } let r; try { r = await fetch(`http://127.0.0.1:${l.port}/desk/own`, { method, headers: { 'x-desk-local': l.token }, body: body && JSON.stringify(body) }); } catch { throw new Error('The program isn’t running. Start it first: node scatter66.mjs start'); } const x = await r.json(); if (!r.ok) throw new Error(x.error); return x; }
async function status() { const s = await tell('GET'); console.log(`${s.all_fine ? 'Everything is fine.' : 'Needs attention:\n  ' + s.needs_attention.join('\n  ')}\n\nDevices:`); for (const d of s.devices) console.log(`  ${d.up ? 'on  ' : 'away'} ${d.name}, ${d.pieces} pieces${d.open ? ', visitors come in here' + (d.ip ? ' (' + d.ip + ')' : '') : ''}`); console.log(`\nWeb addresses:${s.names.length ? '' : ' none yet'}`); for (const n of s.names) console.log(`  ${n.name}: ${n.ok ? n.until || n.front ? 'works from here' : 'points here, no certificate yet' : n.front ? 'does not lead here yet' : 'points somewhere else' + (s.ip && !n.front ? `; for here, set A records @ and www to ${s.ip}` : '')}`); console.log(`\nPublic sites: ${s.public_sites}. Public address for the map (not secret): ${s.public}`); }
function install() {
  if (process.platform !== 'linux' || !existsSync('/run/systemd/system')) throw new Error('This works on Linux only. On Windows, put a shortcut to START.bat in the Startup folder (press Windows and R, type shell:startup).'); if (process.getuid() !== 0) throw new Error('Run it with sudo: sudo node scatter66.mjs install');
  let user = process.env.SUDO_USER && process.env.SUDO_USER !== 'root' ? process.env.SUDO_USER : 'scatternet66'; const id = f => Number(execFileSync('id', [f, user]).toString()); try { execFileSync('id', ['-u', user], { stdio: 'ignore' }); } catch { execFileSync('useradd', ['--system', '--no-create-home', '--shell', '/usr/sbin/nologin', user]); }
  const uid = id('-u'), gid = id('-g'), own = p => { chownSync(p, uid, gid); }; mkdirSync(data, { recursive: true, mode: 0o700 }); own(data); for (const f of readdirSync(data, { recursive: true })) own(join(data, f));
  try { execFileSync(process.execPath, ['--check', join(here, 'scatter66.mjs')], { stdio: 'ignore', uid, gid, cwd: '/' }); } catch { throw new Error(`The user ${user} can’t open ${here} or Node. Put the program in /opt/scatternet66 and install Node for the whole machine.`); }
  writeFileSync('/etc/systemd/system/scatternet66.service', `[Unit]\nDescription=Scatternet66 hosting platform\nAfter=network-online.target\nWants=network-online.target\n\n[Service]\nUser=${user}\nExecStart=${process.execPath} ${join(here, 'scatter66.mjs')} start\nEnvironment=SCATTER66_DATA=${data}\nRestart=always\nRestartSec=5\nAmbientCapabilities=CAP_NET_BIND_SERVICE\nCapabilityBoundingSet=CAP_NET_BIND_SERVICE\nNoNewPrivileges=yes\nProtectSystem=strict\nReadWritePaths=${data}\nPrivateTmp=yes\nMemoryMax=1500M\n\n[Install]\nWantedBy=multi-user.target\n`);
  execFileSync('systemctl', ['daemon-reload']); execFileSync('systemctl', ['enable', '--now', 'scatternet66']); console.log('Scatternet66 now runs by itself, also after a power cut.\nSee how it is doing: node scatter66.mjs status');
}
try {
  if (Number(process.versions.node.split('.')[0]) < 20) throw new Error('This needs Node 20 or newer. Get it at nodejs.org.');
  if (cmd === 'start') {
    const { Place } = await import('./place.mjs'), old = load(join(data, 'local.json')); if (old) try { const r = await fetch(`http://127.0.0.1:${old.port}/desk/own`, { headers: { 'x-desk-local': old.token }, signal: AbortSignal.timeout(2000) }); if (r.ok) throw new Error('It is already running. Open http://localhost:' + old.port + '/'); } catch (e) { if (/already running/.test(e.message)) throw e; }
    const behind = flag('--behind'), oldnet = !flag('--no-oldnet'), p = new Place({ data, lan: wifi, behind, oldnet, router: !behind, ...(process.env.PORT ? { ports: [[+process.env.PORT], [behind ? 0 : +process.env.PORT + 43]] } : {}) }), port = await p.start(); console.log(`\nThe hosting platform is running.\nOpen this on this device: http://localhost${port === 80 ? '' : ':' + port}/\n`); const end = async () => { await p.stop(); process.exit(0); }; process.on('SIGINT', end); process.on('SIGTERM', end);
    process.on('unhandledRejection', e => p.log('something went wrong: ' + (e?.message || e)));
  } else if (cmd === 'install') install();
  else if (cmd === 'status') await status();
  else if (cmd === 'home' && a) { await tell('POST', { do: 'home', home: a, agree }); console.log('Saved.'); await status(); }
  else if (cmd === 'approve' && a) { const r = await tell('POST', { do: 'approve', number: a, name: ownerPhone ? 'Owner’s phone' : 'A phone', boss: ownerPhone }); console.log('Approved: ' + r.id); }
  else if (cmd === 'bring') { console.log('Copying. This can take a few minutes.'); const folder = args.slice(1).find(a => !a.startsWith('--')), r = await tell('POST', { do: 'bring', all: args.includes('--all'), ...(folder ? { folder: resolve(folder) } : {}) }); if (r.gone?.length) console.log('Taken down: ' + r.gone.join(', ')); console.log(`Brought over: ${[...r.sites, ...r.texts].join(', ')}${r.skipped.length ? '\nNot brought over: ' + r.skipped.join('; ') : ''}${r.missing.length ? '\nThese files could not be fetched from the present sites. Run bring again before you switch: ' + r.missing.join(', ') : ''}`); }
  else if (cmd === 'check') { const r = await tell('POST', { do: 'check' }); console.log(r.all_fine ? 'Everything is fine.' : 'Needs attention:\n  ' + r.needs_attention.join('\n  ')); console.log(Object.entries(r.sites).map(([h, s]) => `${h}: ${s}`).join('\n')); }
  else if (cmd === 'invite') console.log(`On the new device, within an hour:\n\n  node scatter66.mjs join ${(await tell('POST', { do: 'invite' })).code}\n\nThe code works once. Don't share it.`);
  else if (cmd === 'newkey') console.log(`The map now has a new public address. Write it down in place of the old one:\n\n  ${(await tell('POST', { do: 'newkey' })).public}`);
  else if (cmd === 'join' && a) console.log(`Joined. There are now ${(await tell('POST', { do: 'join', code: a })).devices} devices.`);
  else if (['map', 'restore', 'read'].includes(cmd)) {
    const { readMap, gather, whole, words, saveSite, netOf } = await import('./oldnet.mjs'); mkdirSync(data, { recursive: true }); const given = cmd === 'map' ? a : b, pub = given || load(join(data, 'records.json'))?.own?.[2] && JSON.parse(load(join(data, 'records.json')).own[2]).pub || load(join(data, 'owner-key.json'))?.pub; if (!/^[0-9a-f]{64}$/.test(pub || '')) throw new Error('Give the owner’s public address: 64 letters and numbers.'); const P = Buffer.from(pub, 'hex'), t = Date.now(), net = netOf(data);
    if (!await net.join()) throw new Error('The old network did not answer. This connection may block it.'); try {
      const m = await readMap(net, P); if (cmd === 'map') { if (!m) throw new Error('No map found on the old network.'); console.log(`Map found on ${m.holders} strangers' computers in ${((Date.now() - t) / 1000).toFixed(1)} seconds, signed ${new Date(m.t).toISOString().slice(0, 16)}.\nPlaces: ${m.at.join('\n        ')}\nSites:  ${m.sites.map(s => s.s + (s.c ? '' : ' (text only)')).join(', ')}`); }
      else { const s = m?.sites.find(x => x.s === a || x.s.split('.')[0] === a); if (!s) throw new Error(m ? 'That site is not on the map.' : 'No map found on the old network.');
        if (cmd === 'restore') { if (!s.c) throw new Error('Only the text of this site is kept. Use read.'); const r = await whole(m.at, s.c); if (!r) throw new Error('The map was found, but too few pieces answered. Use read for the text.'); const to = c || s.s.replace(/[^\w.-]/g, '-'); console.log(`${s.s} is whole again: ${saveSite(r.site, to)} files in the folder "${resolve(to)}", saved ${r.site.made.slice(0, 10)}.`); }
        else { const r = s.w && await gather(net, P, s.w[0]); if (!r) throw new Error('Its text was not found on the old network.'); const w = await words(r.blob, ...s.w); console.log(`${s.s}, saved ${w.made.slice(0, 10)}, from ${r.holders} strangers' computers and nothing else.\n`); for (const p of w.pages) console.log(`== ${p.t}\n${p.x.slice(0, process.env.SHORT ? 150 : 1e6)}\n`); } }
    } finally { net.keep(); net.leave(); }
  } else console.log(HELP);
} catch (e) { console.log(e.message); process.exitCode = 1; }
