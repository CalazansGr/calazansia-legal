alter table public.posts add column if not exists outbox_paths text[];
update storage.buckets set allowed_mime_types = array['video/mp4','image/jpeg','image/png'] where id = 'outbox';
alter table public.referencias drop constraint if exists referencias_status_check;
alter table public.referencias add constraint referencias_status_check check (status in ('em_uso','usada'));
alter table public.referencias alter column status set default 'em_uso';
alter table public.referencias add column if not exists formato text;
delete from public.settings where key in ('daily_target');
