-- DM com botao: a entrega fica 'aguardando' ate a pessoa tocar no botao e seguir o perfil
alter table public.deliveries drop constraint deliveries_status_check;
alter table public.deliveries add constraint deliveries_status_check
  check (status = any (array['pending','aguardando','sent','failed','skipped']));
