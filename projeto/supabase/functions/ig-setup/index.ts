import { createClient } from 'jsr:@supabase/supabase-js@2';

const URL_ = Deno.env.get('SUPABASE_URL')!;
const admin = createClient(URL_, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const cors = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Content-Type': 'application/json' };
const out = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: cors });
const BASE = 'https://graph.facebook.com/v27.0';

// Depois de salvar a conta, inscreve no webhook (ig-subscribe). Nao bloqueia se falhar.
async function subscribe() {
  try {
    const { data } = await admin.from('secrets').select('value').eq('key', 'CRON_SECRET').single();
    if (!data?.value) return null;
    const r = await fetch(`${URL_}/functions/v1/ig-subscribe`, { method: 'POST', headers: { 'x-cron-secret': data.value } });
    const j = await r.json().catch(() => ({}));
    return j?.ok === true;
  } catch { return null; }
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  const auth = req.headers.get('Authorization') ?? '';
  if (!auth.startsWith('Bearer ')) return out({ ok: false, erro: 'sem login' }, 401);
  const asUser = createClient(URL_, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: auth } } });
  const { data: isAdm } = await asUser.rpc('is_admin');
  if (isAdm !== true) return out({ ok: false, erro: 'sem acesso' }, 403);

  const body = await req.json().catch(() => ({}));
  const manualId = String(body?.user_id ?? '').replace(/\D/g, '');
  const { data: rows } = await admin.from('secrets').select('key,value').eq('key', 'IG_TOKEN');
  const token = rows?.[0]?.value;
  if (!token) return out({ ok: false, erro: 'Salve o token primeiro.' });
  const get = async (p: string) => {
    const r = await fetch(`${BASE}/${p}`, { headers: { Authorization: `Bearer ${token}` } });
    return { status: r.status, j: await r.json().catch(() => ({})) };
  };
  const save = async (id: string) => {
    const now = new Date().toISOString();
    await admin.from('secrets').upsert([{ key: 'IG_USER_ID', value: id, updated_at: now }, { key: 'IG_API_BASE', value: BASE, updated_at: now }]);
  };

  if (manualId) {
    const r = await get(`${manualId}?fields=username`);
    if (r.status === 200 && r.j.username) { await save(manualId); const webhook = await subscribe(); return out({ ok: true, username: r.j.username, webhook }); }
    return out({ ok: false, precisaId: true, erro: 'Esse ID nao abriu com o token: ' + (r.j?.error?.message ?? '').slice(0, 200) });
  }

  // descoberta: quais contas esse token enxerga (resultado resumido, sem o token)
  const tentativas = ['me?fields=id,name', 'me/instagram_accounts?fields=id,username', 'me/accounts?fields=id,name,instagram_business_account', 'me/assigned_instagram_accounts?fields=id,username'];
  const diag: Record<string, unknown> = {};
  const achadas: { id: string; username?: string }[] = [];
  for (const t of tentativas) {
    const r = await get(t);
    diag[t] = r.status === 200 ? r.j : { erro: (r.j?.error?.message ?? '').slice(0, 150) };
    if (r.status === 200) for (const a of r.j?.data ?? []) if (a.username) achadas.push({ id: String(a.id), username: a.username });
  }
  await admin.from('events').insert({ kind: 'setup_diag', detail: diag });
  if (achadas.length === 1) {
    await save(achadas[0].id);
    const webhook = await subscribe();
    return out({ ok: true, username: achadas[0].username, webhook });
  }
  if (achadas.length > 1) return out({ ok: false, precisaId: true, erro: 'O token enxerga varias contas: ' + achadas.map((a) => '@' + a.username + ' (' + a.id + ')').join(', ') });
  return out({ ok: false, precisaId: true, erro: 'O token e valido, mas nao listou contas do Instagram.' });
});
