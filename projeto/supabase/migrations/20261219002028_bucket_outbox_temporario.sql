insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('outbox', 'outbox', false, 104857600, array['video/mp4','image/jpeg'])
on conflict (id) do nothing;
