-- Garantia de entrega do link. O toque no botao "Quero o link" nao chega no webhook, mas abre a conversa.
-- A cada 2 min, para entregas dos ultimos 7 dias:
--   'aguardando' -> manda o link por DM (o Instagram so aceita depois que a pessoa toca/responde)
--   'failed'     -> a primeira DM nem saiu: tenta de novo como resposta privada ao comentario
-- Resposta 200 na tentativa anterior -> vira 'sent'. Para depois de 300 tentativas.
alter table public.deliveries add column if not exists retry_req bigint;
alter table public.deliveries add column if not exists tentativas int not null default 0;

create or replace function public.reenviar_aguardando() returns void
language plpgsql security definer set search_path = public, net as $$
declare
  ig_id text := (select value from secrets where key = 'IG_USER_ID');
  base  text := coalesce((select value from secrets where key = 'IG_API_BASE'), 'https://graph.facebook.com/v27.0');
  tok   text := coalesce((select value from secrets where key = 'PAGE_TOKEN'), (select value from secrets where key = 'IG_TOKEN'));
begin
  update deliveries d set status = 'sent', sent_at = now(), error = coalesce(d.error || ' | ', '') || 'link reenviado'
   where d.status in ('aguardando', 'failed') and d.retry_req in (select id from net._http_response where status_code = 200);

  if (select value from settings where key = 'paused') = 'true'::jsonb then return; end if;

  update deliveries d set tentativas = d.tentativas + 1, retry_req = net.http_post(
      url := base || '/' || ig_id || '/messages',
      body := jsonb_build_object(
                'recipient', case when d.status = 'failed' then jsonb_build_object('comment_id', d.comment_id)
                                  else jsonb_build_object('id', d.commenter_id) end,
                'message', jsonb_build_object('text', left(a.dm_text, 1000))),
      headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || tok))
    from automations a
   where a.id = d.automation_id and a.enabled and d.status in ('aguardando', 'failed')
     and (d.status = 'failed' or d.commenter_id is not null)
     and d.created_at > now() - interval '7 days' and d.tentativas < 300;
end $$;

revoke execute on function public.reenviar_aguardando() from public, anon, authenticated;

select cron.unschedule('ig-reenviar-link-2min') where exists (select 1 from cron.job where jobname = 'ig-reenviar-link-2min');
select cron.schedule('ig-reenviar-link-2min', '*/2 * * * *', 'select public.reenviar_aguardando()');
