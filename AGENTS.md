<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## クレーンPRO

配車・請求の社内アプリ。改修の前に `docs/MAP.md` だけ読む。開くファイルと関数名はそこに書いてある。

- 地図に無いファイルは開かない。`src/app/page.tsx` と `src/app/billing/billing-client.tsx` は、地図の関数名で検索して前後だけ読む。
- `templates/` の xlsx、`package-lock.json`、`node_modules/`、`src/lib/sheet-layout.ts` は、地図がそう書いているとき以外は読まない。
- 返答は日本語。
- Next.js の API を変えるときだけ `node_modules/next/dist/docs/` の該当ガイドを読む。
- 地図と実装が食い違ったら実装に合わせ、ずれた節だけ地図を直す。地図の全文は書き直さない。
