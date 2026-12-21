import { createClient } from 'jsr:@supabase/supabase-js@2';

// Volta do login do TikTok: troca o code pelos tokens e guarda em public.secrets.
// O state foi gerado pelo painel (tt_auth_url) e vale 10 min; sem ele ninguem conecta uma conta aqui.
const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
const REDIRECT = `${Deno.env.get('SUPABASE_URL')}/functions/v1/tt-auth`;
const txt = (s: string, status = 200) => new Response(s, { status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });

Deno.serve(async (req) => {
  const u = new URL(req.url);
  const code = u.searchParams.get('code');
  const state = u.searchParams.get('state');
  if (u.searchParams.get('error')) return txt('O TikTok recusou: ' + u.searchParams.get('error_description'), 400);
  if (!code || !state) return txt('Nada para fazer aqui.', 400);

  const { data } = await db.from('secrets').select('key,value').in('key', ['TT_CLIENT_KEY', 'TT_CLIENT_SECRET', 'TT_STATE']);
  const S = Object.fromEntries((data ?? []).map((r) => [r.key, r.value]));
  const [st, exp] = (S.TT_STATE ?? '').split('|');
  if (!st || st !== state || Date.now() / 1000 > Number(exp)) return txt('Link vencido ou invalido. Clique em Conectar TikTok de novo no painel.', 400);
  await db.from('secrets').delete().eq('key', 'TT_STATE');
  if (!S.TT_CLIENT_KEY || !S.TT_CLIENT_SECRET) return txt('Falta o Client key e o Client secret no painel.', 400);

  const r = await fetch('https://open.tiktokapis.com/v2/oauth/token/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_key: S.TT_CLIENT_KEY, client_secret: S.TT_CLIENT_SECRET, code, grant_type: 'authorization_code', redirect_uri: REDIRECT }),
  });
  const j = await r.json().catch(() => ({}));
  if (!j.access_token) return txt('O TikTok nao deu o token: ' + JSON.stringify(j).slice(0, 300), 400);

  const now = Math.floor(Date.now() / 1000);
  const rows = [
    { key: 'TT_ACCESS_TOKEN', value: j.access_token },
    { key: 'TT_REFRESH_TOKEN', value: j.refresh_token },
    { key: 'TT_EXPIRES_AT', value: String(now + Number(j.expires_in ?? 86400) - 120) },
    { key: 'TT_OPEN_ID', value: j.open_id ?? '' },
    { key: 'TT_SCOPE', value: j.scope ?? '' },
  ].map((x) => ({ ...x, updated_at: new Date().toISOString() }));
  await db.from('secrets').upsert(rows);
  await db.from('events').insert({ kind: 'tiktok_connected', detail: { scope: j.scope } });
  return txt('TikTok conectado. Pode fechar esta aba e voltar ao painel.');
});
