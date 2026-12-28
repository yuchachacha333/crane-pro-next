# クレーンPRO 改修マップ

山科重機工業の社内アプリ。クレーンの配車を日次で入れ、締め日ごとに請求し、庸車の支払と自社オペレーータの給与を出す。データは Supabase、画面は Next.js。ログインはパスワードだけ。メールアドレスはサーバーの `APP_LOGIN_EMAIL` に置き、画面には出さない。`companies` の先頭1社を自社として使う。

このファイルが改修の入口。ここに名前のないファイルは開かない。実装と食い違ったら実装を正とし、ずれた節だけを直す。

## 読み方

1. 下の「変えたいこと」でファイルと関数名を決める。
2. そのファイルを開く。3,000行級は関数名で検索し、前後だけ読む。ファイル全体は読まない。
3. 金額・備考・請求ロックは「守るルール」に合わせる。画面を増やすときはサイドバーとこの地図の両方を足す。

読まないもの: `templates/*.xlsx`、`package-lock.json`、`node_modules/`、`src/lib/sheet-layout.ts`（Excel の XML 解析。セルの文字を変えるだけでは不要）。

行番号は目安。関数名と JSX コメントの方が長く使える。

## 画面

ホーム以外の `src/app/<path>/page.tsx` はタイトルだけの薄いページ。本体は隣の `*-client.tsx`。ホームだけ `src/app/page.tsx` が本体。

| 画面 | URL | 開くファイル | 行数の目安 |
| --- | --- | --- | --- |
| 配車管理 | `/` | `src/app/page.tsx` | 3200 |
| 今日やること | `/today` | `src/app/today/today-client.tsx` | 630 |
| 見積を作成 | `/quotes` | `src/app/quotes/quotes-client.tsx` | 890 |
| クレーンを探す | `/find-crane` | `src/app/find-crane/find-crane-client.tsx` | 360 |
| 請求・締め集計 | `/billing` | `src/app/billing/billing-client.tsx` | 2200 |
| 売上集計 | `/sales` | `src/app/sales/sales-client.tsx` | 410 |
| 庸車支払 | `/payables` | `src/app/payables/payables-client.tsx` | 660 |
| 出勤・給与 | `/attendance` | `src/app/attendance/attendance-client.tsx` | 440 |
| マスタ台帳 | `/masters` | `src/app/masters/masters-client.tsx` | 610 |
| 期限アラート | `/alerts` | `src/app/alerts/alerts-client.tsx` | 230 |
| マスタ一括取込 | `/import` | `src/app/import/import-client.tsx` | 360 |
| ログイン | `/login` | `src/app/login/page.tsx` | 80 |

ナビの項目と `active` キーは `src/components/app-sidebar.tsx` の `ITEMS`。

## 配車画面のどこを読むか

`src/app/page.tsx` は1ファイルにロジックと画面がある。必要な区間だけ読む。

| 区間 | 目安 | 中身 |
| --- | --- | --- |
| 型と小さな関数 | 先頭〜`CraneProApp` の直前 | `DispatchRecord`、付帯、重複、現場コード |
| 読み込みと保存 | `CraneProApp` 〜 `openPrint` の前 | 取得、追加、セル更新、削除、詳細の保存 |
| ピッカー | `relatedParty` 〜 `return` の前 | 得意先・現場・庸車・オペレータ・地図 |
| 日次ボード | `{/* メインコンテンツ */}` 〜 `{/* スマホ・タブレット` | PC の表。列コメントがそのまま見出し |
| カード | `{/* スマホ・タブレット用 現場カード一覧 */}` | 狭い画面の同じデータ |
| 詳細モーダル | `{/* 詳細・売上・庸車・作業指示モーダル */}` | 2タブ。下表 |

詳細モーダルのタブ:

- `sales`「売上詳細・付帯明細」: 作業時間、基本料金、付帯。`jobTab === 'sales'`
- `hire`「配車・作業指示・支払」: 指示・依頼・庸車支払。`jobTab === 'hire'`

