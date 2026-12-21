delete from public.posts where status = 'draft' and day = '2026-12-18';
drop table if exists public.radar_items;

create table public.referencias (
  id uuid primary key default gen_random_uuid(),
  arquivo text not null,
  status text not null default 'usada' check (status in ('usada','descartada')),
  estrutura jsonb,
  medidas_ref jsonb,
  medidas_nosso jsonb,
  post_id uuid references public.posts(id) on delete set null,
  criado_em timestamptz not null default now()
);
alter table public.referencias enable row level security;
create policy referencias_admin on public.referencias for all to authenticated using (public.is_admin()) with check (public.is_admin());

delete from public.settings where key in ('phase','fase_teste','meta_carrosseis','meta_reels');
insert into public.settings(key,value) values ('daily_target','2'::jsonb),('slots','["12:30","19:30"]'::jsonb)
on conflict (key) do update set value = excluded.value, updated_at = now();
