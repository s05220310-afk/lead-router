export async function fire(env, transactionId, eventId) {
  if (!env.EF_TRACKING_DOMAIN || !env.EF_NID) return { ok: false, detail: 'Everflow not configured' };
  const base = env.EF_TRACKING_DOMAIN.includes('://') ? env.EF_TRACKING_DOMAIN : `https://${env.EF_TRACKING_DOMAIN}`;
  const q = new URLSearchParams({ nid: env.EF_NID, transaction_id: transactionId });
  if (eventId) q.set('adv_event_id', String(eventId));
  if (env.EF_VERIFICATION_TOKEN) q.set('verification_token', env.EF_VERIFICATION_TOKEN);
  try {
    const res = await fetch(`${base}/?${q}`, { signal: AbortSignal.timeout(10000) });
    return { ok: res.ok, detail: `HTTP ${res.status} ${(await res.text()).slice(0, 200)}` };
  } catch (e) { return { ok: false, detail: String(e) }; }
}
