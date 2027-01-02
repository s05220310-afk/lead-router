import { defaults, STAGES } from './config.js';

export async function load(env) {
  const row = await env.DB.prepare(`SELECT value FROM settings WHERE key='config'`).first();
  return row ? JSON.parse(row.value) : defaults(env);
}

const isUrl = u => typeof u === 'string' && /^(https:\/\/|http:\/\/127\.0\.0\.1[:/])/.test(u);
const idOk = s => /^[a-z0-9-]{1,40}$/.test(s) && !['constructor', 'prototype'].includes(s);

// Returns a list of problems. An empty list means the settings are safe to save.
export function check(c) {
  const bad = [];
  if (!c || typeof c.sites !== 'object' || typeof c.integrations !== 'object' || !c.everflow) return ['Settings are incomplete'];
  for (const [id, i] of Object.entries(c.integrations)) {
    if (!idOk(id)) bad.push(`Integration ID "${id}": use small letters, numbers and dashes`);
    if (!['webvork', 'custom'].includes(i.type)) bad.push(`${id}: unknown type`);
    if (!isUrl(i.url)) bad.push(`${id}: the API address must start with https://`);
  }
  for (const [id, s] of Object.entries(c.sites)) {
    if (!idOk(id)) bad.push(`Site ID "${id}": use small letters, numbers and dashes`);
    if (!Object.hasOwn(c.integrations, s.integration)) bad.push(`${id}: choose an integration`);
    if (!/^\d{1,4}$/.test(s.dialCode)) bad.push(`${id}: dial code must be digits only, e.g. 39`);
    if (!Array.isArray(s.origins) || !s.origins.length) bad.push(`${id}: put * or at least one site address`);
    for (const stage of STAGES) {
      const p = s.postbacks?.[stage];
      if (!p || !/^(off|main|\d+)$/.test(p.everflow)) bad.push(`${id} / ${stage}: Everflow must be off, main or an event number`);
      for (const u of p?.urls || []) if (!isUrl(u)) bad.push(`${id} / ${stage}: postback links must start with https://`);
    }
  }
  return bad;
}
