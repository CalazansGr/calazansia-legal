-- Esquema mínimo para as funções tt-auth e tt-publish (Supabase).
-- Rode no SQL Editor do seu projeto. Troque SEU_PROJETO pela referência do seu projeto Supabase.

create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron;
create extension if not exists pgcrypto with schema extensions;

create table if not exists public.secrets (key text primary key, value text not null, updated_at timestamptz not null default now());
alter table public.secrets enable row level security; -- sem policies: só a service_role lê

create table if not exists public.settings (key text primary key, value jsonb);
create table if not exists public.events (id bigserial primary key, at timestamptz not null default now(), kind text, detail jsonb);

create table if not exists public.posts (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  caption text,
  status text not null default 'draft',
  published_at timestamptz,
  tt_status text check (tt_status in ('pending','publishing','published','draft_sent','failed')),
  tt_publish_id text,
  tt_error text,
  tt_published_at timestamptz,
  tt_caption text,
  tt_outbox_path text
);
alter table public.posts enable row level security;

insert into storage.buckets (id, name, public) values ('outbox', 'outbox', false) on conflict do nothing;

-- Segredos do seu app TikTok (vêm do TikTok for Developers). Rode uma vez, com os seus valores:
-- insert into public.secrets(key, value) values
--   ('CRON_SECRET', 'uma-senha-longa-e-aleatoria'),
--   ('TT_CLIENT_KEY', '...'), ('TT_CLIENT_SECRET', '...'),
--   ('TT_MODE', 'draft')  -- 'draft' = rascunho no app; 'direct' = posta direto
-- on conflict (key) do update set value = excluded.value;

-- Gera o endereço de login do TikTok (use no SQL Editor: select public.tt_auth_url();)
create or replace function public.tt_auth_url() returns text
language plpgsql security definer set search_path = public, extensions as $$
declare ck text; st text;
begin
  select value into ck from public.secrets where key = 'TT_CLIENT_KEY';
  if ck is null then raise exception 'salve o TT_CLIENT_KEY primeiro'; end if;
  st := encode(gen_random_bytes(16), 'hex');
  insert into public.secrets(key, value) values ('TT_STATE', st || '|' || (extract(epoch from now()) + 600)::bigint)
  on conflict (key) do update set value = excluded.value, updated_at = now();
  return 'https://www.tiktok.com/v2/auth/authorize/?client_key=' || ck
    || '&scope=user.info.basic,video.upload,video.publish&response_type=code'
    || '&redirect_uri=' || replace(replace('https://SEU_PROJETO.supabase.co/functions/v1/tt-auth', ':', '%3A'), '/', '%2F')
    || '&state=' || st;
end $$;
revoke all on function public.tt_auth_url() from public, anon, authenticated;

create or replace function public.chamar_funcao(nome text) returns void
language plpgsql security definer set search_path = public, extensions as $$
declare sec text;
begin
  select value into sec from public.secrets where key = 'CRON_SECRET';
  if sec is null then return; end if;
  perform net.http_post(
    url := 'https://SEU_PROJETO.supabase.co/functions/v1/' || nome,
    headers := jsonb_build_object('Content-Type','application/json','x-cron-secret', sec),
    body := '{}'::jsonb);
end $$;
revoke all on function public.chamar_funcao(text) from public, anon, authenticated;

select cron.schedule('tt-publish-5min', '*/5 * * * *', $$select public.chamar_funcao('tt-publish')$$);
