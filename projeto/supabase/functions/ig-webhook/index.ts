import { createClient } from 'jsr:@supabase/supabase-js@2';

// Credenciais vem da tabela secrets (salvas pelo painel / ig-subscribe) ou de variaveis de ambiente.
const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
let S: Record<string, string> = {};
async function loadSecrets() {
  const { data } = await db.from('secrets').select('key,value');
  S = Object.fromEntries((data ?? []).map((r) => [r.key, r.value]));
}
const sec = (k: string) => S[k] ?? Deno.env.get(k) ?? '';
const base = () => sec('IG_API_BASE') || 'https://graph.facebook.com/v27.0';
// Login pelo Facebook: responder e mandar DM com o token da Pagina (salvo pelo ig-subscribe)
const tok = () => sec('PAGE_TOKEN') || sec('IG_TOKEN');
const norm = (s: string) => (s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();

async function validSignature(req: Request, body: string): Promise<boolean> {
  const secret = sec('APP_SECRET');
  const sig = req.headers.get('x-hub-signature-256');
  if (!secret || !sig) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(body));
  const hex = 'sha256=' + [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return hex === sig;
}

const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)];

async function ig(path: string, body: Record<string, unknown>) {
  const r = await fetch(`${base()}/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${tok()}` },
    body: JSON.stringify(body),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j?.error?.message ?? JSON.stringify(j));
  return j;
}

// DM: tenta /{ig-id}/messages e, se falhar, me/messages (token de Pagina)
async function sendMsg(body: Record<string, unknown>) {
  let last: unknown = null;
  for (const p of [`${sec('IG_USER_ID')}/messages`, 'me/messages']) {
    try { return await ig(p, body); } catch (e) { last = e; }
  }
  throw last ?? new Error('falha ao enviar');
}

// ===== DM com botao e so para quem segue =====
// 1) comentario com a palavra: resposta publica + DM ja com o texto e os links (o botao postback nao chegava aqui).
// 2) toque no botao (ou qualquer resposta na DM): confere se a pessoa segue o perfil.
//    Segue: manda a entrega (dm_text sem a abertura) e os links como botoes. Nao segue: pede para seguir,
//    com botao para o perfil e "Ja segui" (confere de novo). Se a API nao disser, entrega (nao trava ninguem).
const PERFIL = 'https://www.instagram.com/guilhermecalazans.ia/';
type Link = { label: string; url: string };
const paragrafos = (t: string) => (t || '').split(/\n\s*\n/).map((x) => x.trim()).filter(Boolean);
const soUrl = (l: string) => /^\s*(\S+\s)?https?:\/\/\S+\s*$/.test(l) && l.trim().split(/\s+/).length <= 2;
function linksDa(rule: any): Link[] {
  const ls = ((rule.links ?? []) as any[]).map((l) => typeof l === 'string' ? { label: '', url: l } : l).filter((l) => l?.url);
  const doTexto = [...String(rule.dm_text ?? '').matchAll(/https?:\/\/[^\s)]+/g)].map((m) => ({ label: '', url: m[0] }));
  const out: Link[] = [];
  for (const l of [...ls, ...doTexto]) if (!out.some((o) => o.url === l.url)) out.push(l);
  return out.map((l) => ({ url: l.url, label: l.label || l.url.replace(/^https?:\/\/(www\.)?/, '').split('/').filter(Boolean).pop() || 'Abrir' }));
}
const titulo = (s: string) => (s.length > 20 ? s.slice(0, 19) + '…' : s);
const botoes = (texto: string, bts: any[]) => ({ attachment: { type: 'template', payload: { template_type: 'button', text: texto.slice(0, 640), buttons: bts } } });
const erro = (e: unknown) => String((e as Error)?.message ?? e);

async function pausado() {
  const { data } = await db.from('settings').select('value').eq('key', 'paused').single();
  return data?.value === true;
}

async function segue(igsid: string): Promise<boolean | null> {
  try {
    const r = await fetch(`${base()}/${igsid}?fields=is_user_follow_business`, { headers: { Authorization: `Bearer ${tok()}` } });
    const j = await r.json();
    return typeof j?.is_user_follow_business === 'boolean' ? j.is_user_follow_business : null;
  } catch { return null; }
}

async function entregar(rule: any, para: string) {
  const ps = paragrafos(rule.dm_text);
  const corpo = ps.slice(1).map((p) => p.split('\n').filter((l) => !soUrl(l)).join('\n').trim()).filter(Boolean).join('\n\n');
  const links = linksDa(rule);
  if (corpo) await sendMsg({ recipient: { id: para }, message: { text: corpo } });
  try {
    for (let i = 0; i < links.length; i += 3) {
      const grupo = links.slice(i, i + 3);
      await sendMsg({ recipient: { id: para }, message: botoes(i ? 'Mais aqui 👇' : 'Toca aqui pra abrir 👇',
        grupo.map((l) => ({ type: 'web_url', url: l.url, title: titulo(l.label) }))) });
    }
  } catch {
    if (links.length) await sendMsg({ recipient: { id: para }, message: { text: links.map((l) => `${l.label}: ${l.url}`).join('\n') } });
  }
}

// dm_text inteiro + links cadastrados que ainda nao estao no texto (limite da DM: 1000 caracteres)
function textoCompleto(rule: any): string {
  let dm = String(rule.dm_text ?? '');
  const extra = linksDa(rule).filter((l) => !dm.includes(l.url));
  if (extra.length) dm += '\n\n' + extra.map((l) => `${l.label}: ${l.url}`).join('\n');
  return dm.slice(0, 1000);
}

