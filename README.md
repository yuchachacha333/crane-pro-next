# クレーンPRO

山科重機工業の配車・請求アプリ（Next.js + Supabase）。

改修するときは、画面とデータの対応がまとまっている [docs/MAP.md](docs/MAP.md) から入る。必要なファイルだけ開けば足りる。

```bash
npm run dev
```

環境変数は `NEXT_PUBLIC_SUPABASE_URL` と `NEXT_PUBLIC_SUPABASE_ANON_KEY`。ログインを有効にするときは、画面に出さないメールアドレスを `APP_LOGIN_EMAIL` に入れる。テーブルの追加分と、ログイン後に anon を閉じる `supabase/require_login.sql` は、Supabase の SQL Editor で実行する。

本番は https://crane-pro-next.vercel.app 。ログイン画面はパスワードだけで、メールアドレスの入力欄はない。

表のバックアップは `scripts` フォルダの次の3ファイル。

- `scripts/install-backup.cmd`
- `scripts/install-backup.ps1`
- `scripts/backup-db.ps1`

Windows に PostgreSQL 17 を入れ、データベースのパスワードを `%USERPROFILE%\.crane-pro\db-password.txt` へ1行で保存してから、`install-backup.cmd` を実行する。毎日 21:00 に、ドキュメントの `クレーンPROバックアップ` へ SQL を残す。直近30個を残す。添付 PDF とログイン利用者は入らない。
