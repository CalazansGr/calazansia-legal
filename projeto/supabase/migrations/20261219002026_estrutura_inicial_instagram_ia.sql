create table public.settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);
insert into public.settings (key, value) values
  ('paused', 'true'::jsonb),
  ('phase', '1'::jsonb),
  ('daily_target', '7'::jsonb),
  ('posting_window', '{"start":"08:00","end":"22:00","tz":"America/Sao_Paulo"}'::jsonb);

create table public.formulas (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  description text,
  times_used int not null default 0,
  avg_multiple numeric,
  status text not null default 'testing' check (status in ('testing','winning','retired')),
  updated_at timestamptz not null default now()
);

create table public.posts (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  day date not null default ((now() at time zone 'America/Sao_Paulo')::date),
  format text not null check (format in ('reel','carousel','news','story')),
  title text not null,
  status text not null default 'draft' check (status in ('draft','approved','scheduled','publishing','published','discarded','expired','failed')),
  scheduled_at timestamptz,
  expires_at timestamptz,
  published_at timestamptz,
  caption text,
  drive_path text,
  outbox_path text,
  source_url text,
  source_account text,
  formula_id uuid references public.formulas(id),
  ai_label boolean not null default true,
  delivery_enabled boolean not null default false,
  ig_media_id text,
  ig_permalink text,
  error text
);
create index posts_day_idx on public.posts (day);
create index posts_status_sched_idx on public.posts (status, scheduled_at);
create index posts_formula_idx on public.posts (formula_id);

create table public.automations (
  id uuid primary key default gen_random_uuid(),
  post_id uuid references public.posts(id) on delete cascade,
  trigger text not null default 'comment' check (trigger in ('comment','dm','story_reply')),
  match_mode text not null default 'contains' check (match_mode in ('contains','exact','any')),
  keywords text[] not null default '{}',
  public_replies text[] not null default '{}',
  dm_text text not null,
  links jsonb not null default '[]'::jsonb,
  enabled boolean not null default false,
  created_at timestamptz not null default now()
);
create index automations_post_idx on public.automations (post_id);

create table public.deliveries (
  id uuid primary key default gen_random_uuid(),
  automation_id uuid not null references public.automations(id) on delete cascade,
  comment_id text not null unique,
  commenter_id text,
  status text not null default 'pending' check (status in ('pending','sent','failed','skipped')),
  error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  unique (automation_id, commenter_id)
);

create table public.post_metrics (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.posts(id) on delete cascade,
  captured_at timestamptz not null default now(),
  window_label text not null check (window_label in ('1h','24h','72h','manual')),
  views int, likes int, comments int, saves int, shares int, reach int, follows int,
  unique (post_id, window_label)
);

create table public.radar_items (
  id uuid primary key default gen_random_uuid(),
  found_at timestamptz not null default now(),
  source text not null,
  account text,
  followers int,
  account_median_views int,
  url text not null unique,
  likes int, comments int, views int,
  duration_s numeric,
  hook text,
  structure jsonb,
  tone text,
  cta text,
  outlier_multiple numeric,
  status text not null default 'new' check (status in ('new','used','skipped'))
);

create table public.events (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  kind text not null,
  detail jsonb
);

alter table public.settings enable row level security;
alter table public.formulas enable row level security;
alter table public.posts enable row level security;
alter table public.automations enable row level security;
alter table public.deliveries enable row level security;
alter table public.post_metrics enable row level security;
alter table public.radar_items enable row level security;
alter table public.events enable row level security;
