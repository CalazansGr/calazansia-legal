select cron.schedule('ig-agendar-5min', '*/5 * * * *', $$select * from public.agendar_posts()$$);
