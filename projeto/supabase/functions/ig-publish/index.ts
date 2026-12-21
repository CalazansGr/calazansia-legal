import { createClient } from 'jsr:@supabase/supabase-js@2';

const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
let S: Record<string, string> = {};
const sec = (k: string) => S[k] ?? Deno.env.get(k) ?? '';
const base = () => sec('IG_API_BASE') || 'https://graph.instagram.com/v23.0';

async function call(path: string, body?: Record<string, unknown>) {
  const h = { 'Content-Type': 'application/json', Authorization: `Bearer ${sec('IG_TOKEN')}` };
  const r = await fetch(`${base()}/${path}`, body ? { method: 'POST', headers: h, body: JSON.stringify(body) } : { headers: h });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(JSON.stringify(j));
  return j;
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function signed(path: string) {
  const { data, error } = await db.storage.from('outbox').createSignedUrl(path, 3600);
  if (error || !data) throw new Error('sem arquivo no outbox: ' + error?.message);
  return data.signedUrl;
}

async function waitFinished(id: string) {
  for (let i = 0; i < 24; i++) {
    const s = await call(`${id}?fields=status_code`);
    if (s.status_code === 'FINISHED') return;
    if (s.status_code === 'ERROR' || s.status_code === 'EXPIRED') throw new Error('container ' + s.status_code);
    await sleep(5000);
  }
  throw new Error('container demorou demais');
}

async function publish(post: any) {
  const uid = sec('IG_USER_ID');
  const params: Record<string, unknown> = { caption: post.caption ?? '' };
  if (post.ai_label) params.is_ai_generated = true;

  if (post.format === 'carousel') {
    const paths: string[] = post.outbox_paths?.length ? post.outbox_paths : [post.outbox_path];
    if (paths.length < 2) throw new Error('carrossel precisa de 2 ou mais imagens');
    const kids: string[] = [];
    for (const p of paths) {
      const k = await call(`${uid}/media`, { image_url: await signed(p), is_carousel_item: true });
      await waitFinished(k.id);
      kids.push(k.id);
    }
    params.media_type = 'CAROUSEL';
    params.children = kids.join(',');
  } else {
    const url = await signed(post.outbox_path);
    const isVideo = /\.mp4$/i.test(post.outbox_path);
    if (post.format === 'story') { params.media_type = 'STORIES'; params[isVideo ? 'video_url' : 'image_url'] = url; }
    else if (isVideo) { params.media_type = 'REELS'; params.video_url = url; }
    else { params.image_url = url; }
  }

  const c = await call(`${uid}/media`, params);
  await waitFinished(c.id);
  const pub = await call(`${uid}/media_publish`, { creation_id: c.id });
  const info = await call(`${pub.id}?fields=permalink`).catch(() => ({}));
  return { id: pub.id as string, permalink: info.permalink as string | undefined };
}

Deno.serve(async (req) => {
  const { data } = await db.from('secrets').select('key,value');
  S = Object.fromEntries((data ?? []).map((r) => [r.key, r.value]));
  const secret = sec('CRON_SECRET');
  if (!secret || req.headers.get('x-cron-secret') !== secret) return new Response('forbidden', { status: 403 });

  const { data: st } = await db.from('settings').select('key,value').in('key', ['paused']);
  const cfg = Object.fromEntries((st ?? []).map((r) => [r.key, r.value]));
  if (cfg.paused === true) return Response.json({ skipped: 'paused' });
  if (!sec('IG_TOKEN') || !sec('IG_USER_ID')) return Response.json({ skipped: 'sem credenciais' });

  const nowIso = new Date().toISOString();
  await db.from('posts').update({ status: 'expired' }).in('status', ['approved', 'scheduled']).lt('expires_at', nowIso);

  const { data: due } = await db.from('posts').select('*').eq('status', 'scheduled').lte('scheduled_at', nowIso)
    .not('outbox_path', 'is', null).order('scheduled_at').limit(1);
  if (!due?.length) return Response.json({ published: 0 });
  const post = due[0];
  const { data: lock } = await db.from('posts').update({ status: 'publishing' }).eq('id', post.id).eq('status', 'scheduled').select('id');
  if (!lock?.length) return Response.json({ published: 0 });
  try {
    const r = await publish(post);
    const files: string[] = [post.outbox_path, ...(post.outbox_paths ?? [])].filter(Boolean);
    // TikTok: se a conta esta conectada, o video dele (o proprio reel, ou o slideshow do carrossel) fica no outbox ate o tt-publish enviar
    const ttFile: string | null = post.tt_outbox_path || (post.format === 'reel' && /\.mp4$/i.test(post.outbox_path ?? '') ? post.outbox_path : null);
    const wantTT = !!(sec('TT_REFRESH_TOKEN') && ttFile && post.format !== 'story');
    await db.from('posts').update({
      status: 'published', published_at: new Date().toISOString(), ig_media_id: r.id, ig_permalink: r.permalink ?? null, error: null, outbox_path: null, outbox_paths: null,
      ...(wantTT ? { tt_status: 'pending', tt_outbox_path: ttFile, tt_error: null } : {}),
    }).eq('id', post.id);
    await db.storage.from('outbox').remove([...new Set(files)].filter((f) => !(wantTT && f === ttFile)));
    await db.from('events').insert({ kind: 'published', detail: { post: post.id, media: r.id } });
    return Response.json({ published: 1, id: r.id });
  } catch (e) {
    await db.from('posts').update({ status: 'failed', error: String(e).slice(0, 500) }).eq('id', post.id);
    await db.from('events').insert({ kind: 'publish_failed', detail: { post: post.id, e: String(e).slice(0, 500) } });
    return Response.json({ error: String(e) }, { status: 500 });
  }
});
