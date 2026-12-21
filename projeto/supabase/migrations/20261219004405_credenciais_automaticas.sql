-- Os valores sao gerados aqui no banco; nenhum segredo fica neste arquivo.
insert into public.secrets(key,value) values
  ('CRON_SECRET', encode(gen_random_bytes(24),'hex')),
  ('VERIFY_TOKEN', encode(gen_random_bytes(12),'hex'))
on conflict (key) do nothing;

create or replace function public.webhook_info() returns table(verify_token text)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'sem acesso'; end if;
  return query select value from public.secrets where key = 'VERIFY_TOKEN';
end $$;
revoke all on function public.webhook_info() from public, anon;
grant execute on function public.webhook_info() to authenticated;