保存の入口は3つ。セルの即時保存は `handleUpdateField`。行の追加は `handleAddRow`。モーダルの確定は `saveJobModal`。

日次と月一覧の切替は `boardView`（`day` / `month`）。月のマスは `src/components/dispatch-month-board.tsx`。

## 変えたいこと

| 変えたいこと | 開く場所 |
| --- | --- |
| 配車の列を足す・文言を変える | `DispatchRecord`、`handleUpdateField`、JSX コメント「PC用スプレッドシート」。スマホ側のカードも同じ列なら揃える |
| 今日やることの件数・対象期間・画面での操作 | `src/lib/today-tasks.ts` の `loadTodayTasks`。画面は today クライアント。未配車はオペか庸車、未送付は送付済み、単価と仕入は金額保存、請求は明細を見て確認OK |
| 詳細モーダルの項目 | `openJobModal` と `saveJobModal`、該当タブの JSX |
| 単価の自動入力 | `src/lib/sales-price.ts` の `resolveBasePrice`。画面側は `salesPriceFor` / `commitAutoPrice` |
| 庸車の支払額 | `src/lib/purchase-price.ts`。配車モーダルの hire タブと `src/app/payables/payables-client.tsx`。請求ロック後も仕入金額と支払付帯は直せる |
| 売上の自社／外注の分け方 | `src/lib/sales-split.ts` の `splitSales`。表示は売上画面と `src/components/sales-trend.tsx` |
| 給与・残業・20日締め | `src/lib/attendance.ts`。画面は出勤クライアント |
| 出勤・給与の印刷 | 出勤クライアントの「印刷事項」。用紙は `src/components/attendance-print.tsx`。従業員1人1枚。上に合計、下に日付の内訳 |
| 締め日の期間 | `src/lib/billing.ts` の `billingPeriod`。請求画面と給与の両方 |
| 請求書に出す行・金額 | `src/lib/invoice-data.ts` の `loadInvoiceDraft`。請求画面先頭の `machineUnit`（付帯の二重計上を避ける） |
| 自社請求書・住友林業・見積のセル | `src/lib/invoice-sheet.ts` の `fillInvoiceLayouts` / `fillSumitomoLayouts` / `fillQuoteLayout`。明細があふれたら次の用紙へ続け、合計は全件。プレビューは `src/components/invoice-preview.tsx` |
| 薩摩建設・東栄住宅の用紙 | `src/lib/invoice-templates.ts`、書き込みは `src/lib/invoice-excel.ts` と `src/lib/invoice-toei.ts`。明細があふれたら次の用紙へ続け、請求金額は全明細の合計。薩摩建設の担当者は現場名の右のプルダウンで選び、`invoice_staff_choices` に残す |
| 請求の確認OK・ロック・再出力 | `src/lib/invoice-lock.ts` と請求クライアントの `toggleConfirm` / `markIssued` / `unlockGroup` / `unlockUnit`。現場ごとの請求は、その現場だけロックし、その現場だけ外す |
| 住友林業の締日 | `src/lib/billing.ts` の `billingCloseKey`。00日締めのときだけ請求画面に出す |
| 配車表・作業指示書・配車依頼書 | `src/components/print-preview.tsx` の `PrintKind`（`board` / `instruction` / `request`） |
| マスタの項目・必須・選択肢 | `src/lib/master-forms.ts` の `MASTER_FORMS`。画面の並びだけならマスタクライアント |
| CSV / Excel 取込の列対応 | `src/lib/master-import.ts`。API は `src/app/api/import/` |
| 現場のピン・白地図 | `src/components/white-map.tsx`。タイルは `src/app/api/map-tile/route.ts` |
| 近くの庸車・距離 | `src/components/nearby-partners.tsx`、距離は `src/lib/geo.ts`、探す画面は find-crane |
| 見積番号・宛名 | `src/lib/quote-text.ts`。保存先は `quotes` |
| 新しいテーブル列 | `supabase/` に SQL を1本足す。手順は下の「データ」 |
| ログイン | `src/app/login/page.tsx`、`src/app/api/login/route.ts`、`src/proxy.ts`、`supabase/require_login.sql` |
| バックアップ | `scripts/backup-db.ps1`。登録は `scripts/install-backup.ps1` |

