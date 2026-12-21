-- TikTok: todo post que o Instagram publica tambem vai para o TikTok (quando a conta esta conectada).
alter table public.posts
  add column if not exists tt_status text check (tt_status in ('pending','publishing','published','draft_sent','failed')),
  add column if not exists tt_publish_id text,
  add column if not exists tt_error text,
  add column if not exists tt_published_at timestamptz,
  add column if not exists tt_caption text, -- legenda do TikTok (sem DM por palavra-chave: la o link vem do Instagram)
  add column if not exists tt_outbox_path text; -- mp4 enviado ao TikTok (carrossel vira slideshow em video)

create or replace function public.save_secret(k text, v text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'sem acesso'; end if;
  if k not in ('IG_TOKEN','IG_USER_ID','APP_SECRET','VERIFY_TOKEN','CRON_SECRET','IG_API_BASE','TT_CLIENT_KEY','TT_CLIENT_SECRET','TT_MODE') then raise exception 'chave invalida'; end if;
  insert into public.secrets(key, value) values (k, v)
  on conflict (key) do update set value = excluded.value, updated_at = now();
end $$;

-- Endereco de login do TikTok, gerado so para o admin do painel. O state evita que outra pessoa conecte a conta dela no lugar da sua.
create or replace function public.tt_auth_url() returns text
language plpgsql security definer set search_path = public, extensions as $$
declare ck text; st text;
begin
  if not public.is_admin() then raise exception 'sem acesso'; end if;
  select value into ck from public.secrets where key = 'TT_CLIENT_KEY';
  if ck is null then raise exception 'salve o Client key primeiro'; end if;
  st := encode(gen_random_bytes(16), 'hex');
  insert into public.secrets(key, value) values ('TT_STATE', st || '|' || (extract(epoch from now()) + 600)::bigint)
  on conflict (key) do update set value = excluded.value, updated_at = now();
  return 'https://www.tiktok.com/v2/auth/authorize/?client_key=' || ck
    || '&scope=user.info.basic,video.upload,video.publish&response_type=code'
    || '&redirect_uri=' || 'https%3A%2F%2FSEU_PROJETO.supabase.co%2Ffunctions%2Fv1%2Ftt-auth'
    || '&state=' || st;
end $$;
revoke all on function public.tt_auth_url() from public, anon;
grant execute on function public.tt_auth_url() to authenticated;

select cron.schedule('tt-publish-5min', '3-59/5 * * * *', $$select public.chamar_funcao('tt-publish')$$);
