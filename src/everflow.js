export async function fire(env, ef, transactionId, eventId) {
  if (!ef.domain || !ef.nid) return { ok: false, detail: 'Everflow not configured' };
  const base = ef.domain.includes('://') ? ef.domain : `https://${ef.domain}`;
  const q = new URLSearchParams({ nid: ef.nid, transaction_id: transactionId });
  if (eventId) q.set('adv_event_id', String(eventId));
  if (env.EF_VERIFICATION_TOKEN) q.set('verification_token', env.EF_VERIFICATION_TOKEN);
  try {
    const res = await fetch(`${base}/?${q}`, { signal: AbortSignal.timeout(10000) });
    return { ok: res.ok, detail: `HTTP ${res.status} ${(await res.text()).slice(0, 200)}` };
  } catch (e) { return { ok: false, detail: String(e) }; }
}
