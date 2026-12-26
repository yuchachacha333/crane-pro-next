# クレーンPRO

山科重機工業の配車・請求アプリ（Next.js + Supabase）。

改修するときは、画面とデータの対応がまとまっている [docs/MAP.md](docs/MAP.md) から入る。必要なファイルだけ開けば足りる。

```bash
npm run dev
```

環境変数は `NEXT_PUBLIC_SUPABASE_URL` と `NEXT_PUBLIC_SUPABASE_ANON_KEY`。ログインを有効にするときは、画面に出さないメールアドレスを `APP_LOGIN_EMAIL` に入れる。テーブルの追加分と、ログイン後に anon を閉じる `supabase/require_login.sql` は、Supabase の SQL Editor で実行する。表のバックアップは `scripts/install-backup.cmd`。
