import { createClient } from 'jsr:@supabase/supabase-js@2';

// Inscreve a conta do Instagram no app, para a Meta mandar os webhooks (comentarios).
// - Token de Usuario do Sistema (login unificado): POST /{ig-id}/subscribed_apps com o proprio token.
// - Token com Pagina do Facebook: POST /{page}/subscribed_apps com o token da Pagina (como no outro projeto).
// Protegida pelo CRON_SECRET (public.chamar_funcao('ig-subscribe') ou ig-setup). Nunca devolve tokens.
const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const GRAPH = 'https://graph.facebook.com/v27.0';
const IGF = 'instagram_business_account{id,username}';

async function gget(path: string, token: string) {
  const sep = path.includes('?') ? '&' : '?';
  const r = await fetch(`${GRAPH}/${path}${sep}access_token=${encodeURIComponent(token)}`);
  return { ok: r.ok, j: await r.json().catch(() => ({})) };
}
async function gpost(path: string, token: string) {
  const sep = path.includes('?') ? '&' : '?';
  const r = await fetch(`${GRAPH}/${path}${sep}access_token=${encodeURIComponent(token)}`, { method: 'POST' });
  return { ok: r.ok, j: await r.json().catch(() => ({})) };
}
const errMsg = (j: any) => String(j?.error?.message ?? 'erro').slice(0, 200);

Deno.serve(async (req) => {
  const { data } = await db.from('secrets').select('key,value');
  const S: Record<string, string> = Object.fromEntries((data ?? []).map((r) => [r.key, r.value]));
  if (!S.CRON_SECRET || req.headers.get('x-cron-secret') !== S.CRON_SECRET) return new Response('forbidden', { status: 403 });
  const token = S.IG_TOKEN, igId = S.IG_USER_ID;
  if (!token || !igId) return Response.json({ ok: false, erro: 'sem IG_TOKEN ou IG_USER_ID' });
  const diag: string[] = [];
  let ok = false;
  const out: Record<string, unknown> = {};

  // 1) Login unificado: inscrever a conta do Instagram direto
  for (const fields of ['comments,live_comments,messages,messaging_postbacks', 'comments,live_comments,messages', 'comments,messages', 'comments']) {
    const r = await gpost(`${igId}/subscribed_apps?subscribed_fields=${fields}`, token);
    if (r.ok && r.j.success === true) { ok = true; out.instagram = { fields }; break; }
    diag.push(`ig subscribed_apps (${fields}): ${errMsg(r.j)}`);
  }
  const chk = await gget(`${igId}/subscribed_apps`, token);
  out.instagram_apps = chk.ok ? chk.j.data ?? chk.j : errMsg(chk.j);

  // 2) Se houver Pagina do Facebook ligada, inscrever tambem (como no outro projeto)
  for (const edge of ['me/accounts', 'me/assigned_pages']) {
    const r = await gget(`${edge}?fields=id,name,access_token,${IGF}&limit=100`, token);
    if (!r.ok) { diag.push(`${edge}: ${errMsg(r.j)}`); continue; }
    const p = (r.j.data ?? []).find((p: any) => p.instagram_business_account && p.access_token && String(p.instagram_business_account.id) === igId);
    if (!p) continue;
    const s = await gpost(`${p.id}/subscribed_apps?subscribed_fields=messages,messaging_postbacks,feed`, p.access_token);
    out.pagina = { nome: p.name, ok: s.ok, r: s.ok ? s.j : errMsg(s.j) };
    if (s.ok) {
      ok = true;
      const now = new Date().toISOString();
      await db.from('secrets').upsert([{ key: 'PAGE_TOKEN', value: p.access_token, updated_at: now }, { key: 'PAGE_ID', value: p.id, updated_at: now }]);
    }
    break;
  }

  const result = { ok, ...out, diag };
  await db.from('events').insert({ kind: ok ? 'subscribed' : 'subscribe_failed', detail: result });
  return Response.json(result);
});
