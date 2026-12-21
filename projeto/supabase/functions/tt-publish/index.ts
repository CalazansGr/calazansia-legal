import { createClient } from 'jsr:@supabase/supabase-js@2';

// Publica no TikTok o que o Instagram ja publicou (posts.tt_status = 'pending').
// Modo 'direct' (TT_MODE): posta direto; so fica publico depois que o TikTok audita o app, antes disso vai privado.
// Modo 'draft' (padrao): manda para a caixa de entrada do app do TikTok; o Guilherme so toca em Publicar.
const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
let S: Record<string, string> = {};
const sec = (k: string) => S[k] ?? '';
const API = 'https://open.tiktokapis.com/v2';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function saveSecrets(o: Record<string, string>) {
  await db.from('secrets').upsert(Object.entries(o).map(([key, value]) => ({ key, value, updated_at: new Date().toISOString() })));
  Object.assign(S, o);
}

async function token(): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  if (sec('TT_ACCESS_TOKEN') && now < Number(sec('TT_EXPIRES_AT') || 0)) return sec('TT_ACCESS_TOKEN');
  const r = await fetch(`${API}/oauth/token/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_key: sec('TT_CLIENT_KEY'), client_secret: sec('TT_CLIENT_SECRET'), grant_type: 'refresh_token', refresh_token: sec('TT_REFRESH_TOKEN') }),
  });
  const j = await r.json().catch(() => ({}));
  if (!j.access_token) throw new Error('renovar token do TikTok: ' + JSON.stringify(j).slice(0, 200));
  await saveSecrets({
    TT_ACCESS_TOKEN: j.access_token,
    TT_REFRESH_TOKEN: j.refresh_token ?? sec('TT_REFRESH_TOKEN'),
    TT_EXPIRES_AT: String(now + Number(j.expires_in ?? 86400) - 120),
  });
  return j.access_token;
}

async function tt(path: string, body: unknown, tk: string) {
  const r = await fetch(`${API}/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=UTF-8', Authorization: `Bearer ${tk}` },
    body: JSON.stringify(body ?? {}),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || (j.error?.code && j.error.code !== 'ok')) throw new Error(`${j.error?.code ?? r.status}: ${j.error?.message ?? ''}`.slice(0, 300));
  return j.data ?? {};
}

async function enviar(post: any, tk: string): Promise<string> {
  const { data: blob, error } = await db.storage.from('outbox').download(post.tt_outbox_path);
  if (error || !blob) throw new Error('sem arquivo no outbox: ' + error?.message);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const size = bytes.length;
  const CH = 32 * 1024 * 1024;
  const total = Math.max(1, Math.floor(size / CH));
  const chunk = total === 1 ? size : CH; // o ultimo pedaco leva o resto
  const source_info = { source: 'FILE_UPLOAD', video_size: size, chunk_size: chunk, total_chunk_count: total };

  let init;
  if (sec('TT_MODE') === 'direct') {
    const ci = await tt('post/publish/creator_info/query/', {}, tk);
    const op: string[] = ci.privacy_level_options ?? ['SELF_ONLY'];
    const privacy = op.includes('PUBLIC_TO_EVERYONE') ? 'PUBLIC_TO_EVERYONE' : op[0];
    init = await tt('post/publish/video/init/', {
      post_info: { title: String(post.tt_caption || post.caption || '').slice(0, 2200), privacy_level: privacy, disable_duet: false, disable_comment: false, disable_stitch: false },
      source_info,
    }, tk);
  } else {
    init = await tt('post/publish/inbox/video/init/', { source_info }, tk);
  }

  for (let i = 0; i < total; i++) {
    const from = i * chunk;
    const to = i === total - 1 ? size : from + chunk;
    const r = await fetch(init.upload_url, {
      method: 'PUT',
      headers: { 'Content-Type': 'video/mp4', 'Content-Length': String(to - from), 'Content-Range': `bytes ${from}-${to - 1}/${size}` },
      body: bytes.slice(from, to),
    });
    if (!r.ok) throw new Error('upload ' + r.status + ' ' + (await r.text()).slice(0, 150));
  }
  return init.publish_id as string;
}

// devolve 'done' | 'wait'; erro se o TikTok recusou
async function conferir(post: any, tk: string): Promise<'done' | 'wait'> {
  for (let i = 0; i < 8; i++) {
    const s = await tt('post/publish/status/fetch/', { publish_id: post.tt_publish_id }, tk);
    if (s.status === 'PUBLISH_COMPLETE') { await fim(post, 'published'); return 'done'; }
    if (s.status === 'SEND_TO_USER_INBOX') { await fim(post, 'draft_sent'); return 'done'; }
    if (s.status === 'FAILED') throw new Error('TikTok recusou: ' + (s.fail_reason ?? 'sem motivo'));
    await sleep(5000);
  }
  return 'wait';
}

async function fim(post: any, st: 'published' | 'draft_sent') {
  await db.from('posts').update({ tt_status: st, tt_published_at: new Date().toISOString(), tt_error: null, tt_outbox_path: null }).eq('id', post.id);
  await db.storage.from('outbox').remove([post.tt_outbox_path]);
  await db.from('events').insert({ kind: 'tiktok_' + st, detail: { post: post.id, publish_id: post.tt_publish_id } });
}

Deno.serve(async (req) => {
  const { data } = await db.from('secrets').select('key,value');
  S = Object.fromEntries((data ?? []).map((r) => [r.key, r.value]));
  if (!sec('CRON_SECRET') || req.headers.get('x-cron-secret') !== sec('CRON_SECRET')) return new Response('forbidden', { status: 403 });
  const { data: st } = await db.from('settings').select('key,value').eq('key', 'paused');
  if (st?.[0]?.value === true) return Response.json({ skipped: 'paused' });
  if (!sec('TT_REFRESH_TOKEN') || !sec('TT_CLIENT_KEY')) return Response.json({ skipped: 'tiktok nao conectado' });

  // 1) um que ja foi enviado e esta sendo processado; 2) senao um novo
  const { data: busy } = await db.from('posts').select('*').eq('tt_status', 'publishing').not('tt_publish_id', 'is', null).limit(1);
  let post = busy?.[0];
  try {
    const tk = await token();
    if (post) {
      const r = await conferir(post, tk);
      return Response.json({ checked: post.id, r });
    }
    const { data: due } = await db.from('posts').select('*').eq('tt_status', 'pending').not('tt_outbox_path', 'is', null).order('published_at').limit(1);
    post = due?.[0];
    if (!post) return Response.json({ tiktok: 0 });
    const { data: lock } = await db.from('posts').update({ tt_status: 'publishing' }).eq('id', post.id).eq('tt_status', 'pending').select('id');
    if (!lock?.length) return Response.json({ tiktok: 0 });
    const id = await enviar(post, tk);
    post.tt_publish_id = id;
    await db.from('posts').update({ tt_publish_id: id }).eq('id', post.id);
    const r = await conferir(post, tk);
    return Response.json({ sent: post.id, r });
  } catch (e) {
    if (post) {
      await db.from('posts').update({ tt_status: 'failed', tt_error: String(e).slice(0, 500) }).eq('id', post.id);
      await db.from('events').insert({ kind: 'tiktok_failed', detail: { post: post.id, e: String(e).slice(0, 500) } });
    }
    return Response.json({ error: String(e) }, { status: 500 });
  }
});
