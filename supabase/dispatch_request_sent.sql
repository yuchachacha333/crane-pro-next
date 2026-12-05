alter table public.dispatches add column if not exists request_sent boolean not null default false;
alter table public.dispatches add column if not exists request_sent_at timestamptz;
