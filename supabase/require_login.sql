-- ログインした人だけが表と添付ファイルを読み書きできるようにする。
-- Supabase の SQL Editor で、次の準備が終わってから1回実行する。
-- 先に実行すると、今公開しているアプリはデータを読めなくなる。
--
-- 1. Authentication → Users で利用者を1人作る。
--    メールアドレスは画面には出さない。受信できなくてよい。Auto Confirm をオンにする。
--    パスワードが、アプリのログイン画面で入れるパスワードになる。
-- 2. Authentication → Sign In / Providers → Email で「新規登録」をオフにする。
-- 3. ホスティングの環境変数 APP_LOGIN_EMAIL に、1 で作ったメールアドレスを入れる。
-- 4. アプリを開き、パスワードだけで入れることを確認する。
-- 5. そのあと、このファイルを実行する。
--
-- パスワードを忘れたときは、同じ Users 画面でその利用者のパスワードを直接変える。
-- メールは送らない。APP_LOGIN_EMAIL はそのまま。
-- enable_master_access.sql を実行し直すと、パスワードなしで再び入れる状態に戻る。

do $$
declare
  r record;
begin
  for r in
    select schemaname, tablename
    from pg_tables
    where schemaname = 'public'
  loop
    execute format('alter table %I.%I enable row level security', r.schemaname, r.tablename);
    execute format('drop policy if exists crane_pro_app_all on %I.%I', r.schemaname, r.tablename);
    execute format(
      'create policy crane_pro_app_all on %I.%I for all to authenticated using (true) with check (true)',
      r.schemaname,
      r.tablename
    );
    execute format('revoke all on table %I.%I from anon', r.schemaname, r.tablename);
    execute format(
      'grant select, insert, update, delete on table %I.%I to authenticated',
      r.schemaname,
      r.tablename
    );
  end loop;

  for r in
    select schemaname, viewname
    from pg_views
    where schemaname = 'public'
  loop
    execute format('revoke all on %I.%I from anon', r.schemaname, r.viewname);
  end loop;
end $$;

drop policy if exists "dispatch files read" on storage.objects;
drop policy if exists "dispatch files write" on storage.objects;
drop policy if exists "dispatch files update" on storage.objects;
drop policy if exists "dispatch files delete" on storage.objects;

create policy "dispatch files read"
  on storage.objects for select to authenticated
  using (bucket_id = 'dispatch-files');

create policy "dispatch files write"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'dispatch-files');

create policy "dispatch files update"
  on storage.objects for update to authenticated
  using (bucket_id = 'dispatch-files')
  with check (bucket_id = 'dispatch-files');

create policy "dispatch files delete"
  on storage.objects for delete to authenticated
  using (bucket_id = 'dispatch-files');