## 守るルール

金額:

- `unit_price` は基本料金。`total_sales_amount` は基本＋付帯。付帯を別途足すと二重になる。
- 基本単価の優先順は `resolveBasePrice`: 保存済み単価 → 同じ得意先・機種・昼夜の直近 → 機種マスタ（夜は `night_standard_price`、昼は `standard_price_a`）→ 売上合計から付帯を引いた額。売上合計が 0 のときは未計上。
- 売上の内訳は `splitSales`。庸車先があれば外注。無ければ自社オペレータか未配車。粗利は自社収入＋（外注売上−`purchase_amount`）。
- 付帯の売上は `dispatch_extras`。庸車への付帯は `dispatch_purchase_extras`。混ぜない。
- 付帯商品は `products.category1` が `付帯` `費用` `回送` `書類` `誘導車` `作業員`。
- 給与は日給×日数。山科重機工業の従業員で日給が空なら 20,000 円。残業は日給÷8×超過時間。締めは毎月20日（前月21日〜当月20日）。所定は8時間。8:00〜17:00 は休憩1時間を含む。

備考:

- 配車ボードの備考列は、現場の住所と `notes` の入力欄。依頼書の備考（`request_notes`）はボードに出さない。`notes` が `request_notes` と同じ文面なら、転記なので空欄にする（`boardNote`）。JSX コメントは「備考（現場マスタの住所と、配車管理用の notes。配車表には出さない）」。
- 配車表の備考欄は空。`print-preview.tsx` の `boardPrintNote` は常に空文字。`src/lib/dispatch-export.ts` の配車表も空文字。ボードの `notes` は配車表に出さない。
- 詳細モーダルの hire タブ「備考」は `request_notes`。配車依頼書と作業指示書の画面印刷（`formValues` の「備考」）に出る。
- 売上タブ「備考（請求書）」は `invoice_note`。
- `notes` は配車ボードで編集する。Excel の作業指示書（`dispatch-export.ts` の指示書）もこの列を備考に使う。
- 詳細モーダルの hire タブで作業日を変えて保存すると、`notes` の末尾へ `12/20→12/22に変更（8:00〜17:00）` のように追記する。開始・終了が変わっていれば括弧内を `8:00〜17:00→9:00〜18:00` にする。入場時間だけ変わったときは入場の変更も足す。同じ文面は重ねない。

配車の決まり:

- オペレータと庸車先は同時に入らない。
- 現場が入っている行は休み（`is_day_off`）にできない。
- 同じ日のオペレータ・庸車先・現場の重複は `duplicateHits`。キャンセルと休みは対象外。
- 客先の現場コードは `client_job_code`。現場マスタの自動コードとは別。東栄住宅・住友林業・群峰アクシアの請求書に出す。
- 請求書を出した配車は `dispatch_invoice_locks` で編集不可。現場ごとの請求は、その現場の配車だけロックする。外すのもその現場だけ。売上と配車はロック中も触れない。仕入金額（`purchase_amount`）と支払付帯（`dispatch_purchase_extras`）はロック後も直せる。DB のエラー `invoice_locked` は `invoiceLockMessage` の文言にする。
- 会社名のゆれ（㈱と株式会社など）は `src/lib/party-name.ts`。選択一覧の表示は `src/components/picker-sheet.tsx` の `pickerLabels`。コードの先頭ゼロ違いは `sameCode`。

請求の単位:

- 得意先の `closing_day`。28以上と「末」は末日。0 は `00` で、その月の1日〜末日。請求画面を開いたときの締めは `nextOpenClose`。過ぎた締めは飛ばし、25日の翌日は末日締め。
- 得意先の選択一覧は会社種別を省く。屋号が同じときは、株式会社・有限会社を残す（`pickerLabels`）。
- 出す前に確認OK（`invoice_confirmations`）。出した記録は印刷と送付で別（`invoice_issues`）。
- 薩摩建設は現場ごとに、担当者マスタの全員から請求担当者を選べる。選んだ人は請求書の担当者欄、メールの宛名、宛先に使う。保存先は `invoice_staff_choices`。未選択のときは、その現場の配車で件数が多い担当者。
- 用紙の選び方: 住友林業コード `0204` `0232` `0488` は住友林業の用紙。名前に「薩摩建設」「東栄住宅」を含む得意先は指定用紙で現場ごと。それ以外は自社請求書。
- 住友林業ホームエンジニアリング（コード `0204` `0232` `0488`、またはその名前）の請求締日は常に `00`。マスタが20日でも20日締めには出さない。画面に出すのは00日締めを選んだときだけで、未印刷の工事は月をまたいで残る。確認・印刷記録は `SUMITOMO_PERIOD`（`2000-01-01`）と `SUMITOMO_CLOSE`（`open`）。合計請求金額は税込（`fillSumitomoLayout`）。10%対象と明細の合計は税抜のまま。

## データ

ブラウザの `src/lib/supabase.ts` はクッキーのセッションで読む。API は `src/lib/supabase-server.ts` の `createServerSupabase`。`getDefaultCompanyId` は `companies` の先頭。各行は `company_id` で絞る。`APP_LOGIN_EMAIL` があるとき、`src/proxy.ts` は未ログインを `/login` へ戻す。SQL `supabase/require_login.sql` を実行すると、ポリシー `crane_pro_app_all` は `authenticated` だけになり、anon は表も添付も読めなくなる。実行前は従来どおり anon でも読める。

リポジトリにあるのは差分 SQL だけ。`dispatches` や `customers` の CREATE は Supabase 上に既にある。列を足すときは `supabase/<内容>.sql` を1本追加する。中身は `add column if not exists` か `create table if not exists`、grant、同じポリシー。Supabase の SQL Editor で1回実行する。アプリからマイグレーションは走らない。

主な表と書く画面:

| 表 | 役割 | 主に書く画面 |
| --- | --- | --- |
| `companies` | 自社。先頭1行 | 参照のみ |
| `customers` | 得意先・仕入先。締日、緯度経度 | マスタ、取込 |
| `customer_contacts` | 担当者・電話・メール | マスタ、配車の担当者登録 |
| `sites` | 現場。客先コード、緯度経度 | マスタ、配車の現場登録 |
| `operators` | 自社オペレータ。`daily_wage` | マスタ |
| `machine_models` | 機種と標準単価、`unit_name` | マスタ |
| `products` | 車両と付帯商品 | マスタ（付帯は「付帯売上」） |
| `vehicle_inspections` | 車検・保険の期限 | アラートが読む |
| `dispatches` | 配車1行 | 配車、請求の単価修正、庸車支払 |
| `dispatch_extras` | 売上の付帯 | 配車モーダル、請求の数量修正 |
| `dispatch_purchase_extras` | 庸車の付帯 | 配車モーダル、庸車支払 |
| `dispatch_attachments` | 配車行の PDF | `src/components/attach-dialog.tsx` |
| `dispatch_invoice_locks` | 請求後の編集禁止 | 請求 |
| `invoice_confirmations` | 確認OK | 請求 |
| `invoice_issues` | 印刷した／送った | 請求 |
| `invoice_staff_choices` | 薩摩建設の現場ごとの請求担当者 | 請求 |
| `supplier_invoice_checks` | 仕入先請求の月次総額 | 庸車支払 |
| `quotes` | 見積。明細は `lines` jsonb | 見積 |
| `map_pin_overrides` | 現場マスタに無い住所のピン | 白地図 |