async function handleComment(v: any) {
  const commentId: string = v.id;
  const mediaId: string | undefined = v.media?.id;
  const text = norm(v.text ?? '');
  const fromId: string | undefined = v.from?.id;
  if (!commentId || !mediaId) return;
  if (fromId && fromId === sec('IG_USER_ID')) return;
  if (await pausado()) return;

  const { data: post } = await db.from('posts').select('id').eq('ig_media_id', mediaId).maybeSingle();
  if (!post) { await db.from('events').insert({ kind: 'comment_no_post', detail: { mediaId, commentId } }); return; }
  const { data: rules } = await db.from('automations').select('*').eq('post_id', post.id).eq('enabled', true).eq('trigger', 'comment');
  for (const rule of rules ?? []) {
    const kws: string[] = (rule.keywords ?? []).map((k: string) => norm(k));
    const hit = rule.match_mode === 'any' || kws.some((k) => rule.match_mode === 'exact' ? text === k : text.includes(k));
    if (!hit) continue;

    const { data: del, error } = await db.from('deliveries')
      .insert({ automation_id: rule.id, comment_id: commentId, commenter_id: fromId ?? null }).select('id').single();
    if (error || !del) continue;

    // O toque no botao (postback) nao chega no webhook: o link vai direto na primeira DM, sempre.
    const errs: string[] = [];
    let dmOk = false;
    try { await sendMsg({ recipient: { comment_id: commentId }, message: { text: textoCompleto(rule) } }); dmOk = true; }
    catch (e) { errs.push('DM: ' + erro(e)); }
    if (rule.public_replies?.length) {
      try { await ig(`${commentId}/replies`, { message: pick(rule.public_replies) }); }
      catch (e) { errs.push('Resposta: ' + erro(e)); }
    }
    await db.from('deliveries').update(dmOk
      ? { status: 'sent', sent_at: new Date().toISOString(), error: errs.length ? errs.join(' | ').slice(0, 500) : null }
      : { status: 'failed', error: errs.join(' | ').slice(0, 500) }).eq('id', del.id);
  }
}

async function handleMessaging(m: any) {
  const de: string | undefined = m?.sender?.id;
  if (!de || de === sec('IG_USER_ID') || m?.message?.is_echo) return;
  const payload: string = m?.postback?.payload ?? m?.message?.quick_reply?.payload ?? '';
  let rule: any = null;
  if (payload.startsWith('LINK:')) {
    const { data } = await db.from('automations').select('*').eq('id', payload.slice(5)).eq('enabled', true).maybeSingle();
    rule = data;
  } else if (m?.message?.text) {
    // respondeu na DM sem tocar no botao: vale se tem uma entrega esperando para essa pessoa
    const { data } = await db.from('deliveries').select('automation_id').eq('commenter_id', de).eq('status', 'aguardando')
      .gte('created_at', new Date(Date.now() - 7 * 864e5).toISOString()).order('created_at', { ascending: false }).limit(1).maybeSingle();
    if (data) rule = (await db.from('automations').select('*').eq('id', data.automation_id).eq('enabled', true).maybeSingle()).data;
  }
  if (!rule || (await pausado())) return;

  const f = await segue(de);
  try {
    if (f === false) {
      await sendMsg({ recipient: { id: de }, message: botoes('Quase lá! 😉 O link é só pra quem me segue.\n\nMe segue aqui no @guilhermecalazans.ia e depois toca em "Já segui" que eu te mando na hora 👇',
        [{ type: 'web_url', url: PERFIL, title: 'Seguir' }, { type: 'postback', title: 'Já segui ✅', payload: `LINK:${rule.id}` }]) });
      return;
    }
    await entregar(rule, de);
    await db.from('deliveries').update({ status: 'sent', sent_at: new Date().toISOString() })
      .eq('automation_id', rule.id).eq('commenter_id', de);
  } catch (e) {
    await db.from('events').insert({ kind: 'dm_error', detail: { automation: rule.id, segue: f, e: erro(e).slice(0, 300) } });
  }
}

Deno.serve(async (req) => {
  await loadSecrets();
  const url = new URL(req.url);
  if (req.method === 'GET') {
    const vt = sec('VERIFY_TOKEN');
    const ok = !!vt && url.searchParams.get('hub.mode') === 'subscribe' && url.searchParams.get('hub.verify_token') === vt;
    return ok ? new Response(url.searchParams.get('hub.challenge') ?? '') : new Response('forbidden', { status: 403 });
  }
  const body = await req.text();
  if (!(await validSignature(req, body))) return new Response('bad signature', { status: 401 });
  try {
    const payload = JSON.parse(body);
    for (const entry of payload.entry ?? []) {
      for (const ch of entry.changes ?? []) {
        if (ch.field === 'comments' || ch.field === 'live_comments') await handleComment(ch.value);
        if (ch.field === 'messages' || ch.field === 'messaging_postbacks') await handleMessaging(ch.value);
      }
      for (const m of entry.messaging ?? []) await handleMessaging(m);
    }
  } catch (e) {
    await db.from('events').insert({ kind: 'webhook_error', detail: { e: String(e) } });
  }
  return new Response('ok');
});
