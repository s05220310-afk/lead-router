import { STAGES } from './config.js';
import * as settings from './settings.js';
import * as webvork from './buyers/webvork.js';
import * as custom from './buyers/custom.js';
import * as everflow from './everflow.js';
import panel from './admin.html';

const BUYERS = { webvork, custom };
const TRACK = ['transaction_id', 'affid', 'oid', 'sub1', 'sub2', 'sub3', 'sub4', 'sub5', 'source_id', 'fbclid', 'gclid', 'gbraid', 'wbraid', 'ttclid'];
const MAX_TRIES = 12;

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS leads (id TEXT PRIMARY KEY, created TEXT NOT NULL, page TEXT NOT NULL, name TEXT, phone TEXT NOT NULL,
    ip TEXT, ${TRACK.map(k => k + ' TEXT').join(', ')}, state TEXT NOT NULL, buyer_id TEXT, status TEXT, tries INTEGER NOT NULL DEFAULT 0, detail TEXT)`,
  `CREATE INDEX IF NOT EXISTS leads_phone ON leads (page, phone)`,
  `CREATE INDEX IF NOT EXISTS leads_buyer ON leads (buyer_id)`,
  `CREATE TABLE IF NOT EXISTS events (lead_id TEXT NOT NULL, stage TEXT NOT NULL, event_id INTEGER NOT NULL, created TEXT NOT NULL,
    sent INTEGER NOT NULL DEFAULT 0, tries INTEGER NOT NULL DEFAULT 0, detail TEXT, PRIMARY KEY (lead_id, stage))`,
  `CREATE TABLE IF NOT EXISTS pings (lead_id TEXT NOT NULL, stage TEXT NOT NULL, url TEXT NOT NULL, sent INTEGER NOT NULL DEFAULT 0,
    tries INTEGER NOT NULL DEFAULT 0, detail TEXT, PRIMARY KEY (lead_id, stage, url))`,
  `CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)`,
];
let ready;
const init = env => ready ||= env.DB.batch(SCHEMA.map(s => env.DB.prepare(s))).catch(e => { ready = null; throw e; });

const json = (body, status = 200, headers = {}) => Response.json(body, { status, headers });
const clean = (v, n = 200) => String(v ?? '').trim().slice(0, n);

// Digits only, with the country code in front: "+39 312 345 6789", "0039312…" and "312…" all match.
export function normalisePhone(raw, dial) {
  let s = clean(raw, 30).replace(/[^\d+]/g, '');
  const intl = s.startsWith('+') || s.startsWith('00');
  s = s.replace(/^\+|^00/, '').replace(/\+/g, '');
  if (!intl && !(s.startsWith(dial) && s.length > 10)) s = dial + s;
  return s.length >= dial.length + 6 && s.length <= 15 ? '+' + s : null;
}

const claim = (env, id, from) => env.DB.prepare(`UPDATE leads SET state='sending' WHERE id=? AND state=?`).bind(id, from).run();

async function forward(env, id, from) {
  if (!(await claim(env, id, from)).meta.changes) return;      // someone else is already sending it
  const lead = await env.DB.prepare(`SELECT * FROM leads WHERE id=?`).bind(id).first();
  const cfg = await settings.load(env);
  const site = cfg.sites[lead.page], integration = site && cfg.integrations[site.integration];
  let r;
  if (!integration) r = { state: 'retry', detail: 'No integration set for this site' };
  else try { r = await BUYERS[integration.type].send(env, lead, site, integration); }
  catch (e) {
    // A timeout may mean the buyer did receive it, so don't resend blindly.
    r = { state: e.name === 'TimeoutError' ? 'check' : 'retry', detail: String(e) };
  }
  const tries = lead.tries + 1;
  const state = r.state === 'retry' && tries >= MAX_TRIES ? 'check' : r.state;
  await env.DB.prepare(`UPDATE leads SET state=?, buyer_id=?, detail=?, tries=? WHERE id=?`)
    .bind(state, r.buyerId || null, r.detail || null, tries, id).run();
  if (state === 'sent') await queueEvent(env, lead, 'lead');
}

// Everything that should fire when a lead reaches a stage: Everflow and any extra postback links.
async function queueEvent(env, lead, stage) {
  const cfg = await settings.load(env);
  const p = cfg.sites[lead.page]?.postbacks?.[stage];
  if (!p) return;
  if (p.everflow !== 'off' && lead.transaction_id) {
    await env.DB.prepare(`INSERT OR IGNORE INTO events (lead_id, stage, event_id, created) VALUES (?,?,?,?)`)
      .bind(lead.id, stage, p.everflow === 'main' ? 0 : Number(p.everflow), new Date().toISOString()).run();
    await sendEvent(env, lead.id, stage);
  }
  const values = {};
  for (const [k, v] of Object.entries({ ...lead, lead_id: lead.id, site: lead.page, stage })) values[k] = encodeURIComponent(v ?? '');
  for (const template of p.urls || []) {
    const url = custom.fill(template, values);
    await env.DB.prepare(`INSERT OR IGNORE INTO pings (lead_id, stage, url) VALUES (?,?,?)`).bind(lead.id, stage, url).run();
    await sendPing(env, lead.id, stage, url);
  }
}

async function sendEvent(env, leadId, stage) {
  // sent: 0 waiting, 2 in progress, 1 done. Claiming first stops double conversions.
  const c = await env.DB.prepare(`UPDATE events SET sent=2 WHERE lead_id=? AND stage=? AND sent=0`).bind(leadId, stage).run();
  if (!c.meta.changes) return;
  const e = await env.DB.prepare(`SELECT e.*, l.transaction_id FROM events e JOIN leads l ON l.id=e.lead_id WHERE lead_id=? AND stage=?`).bind(leadId, stage).first();
  const r = await everflow.fire(env, (await settings.load(env)).everflow, e.transaction_id, e.event_id);
  await env.DB.prepare(`UPDATE events SET sent=?, tries=tries+1, detail=? WHERE lead_id=? AND stage=?`).bind(r.ok ? 1 : 0, r.detail, leadId, stage).run();
}

async function sendPing(env, leadId, stage, url) {
  const where = `lead_id=? AND stage=? AND url=?`;
  const c = await env.DB.prepare(`UPDATE pings SET sent=2 WHERE ${where} AND sent=0`).bind(leadId, stage, url).run();
  if (!c.meta.changes) return;
  let ok = false, detail;
  try { const res = await fetch(url, { signal: AbortSignal.timeout(10000) }); ok = res.ok; detail = `HTTP ${res.status}`; }
  catch (e) { detail = String(e); }
  await env.DB.prepare(`UPDATE pings SET sent=?, tries=tries+1, detail=? WHERE ${where}`).bind(ok ? 1 : 0, detail, leadId, stage, url).run();
}

async function postLead(req, env, ctx) {
  const origin = req.headers.get('Origin') || '';
  let b; try { b = JSON.parse((await req.text()).slice(0, 5000)); } catch { return json({ ok: false, error: 'bad_request' }, 400); }
  await init(env);
  const cfg = await settings.load(env);
  const page = Object.hasOwn(cfg.sites, b?.page) ? cfg.sites[b.page] : null;
  if (!page) return json({ ok: false, error: 'unknown_page' }, 400);
  if (!page.origins.includes('*') && !page.origins.includes(origin)) return json({ ok: false, error: 'origin_not_allowed' }, 403);
  const cors = { 'Access-Control-Allow-Origin': origin || '*', Vary: 'Origin' };
  if (b.website) return json({ ok: true }, 200, cors);           // honeypot: bots fill it in
  const phone = normalisePhone(b.phone, page.dialCode);
  if (!phone) return json({ ok: false, error: 'bad_phone' }, 400, cors);
  const since = new Date(Date.now() - 24 * 3600e3).toISOString();
  const dupe = await env.DB.prepare(`SELECT id FROM leads WHERE page=? AND phone=? AND created>? AND state!='rejected_by_api'`).bind(b.page, phone, since).first();
  if (dupe) return json({ ok: true, id: dupe.id, duplicate: true }, 200, cors);
  const id = crypto.randomUUID();
  const row = { id, created: new Date().toISOString(), page: b.page, name: clean(b.name, 80) || 'Unknown', phone, ip: req.headers.get('CF-Connecting-IP') || '', state: 'new' };
  for (const k of TRACK) row[k] = clean(b.tracking?.[k]) || null;
  const keys = Object.keys(row);
  await env.DB.prepare(`INSERT INTO leads (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`).bind(...keys.map(k => row[k])).run();
  ctx.waitUntil(forward(env, id, 'new'));                        // saved first, so the visitor never waits on the buyer
  return json({ ok: true, id }, 200, cors);
}

// The router makes its own postback key, so nothing has to be set up in Cloudflare.
async function ownKey(env) {
  await env.DB.prepare(`INSERT OR IGNORE INTO settings (key, value) VALUES ('postback_key', ?)`).bind(crypto.randomUUID().replaceAll('-', '')).run();
  return (await env.DB.prepare(`SELECT value FROM settings WHERE key='postback_key'`).first()).value;
}

async function postback(url, env, name) {
  const p = url.searchParams;
  await init(env);
  const key = p.get('key');
  // A POSTBACK_KEY secret also works if you set one.
  if (!key || (key !== env.POSTBACK_KEY && key !== await ownKey(env))) return new Response('Forbidden', { status: 403 });
  // We write these links ourselves, so the parameter names are ours. Only the values are the buyer's macros.
  const status = (p.get('status') || '').toLowerCase();
  if (!STAGES.includes(status)) return new Response('Unknown status', { status: 400 });
  const cfg = await settings.load(env);
  let lead = null;
  if (p.get('guid')) lead = await env.DB.prepare(`SELECT * FROM leads WHERE buyer_id=?`).bind(p.get('guid')).first();
  if (!lead && p.get('lead_id')) lead = await env.DB.prepare(`SELECT * FROM leads WHERE id=?`).bind(p.get('lead_id')).first();
  if (!lead && p.get('phone')) {
    const digits = p.get('phone').replace(/\D/g, '');
    if (digits.length >= 8) lead = await env.DB.prepare(`SELECT * FROM leads WHERE phone LIKE ? ORDER BY created DESC`).bind('%' + digits).first();
  }
  if (!lead || cfg.sites[lead.page]?.integration !== name) return new Response('Lead not found', { status: 404 });
  // A late "lead" notice must not overwrite a final answer.
  if (status !== 'lead' || !lead.status) await env.DB.prepare(`UPDATE leads SET status=? WHERE id=?`).bind(status, lead.id).run();
  await queueEvent(env, lead, status);
  return new Response('OK');
}

const isAdmin = (req, env) => {
  let pass; try { pass = atob((req.headers.get('Authorization') || '').replace(/^Basic /, '')).split(/:(.*)/s)[1]; } catch {}
  return !!env.ADMIN_KEY && pass === env.ADMIN_KEY;
};

async function admin(req, env, url) {
  if (!isAdmin(req, env)) return new Response('Login required', { status: 401, headers: { 'WWW-Authenticate': 'Basic realm="leads"' } });
  await init(env);
  const safe = { 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY' };
  if (url.pathname === '/admin/leads.csv') return exportCsv(env);
  if (url.pathname === '/admin') return new Response(panel, { headers: { ...safe, 'Content-Type': 'text/html; charset=utf-8' } });
  if (req.method === 'GET' && url.pathname === '/admin/api/data') {
    const { results } = await env.DB.prepare(`SELECT id, created, page, name, phone, transaction_id, state, status, buyer_id, detail FROM leads ORDER BY created DESC LIMIT 100`).all();
    return json({ config: await settings.load(env), leads: results, postbackKey: env.POSTBACK_KEY || await ownKey(env) }, 200, safe);
  }
  if (req.method !== 'POST') return new Response('Not found', { status: 404 });
  // The browser sends the password automatically, so refuse changes that come from another website.
  if (req.headers.get('Origin') !== url.origin) return new Response('Forbidden', { status: 403 });
  let body; try { body = await req.json(); } catch { return json({ ok: false, problems: ['Bad request'] }, 400); }
  if (url.pathname === '/admin/api/settings') {
    let problems; try { problems = settings.check(body); } catch { problems = ['Settings are incomplete']; }
    if (problems.length) return json({ ok: false, problems }, 400, safe);
    await env.DB.prepare(`INSERT INTO settings (key, value) VALUES ('config', ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value`).bind(JSON.stringify(body)).run();
    return json({ ok: true }, 200, safe);
  }
  if (url.pathname === '/admin/api/resend') {
    const r = await env.DB.prepare(`UPDATE leads SET state='retry', tries=0 WHERE id=? AND state IN ('rejected_by_api','check','retry')`).bind(clean(body.id)).run();
    if (r.meta.changes) await forward(env, clean(body.id), 'retry');
    return json({ ok: !!r.meta.changes }, 200, safe);
  }
  return new Response('Not found', { status: 404 });
}

async function exportCsv(env) {
  const { results } = await env.DB.prepare(`SELECT l.*, (SELECT group_concat(stage || ':' || CASE sent WHEN 1 THEN 'sent' ELSE 'pending' END, ' ') FROM events WHERE lead_id=l.id) AS everflow FROM leads l ORDER BY created DESC LIMIT 5000`).all();
  const cols = results[0] ? Object.keys(results[0]) : [];
  // Leading = + - @ would run as a formula in a spreadsheet.
  const cell = v => `"${String(v ?? '').replace(/^[=+\-@]/, "'$&").replace(/"/g, '""')}"`;
  return new Response([cols.join(','), ...results.map(r => cols.map(c => cell(r[c])).join(','))].join('\n'),
    { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="leads.csv"', 'Cache-Control': 'no-store' } });
}

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (url.pathname === '/lead') {
      if (req.method === 'OPTIONS') return new Response(null, { headers: { 'Access-Control-Allow-Origin': req.headers.get('Origin') || '', 'Access-Control-Allow-Methods': 'POST', 'Access-Control-Allow-Headers': 'Content-Type', Vary: 'Origin' } });
      if (req.method === 'POST') return postLead(req, env, ctx);
    }
    const m = url.pathname.match(/^\/postback\/([a-z0-9-]+)$/);
    if (m) return postback(url, env, m[1]);
    if (url.pathname === '/admin' || url.pathname.startsWith('/admin/')) return admin(req, env, url);
    return new Response('Not found', { status: 404 });
  },
  async scheduled(_c, env) {
    await init(env);
    const stale = new Date(Date.now() - 2 * 60e3).toISOString();
    // A send interrupted half way may have reached the buyer: flag it rather than resend.
    await env.DB.prepare(`UPDATE leads SET state='check', detail='Interrupted while sending' WHERE state='sending' AND created<?`).bind(stale).run();
    const { results } = await env.DB.prepare(`SELECT id, state FROM leads WHERE state='retry' OR (state='new' AND created<?) LIMIT 20`).bind(stale).all();
    for (const l of results) await forward(env, l.id, l.state);
    const ev = await env.DB.prepare(`SELECT lead_id, stage FROM events WHERE sent=0 AND tries<50 LIMIT 20`).all();
    for (const e of ev.results) await sendEvent(env, e.lead_id, e.stage);
    const pings = await env.DB.prepare(`SELECT lead_id, stage, url FROM pings WHERE sent=0 AND tries<20 LIMIT 10`).all();
    for (const p of pings.results) await sendPing(env, p.lead_id, p.stage, p.url);
  },
};