マスタの画面定義（`MASTER_FORMS`）: 取引先、担当者、現場、オペレータ、機種、付帯売上。商品（車両）は `hidden`。コード採番は `src/lib/next-code.ts`。取込は `company_id + code` で更新、無ければ追加。

## 印刷と請求 PDF

ひな形は `templates/`。許可リストは `src/lib/sheet-layout.ts` の `FILES`。新しい xlsx を出すときはここに足す。中身の XML は読まない。

- 配車表・作業指示書・配車依頼書: `print-preview.tsx` が `/api/print/layout?file=` でレイアウトを取り、文字を載せる。配車表のお客様欄は社名の下に担当者を「○○様」で出す。Excel の配車表（`dispatch-export.ts`）も同じ。
- 自社請求書・住友林業・見積: `invoice-sheet.ts` が同じ仕組みでセルを埋める。
- 薩摩建設・東栄住宅: `invoice-excel.ts` が xlsx を書き、PC の補助プログラム（`127.0.0.1:3100`、応答 `ok v2`）が PDF にする。入れ物は `/api/invoices/helper` と `scripts/invoice-pdf-helper.ps1`。
- 出勤・給与: 出勤クライアントの「印刷事項」が、選んでいる月度を従業員1人1枚で印刷する。上に日勤・夜勤・残業・給与・稼いだ額、下に日付ごとの内訳。30日までは1枚に収める。

## API

すべて Route Handler。データ取得の多くはブラウザから Supabase へ直接行く。

| パス | 役割 |
| --- | --- |
| `/api/print/layout` | 許可した xlsx を `SheetLayout` にする |
| `/api/invoices/layout` | 得意先指定用紙のレイアウト |
| `/api/invoices/helper` | PDF 補助のインストーラ zip |
| `/api/export/dispatch-book` | 指定日の配車を書き出す |
| `/api/import/preview` `/commit` `/status` | マスタ取込 |
| `/api/login` `/api/logout` | パスワードログインとログアウト。アドレスは送らない |
| `/api/geocode` | 住所→座標（国土地理院） |
| `/api/postal` | 郵便番号と住所 |
| `/api/map-tile` `/map-image` `/map-pdf` `/map-mono` | 地図タイルと書き出し |

## 画面の共通

- ほぼ全画面が `'use client'`。サイドバーは各クライアントが `<AppSidebar active="..." />` で置く。
- 日付は `YYYY-MM-DD`。表示は `src/lib/crane-utils.ts`（和暦月日、曜日、六曜）。時刻の全角半角は `src/lib/time-text.ts`。
- 住所の郵便番号補完は `src/lib/address-lookup.ts`。
- 名前の選択シートは `src/components/picker-sheet.tsx` と `name-picker.tsx`。入力の候補は `suggest-input.tsx`。
- スタイルは Tailwind 4。トークンは `src/app/globals.css`。色は slate と teal。
- Next.js 16。`next.config.ts` で `cacheComponents` と `partialPrefetching`。API は `next/server` の `connection()` を待つ。フレームワークの書き方を変えるときだけ `node_modules/next/dist/docs/` を読む。

## 環境

`NEXT_PUBLIC_SUPABASE_URL` と `NEXT_PUBLIC_SUPABASE_ANON_KEY`。ログインを有効にするサーバー専用の変数は `APP_LOGIN_EMAIL`（画面には出さない利用者のメールアドレス）。開発は `npm run dev`。請求 PDF の最終確認は Windows の補助プログラムが要る。地図・郵便・ジオコードは外部 API なので、オフラインではピンと住所補完が空になる。

## バックアップ

無料の Supabase に毎日の自動バックアップはない。`scripts/install-backup.ps1` が、このパソコンで毎日 21:00 に `public` の表を SQL で残す。保存先はドキュメントの `クレーンPROバックアップ`。直近30個を残す。添付 PDF とログイン利用者は入らない。データベースのパスワードは `%USERPROFILE%\.crane-pro\db-password.txt` の1行で、リポジトリには置かない。ファイルをデータベースで実行すると、その時点の表に置き換わる。
