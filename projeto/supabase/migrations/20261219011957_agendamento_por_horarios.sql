insert into public.settings(key,value) values
 ('auto_approve','false'::jsonb),
 ('slots','["08:00","10:30","12:30","15:00","18:00","19:30","21:00"]'::jsonb),
 ('min_gap_min','10'::jsonb)
on conflict (key) do nothing;

-- Encaixa os posts prontos nos horarios do dia. Se nao sobrarem horarios suficientes hoje
-- (ex.: PC ligado a noite), publica todos em sequencia, com intervalo, a partir de agora.
-- (substituida pela versao de 20261219012024)
create or replace function public.agendar_posts() returns table(post_id uuid, title text, quando timestamptz)
language plpgsql security definer set search_path = public as $$
declare
  tz constant text := 'America/Sao_Paulo';
  v_auto boolean := coalesce((select (value)::text = 'true' from settings where key='auto_approve'), false);
  v_gap int := coalesce((select (value)::text::int from settings where key='min_gap_min'), 10);
  v_slots jsonb := (select value from settings where key='slots');
  v_hoje date := (now() at time zone tz)::date;
  v_pend uuid[];
  v_n int;
  v_livres timestamptz[] := '{}';
  v_s text; v_ts timestamptz;
  v_last timestamptz;
  v_i int := 0; r record; v_when timestamptz;
begin
  select array_agg(p.id order by p.created_at) into v_pend from posts p
   where p.status = 'approved' or (v_auto and p.status = 'draft');
  v_n := coalesce(array_length(v_pend,1),0);
  if v_n = 0 then return; end if;

  select max(p.scheduled_at) into v_last from posts p
   where p.status in ('scheduled','publishing','published') and (p.scheduled_at at time zone tz)::date = v_hoje;

  for v_s in select jsonb_array_elements_text(v_slots) loop
    v_ts := ((v_hoje::text || ' ' || v_s)::timestamp) at time zone tz;
    if v_ts > now() + interval '2 minutes'
       and not exists (select 1 from posts p where p.status in ('scheduled','publishing','published') and p.scheduled_at = v_ts)
    then v_livres := v_livres || v_ts; end if;
  end loop;

  for r in select p.id, p.title, p.expires_at from posts p where p.id = any(v_pend) order by p.created_at loop
    v_i := v_i + 1;
    if coalesce(array_length(v_livres,1),0) >= v_n then
      v_when := v_livres[v_i];
    else
      v_when := greatest(now() + interval '2 minutes', coalesce(v_last, now()) + make_interval(mins => v_gap));
    end if;
    v_last := v_when;
    if r.expires_at is not null and v_when > r.expires_at then
      update posts set status='expired' where id = r.id;
      continue;
    end if;
    update posts set status='scheduled', scheduled_at=v_when where id = r.id;
    post_id := r.id; title := r.title; quando := v_when; return next;
  end loop;
end $$;
revoke all on function public.agendar_posts() from public, anon, authenticated;
