create table public.secrets (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);
alter table public.secrets enable row level security; -- sem policies: so service_role le

create or replace function public.save_secret(k text, v text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'sem acesso'; end if;
  if k not in ('IG_TOKEN','IG_USER_ID','APP_SECRET','VERIFY_TOKEN','CRON_SECRET','IG_API_BASE') then raise exception 'chave invalida'; end if;
  insert into public.secrets(key, value) values (k, v)
  on conflict (key) do update set value = excluded.value, updated_at = now();
end $$;

create or replace function public.secret_status() returns table(key text, updated_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'sem acesso'; end if;
  return query select s.key, s.updated_at from public.secrets s;
end $$;

revoke all on function public.save_secret(text,text), public.secret_status() from public, anon;
grant execute on function public.save_secret(text,text), public.secret_status() to authenticated;
