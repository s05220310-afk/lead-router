// WebVork connector. Every buyer file exports send() and readPostback().
export async function send(env, lead, page) {
  // Keep the lead waiting (not rejected) if the token is missing, so it goes out once the secret is added.
  if (!env.WEBVORK_TOKEN) return { state: 'retry', detail: 'WEBVORK_TOKEN is not set in Cloudflare' };
  const q = new URLSearchParams({
    token: env.WEBVORK_TOKEN, offer_id: page.offerId, name: lead.name, phone: lead.phone,
    country: page.country, lang: page.lang, ip: lead.ip || '',
    // WebVork's labels carry our tracking values
    utm_source: lead.page, utm_medium: lead.affid || '', utm_campaign: lead.sub1 || '',
    utm_content: lead.transaction_id || '', utm_term: lead.id,
  });
  const res = await fetch((env.WEBVORK_URL || 'https://api.webvork.com/v1/new-lead'), {
    method: 'POST', body: q, signal: AbortSignal.timeout(10000),
  });
  if (res.status >= 500) return { state: 'retry', detail: `HTTP ${res.status}` };
  const text = await res.text();
  let j; try { j = JSON.parse(text); } catch { return { state: 'check', detail: `Unreadable reply (HTTP ${res.status}): ${text.slice(0, 200)}` }; }
  if (j.status === 'ok' && j.guid) return { state: 'sent', buyerId: String(j.guid) };
  return { state: 'rejected_by_api', detail: String(j.msg || text).slice(0, 200) };
}

// We write the postback URL ourselves, so the parameter names are ours. Only the values are WebVork macros.
export function readPostback(p) {
  const word = (p.get('status') || '').toLowerCase();
  const status = { lead: 'lead', confirmed: 'confirmed', rejected: 'rejected', trash: 'trash' }[word];
  return { buyerId: p.get('guid'), leadId: p.get('lead_id'), phone: p.get('phone'), status };
}
