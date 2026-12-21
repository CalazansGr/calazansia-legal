import { createClient } from 'jsr:@supabase/supabase-js@2';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
let S: Record<string, string> = {};
const sec = (k: string) => S[k] ?? Deno.env.get(k) ?? '';
const base = () => sec('IG_API_BASE') || 'https://graph.instagram.com/v23.0';

async function insights(mediaId: string) {
  const out: Record<string, number | null> = {};
  for (const m of ['views', 'likes', 'comments', 'saves', 'shares', 'reach']) {
    const r = await fetch(`${base()}/${mediaId}/insights?metric=${m}`, { headers: { Authorization: `Bearer ${sec('IG_TOKEN')}` } });
    const j = await r.json().catch(() => ({}));
    out[m] = r.ok ? (j.data?.[0]?.values?.[0]?.value ?? null) : null;
  }
  return out;
}

Deno.serve(async (req) => {
  const { data: sd } = await db.from('secrets').select('key,value');
  S = Object.fromEntries((sd ?? []).map((r) => [r.key, r.value]));
  const secret = sec('CRON_SECRET');
  if (!secret || req.headers.get('x-cron-secret') !== secret) return new Response('forbidden', { status: 403 });
  if (!sec('IG_TOKEN')) return Response.json({ skipped: 'sem credenciais' });
  const { data: posts } = await db.from('posts').select('id,ig_media_id,published_at').eq('status', 'published').not('ig_media_id', 'is', null)
    .gte('published_at', new Date(Date.now() - 4 * 86400_000).toISOString());
  let saved = 0;
  for (const p of posts ?? []) {
    const ageH = (Date.now() - new Date(p.published_at).getTime()) / 3600_000;
    const label = ageH >= 72 ? '72h' : ageH >= 24 ? '24h' : ageH >= 1 ? '1h' : null;
    if (!label) continue;
    const { data: have } = await db.from('post_metrics').select('id').eq('post_id', p.id).eq('window_label', label).maybeSingle();
    if (have) continue;
    const m = await insights(p.ig_media_id);
    await db.from('post_metrics').insert({ post_id: p.id, window_label: label, ...m });
    saved++;
  }
  return Response.json({ saved });
});
