// Any other company's API, described in the admin panel instead of in code.
export const fill = (text, values) => text.replace(/\{(\w+)\}/g, (m, k) => (Object.hasOwn(values, k) ? values[k] ?? '' : m));

export async function send(env, lead, site, integration) {
  const values = { ...lead, lead_id: lead.id, site: lead.page, offer_id: site.offerId, country: site.country, lang: site.lang };
  const fields = {};
  for (const line of String(integration.fields || '').split('\n')) {
    const at = line.indexOf('=');
    if (at < 1) continue;
    let value = line.slice(at + 1).trim();
    // {secret:NAME_TOKEN} reads a Cloudflare secret. Only names ending _TOKEN, so the panel password can't be sent out.
    const secret = value.match(/^\{secret:([A-Z0-9_]+_TOKEN)\}$/);
    if (secret) {
      if (!env[secret[1]]) return { state: 'retry', detail: `${secret[1]} is not set in Cloudflare` };
      value = env[secret[1]];
    } else value = fill(value, values);
    fields[line.slice(0, at).trim()] = value;
  }
  const opts = { signal: AbortSignal.timeout(10000) };
  let url = integration.url;
  if (integration.method === 'GET') url += (url.includes('?') ? '&' : '?') + new URLSearchParams(fields);
  else if (integration.format === 'json') Object.assign(opts, { method: 'POST', body: JSON.stringify(fields), headers: { 'Content-Type': 'application/json' } });
  else Object.assign(opts, { method: 'POST', body: new URLSearchParams(fields) });
  const res = await fetch(url, opts);
  if (res.status >= 500) return { state: 'retry', detail: `HTTP ${res.status}` };
  const text = await res.text();
  if (!res.ok || (integration.successText && !text.includes(integration.successText)))
    return { state: 'rejected_by_api', detail: `HTTP ${res.status} ${text.slice(0, 200)}` };
  let buyerId = null;
  try { const id = String(integration.idField || '').split('.').filter(Boolean).reduce((o, k) => o?.[k], JSON.parse(text)); if (id != null && typeof id !== 'object') buyerId = String(id); } catch {}
  return { state: 'sent', buyerId };
}
