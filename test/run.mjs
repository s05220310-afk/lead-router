// End-to-end test against a fake buyer and a fake Everflow. Nothing real is contacted.
import http from 'node:http';
import { spawn, execSync } from 'node:child_process';
import fs from 'node:fs';
const hits = []; let buyerUp = true;
const fake = http.createServer((q, r) => { let b = ''; q.on('data', c => b += c); q.on('end', () => {
  hits.push({ url: q.url, body: b });
  if (q.url.startsWith('/buyer')) { if (!buyerUp) { r.statusCode = 503; return r.end(); } return r.end(JSON.stringify({ status: 'ok', guid: 'G-' + hits.length })); }
  r.end('success'); }); }).listen(8901);
const cfg = fs.readFileSync('src/config.js', 'utf8');
fs.writeFileSync('src/config.js', cfg);
fs.writeFileSync('.dev.vars', 'WEBVORK_TOKEN=t\nWEBVORK_URL=http://127.0.0.1:8901/buyer\nEF_TRACKING_DOMAIN=http://127.0.0.1:8901\nEF_NID=7\nPOSTBACK_KEY=pk\nADMIN_KEY=ak\nOTHER_TOKEN=othertoken\n');
const w = spawn('npx', ['wrangler', 'dev', '--port', '8902', '--test-scheduled', '--persist-to', '/tmp/lr-' + Date.now()], { stdio: 'ignore', detached: true });
const base = 'http://127.0.0.1:8902', wait = ms => new Promise(r => setTimeout(r, ms));
let fails = 0; const ok = (c, n) => { console.log(c ? 'PASS' : 'FAIL', n); if (!c) fails++; };
const post = (body, origin = 'https://cystinorm.com') => fetch(base + '/lead', { method: 'POST', headers: { Origin: origin }, body: JSON.stringify(body) }).then(async r => [r.status, await r.json()]);
try {
  for (let i = 0; i < 60; i++) { try { await fetch(base); break; } catch { await wait(500); } }
  const lead = { page: 'cystinorm-it', name: 'Giulia', phone: '312 345 6789', tracking: { transaction_id: 'TID1', affid: '5', sub1: 'x' } };
  let [s, j] = await post(lead); ok(s === 200 && j.ok, 'lead accepted'); await wait(1500);
  const sent = new URLSearchParams(hits.find(h => h.url === '/buyer').body);
  ok(sent.get('phone') === '+393123456789' && sent.get('utm_content') === 'TID1' && sent.get('country') === 'IT', 'buyer got the right fields');
  [s, j] = await post({ ...lead, phone: '+39 312 345 6789' }); ok(j.duplicate, 'repeat order is not sent twice');
  ok((await post(lead, 'https://test.example'))[0] === 200, 'accepted from any site');
  ok((await post({ ...lead, phone: '12' }))[0] === 400, 'bad phone refused');
  ok((await fetch(base + '/postback/webvork?key=no&guid=G-1&status=confirmed')).status === 403, 'postback needs the key');
  const guid = 'G-' + (hits.findIndex(h => h.url === '/buyer') + 1);
  for (let i = 0; i < 2; i++) await fetch(`${base}/postback/webvork?key=pk&guid=${guid}&status=confirmed`);
  const ef = hits.filter(h => h.url.startsWith('/?'));
  ok(ef.length === 1 && ef[0].url.includes('nid=7') && ef[0].url.includes('transaction_id=TID1'), 'Everflow told exactly once');
  buyerUp = false; await post({ ...lead, phone: '3330000000' }); await wait(1500);
  buyerUp = true; await fetch(base + '/__scheduled'); await wait(2000);
  const csv = await fetch(base + '/admin/leads.csv', { headers: { Authorization: 'Basic ' + btoa('a:ak') } }).then(r => r.text());
  ok((csv.match(/"sent"/g) || []).length === 2, 'lead sent on retry after buyer outage');
  const auth = { Authorization: 'Basic ' + btoa('a:ak') };
  ok((await fetch(base + '/admin')).status === 401, 'panel needs the password');
  const data = await fetch(base + '/admin/api/data', { headers: auth }).then(r => r.json());
  const c = data.config;
  c.integrations.other = { type: 'custom', url: 'http://127.0.0.1:8901/other', method: 'POST', format: 'json', fields: 'tel={phone}\nkey={secret:OTHER_TOKEN}\nbad={secret:ADMIN_KEY}', successText: 'success', idField: '' };
  c.sites['second-site'] = { ...structuredClone(c.sites['cystinorm-it']), integration: 'other' };
  c.sites['second-site'].postbacks.lead.urls = ['http://127.0.0.1:8901/ping?c={transaction_id}'];
  const save = (body, origin) => fetch(base + '/admin/api/settings', { method: 'POST', headers: { ...auth, Origin: origin }, body: JSON.stringify(body) });
  ok((await save(c, 'https://evil.example')).status === 403, 'other websites cannot change settings');
  ok((await save({ ...c, integrations: { x: { type: 'custom', url: 'ftp://x' } } }, base)).status === 400, 'broken settings are refused');
  ok((await save(c, base)).status === 200, 'settings save');
  await post({ ...lead, page: 'second-site' }); await wait(2000);
  const other = hits.find(h => h.url === '/other');
  ok(other && JSON.parse(other.body).key === 'othertoken' && !other.body.includes('"ak"'), 'custom integration gets its fields, not the panel password');
  ok(hits.some(h => h.url === '/ping?c=TID1'), 'extra postback fired');
} finally {
  process.kill(-w.pid); fake.close(); fs.writeFileSync('src/config.js', cfg); fs.unlinkSync('.dev.vars');
}
process.exit(fails ? 1 : 0);
