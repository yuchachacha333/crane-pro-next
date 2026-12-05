-- 請求書を「印刷した」「メール・共有で送った」記録。締め・得意先（工事）ごとに残す。
-- Supabase の SQL Editor で、このファイルを1回実行してください。

create table if not exists public.invoice_issues (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null,
  period_start date not null,
  close_key text not null,
  customer_code text not null,
  job_key text not null default '',
  kind text not null,
  issued_at timestamptz not null default now(),
  constraint invoice_issues_kind_check check (kind in ('print', 'mail')),
  constraint invoice_issues_unique unique (company_id, period_start, close_key, customer_code, job_key, kind)
);

create index if not exists invoice_issues_period_idx on public.invoice_issues (company_id, period_start, close_key);

grant select, insert, update, delete on table public.invoice_issues to anon, authenticated;

alter table public.invoice_issues enable row level security;

drop policy if exists crane_pro_app_all on public.invoice_issues;
create policy crane_pro_app_all
  on public.invoice_issues
  for all
  to anon, authenticated
  using (true)
  with check (true);
