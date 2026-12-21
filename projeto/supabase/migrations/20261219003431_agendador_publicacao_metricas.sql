create extension if not exists pg_net with schema extensions;
create extension if not exists pg_cron;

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

select cron.schedule('ig-publish-10min', '*/10 * * * *', $$select public.chamar_funcao('ig-publish')$$);
select cron.schedule('ig-metrics-hora', '7 * * * *', $$select public.chamar_funcao('ig-metrics')$$);
