// The watchman. Visits each site in sites.json. A site that fails three times in a row, a minute apart, gets one alert
// (an issue in this repository, assigned to the owner, which GitHub emails). When the site is back, the alert is closed.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
const { GITHUB_TOKEN, GITHUB_REPOSITORY: repo, GITHUB_REPOSITORY_OWNER: owner, DRILL } = process.env;
const API = process.env.GITHUB_API_URL || 'https://api.github.com', GAP = Number(process.env.WATCH_GAP ?? 60000), here = new URL('.', import.meta.url);
const sites = JSON.parse(readFileSync(process.env.WATCH_SITES || new URL('sites.json', here), 'utf8')), wait = ms => new Promise(r => setTimeout(r, ms));
const sast = d => new Date(d).toLocaleString('en-ZA', { timeZone: 'Africa/Johannesburg', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
async function look(s) { // null when the site is fine, otherwise what is wrong
  try {
    const r = await fetch(s.url || `https://${s.host}/`, { redirect: 'follow', signal: AbortSignal.timeout(25000), headers: { 'user-agent': 'Scatternet66-Watch (+https://scatternet66.com)' } }), t = await r.text();
    if (!r.ok) return `The site answered with error ${r.status}.`;
    return s.expect && !t.toLowerCase().includes(s.expect.toLowerCase()) ? `The site answers, but the page doesn’t mention “${s.expect}”. It may be showing the wrong page.` : null;
  } catch (e) {
    const c = e?.cause?.code || e?.name || '';
    return /CERT|SSL|TLS|SIGNED/.test(c) ? 'The site’s security certificate has a problem, so browsers will warn visitors.' : /ENOTFOUND|EAI_AGAIN/.test(c) ? 'The site’s name can’t be found. Check the domain and its settings.' : /Timeout|TIMEDOUT/.test(c) ? 'The site did not answer in time.' : 'The site could not be reached.';
  }
}
async function gh(method, path, body) {
  const r = await fetch(`${API}/repos/${repo}/${path}`, { method, headers: { authorization: `Bearer ${GITHUB_TOKEN}`, accept: 'application/vnd.github+json', 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  if (!r.ok) throw new Error(`GitHub ${method} ${path}: ${r.status} ${(await r.text()).slice(0, 200)}`); return r.json();
}
let bad = new Map(); const try1 = async list => new Map((await Promise.all(list.map(async s => [s, await look(s)]))).filter(x => x[1]));
bad = await try1(sites); for (let i = 0; i < 2 && bad.size; i++) { await wait(GAP); bad = await try1([...bad.keys()]); }
// If neutral sites can't be reached either, the fault is on this side, so stay quiet.
if (bad.size) { const c = await Promise.all((process.env.WATCH_CONTROL || 'https://example.com/ https://www.wikipedia.org/').split(' ').map(url => look({ url }))); if (c.every(Boolean)) { console.log('No internet from here. No alerts sent.'); process.exit(0); } }
const open = (await gh('GET', 'issues?state=open&labels=watchman&per_page=100')).filter(i => !i.pull_request), titleOf = h => `Site down: ${h}`, now = Date.now();
const raise = (title, body) => gh('POST', 'issues', { title, body: `@${owner}\n\n${body}`, labels: ['watchman'], assignees: [owner] });
for (const s of sites) {
  const why = bad.get(s), was = open.find(i => i.title === titleOf(s.host)); console.log(s.host, why || 'fine');
  if (why && !was) await raise(titleOf(s.host), `**${s.host} is down.** ${why}\n\nFirst seen at ${sast(now)}, South African time, after three tries.\n\n${s.copy ? `Its spare copy is ready: ${s.copy}\nThe site’s own address only shows that copy once the domain is redirected to it.` : 'This site has no spare copy on Scatternet66 yet.'}\n\nYou’ll get one more message when it’s back.`);
  if (!why && was) { const m = Math.max(1, Math.round((now - new Date(was.created_at)) / 60000)); await gh('POST', `issues/${was.number}/comments`, { body: `**${s.host} is back** since about ${sast(now)}. It was down for about ${m < 90 ? m + ' minutes' : Math.round(m / 60) + ' hours'}.\n\nIf the domain was redirected to the spare copy, it can now be pointed back.` }); await gh('PATCH', `issues/${was.number}`, { state: 'closed' }); }
}
for (const i of open) if (i.title.startsWith('Test alert')) await gh('PATCH', `issues/${i.number}`, { state: 'closed' });
if (DRILL === 'true') await raise('Test alert from your watchman', 'This is only a test. **None of your sites is down.**\n\nIf this reached your email, alerts work. It closes by itself at the next check.');
// GitHub stops timers in a repository that stays unchanged for 60 days, so a date is written here once a month.
const f = new URL('last-month.txt', here), month = new Date().toISOString().slice(0, 7); if (!existsSync(f) || readFileSync(f, 'utf8').trim() !== month) writeFileSync(f, month + '\n');
