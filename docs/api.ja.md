<a id="http-api"></a>

# HTTP API

[中文](api.zh-CN.md)

これは、主なホスト0.2.23のルートのインデックスです。実行中です。 `/api/openapi.json` 登録されたルートとスキーマが記述されている。サーバーコードでは認可、アノテーションされていないフィールド、および動作制限が定義されている。以前のインターフェースは保持されている。 [研究](research.ja.md) そして、今日利用可能であると仮定することはできない。

<a id="conventions"></a>

## 慣例

テーブルパスには `/api/v1` プレフィックス。ブラウザはHttpOnlyセッションクッキーを使用する。書き込みには設定されたホストと同じオリジンが必要。ネイティブクライアントはホスト認証されたBearerセッションを使用する。プラグインWebViewはスコープ付きプラグインセッションを使用する。公開リソースは、権限された読み取りパスのみを公開する。

メタデータ `version`、設定 `revision`、そしてコンテンツ `seq`/`epochId` それぞれ異なる役割を持つ。書き込む前に現在の値を確認する。409は衝突やサポートされていないプロトコル/状態を意味し、上書きする権限は一切ない。ページネーションはルートによって異なるので、その通りに行う。 `nextCursor` または `nextOffset`内容へのアクセスができない場合、通常は404が返されます。システム管理ではプライベートコンテンツへのアクセスは許可されません。

<a id="accounts-and-administration"></a>

## 会計と管理

| ルート | 目的と許可 |
| --- | --- |
| `GET /bootstrap` | 現在のユーザー、サイト、能力、ロードされたプラグイン；秘密はありません |
| `POST /auth/login`, `POST /auth/logout` | パスワードログイン / ログアウト |
| `POST /auth/register` | 入学政策に基づく登録；待機中の学生はセッションを受けられない |
| `GET /me` | 自分のプロフィールと好み |
| `GET /auth/providers` | 利用可能なアイデンティティプロバイダー |
| `GET /admin/users` | ステータス/q/カーソル付き管理者ユーザークエリ |
| `PATCH /admin/users/:id` | `{status:active\|disabled}`通常のユーザーは有効/無効にできます。保留中の場合は登録審査が必要です。 |
| `GET /admin/registration-reviews` | 管理者のレビューリスト |
| `POST /admin/registration-reviews/:id` | `{decision:approved\|rejected,message?}`、献身的レビュー |
| `GET /admin/stats` | 内容の許可なしでの集計統計 |
| `GET /admin/users/:id/resource-handover` | 無効なアカウントリソースインベントリ；管理者のみ |
| `POST /admin/users/:id/resource-handover/preview`, `POST /admin/users/:id/resource-handover/execute` | プレビュー／選択した所有権と権限を確認する；詳細は [リソースの引き渡し](admin-resource-handover.ja.md) |

連絡先の確認、復元、身元のリンク、セキュリティ確認、アカウントポリシー、およびコールバックが含まれている [認証](authentication.ja.md)プラットフォーム認証情報が使用される [サービス設定](service-credentials.ja.md); プラグインは別途使用される [暗号化された認証情報サービス](plugin-credentials.ja.md).

<a id="documents-permissions-and-history"></a>

## 文書、権限、履歴

| ルート | 目的 |
| --- | --- |
| `GET /resources`, `GET /resources/:id` | 承認リスト／詳細 |
| `POST /resources` | 文書/ライブラリを作成する。文書の形式はrich_text/markdown/スプレッドシート/プレゼンテーション/キャンバスです。 |
| `PATCH /resources/:id` | バージョンによるメタデータの更新 |
| `PUT /resources/:id/permissions` | バージョンによる許可設定 |
| `POST /resources/:id/transfer`, `POST /resources/:id/move` | 所有権の移転／移転 |
| `POST /resources/:id/copy` | 独立したコピー |
| `POST /resources/:id/trash`, `POST /resources/:id/restore` | ゴミ / 復元 |
| `GET /resources/:id/versions`, `POST /resources/:id/versions` | 歴史 / マニュアルスナップショット |
| `GET /resources/:id/versions/:versionId` | プレビュー：スプレッドシート/スライド/キャンバスのcanRestoreはfalseです |
| `POST /resources/:id/versions/:versionId/restore` | `{expectedSeq}`、リッチテキスト/Markdown用のマネージャー復元 |
| `POST /share/redeem` | ログイン済みプレビューまたは文書リンクの受け入れ |

コンテンツ編集には使用される `/api/v1/ws`；参照 [共同編集](collaboration.ja.md)フィールド、グレンソース、および継承はあります。 [権限](permission-inheritance.ja.md)共有と歴史はそこにある [文書ガイド](document-experience.ja.md).

<a id="comments-notifications-and-discovery"></a>

## コメント、通知、発見

コメントを作成してください。 `POST /resources/:id/comments` そして `{richBody,parentId,anchor?}`. `richBody` バージョン1の構造化コメントです。以前の通常テキスト版です。 `body` リクエストが拒否されました。更新してください。 `PATCH /resources/:id/comments/:commentId`コメントバージョンやrichBody/deleted/resolvedを提供。単一レベルの回答、画像、引用、アンカーについて説明されている。 [コメントと通知](comments-and-community.ja.md).

通知が使用される `GET /notifications`, `POST /notifications/read`、そして `POST /notifications/read-all`WebSocketの無効化により、新たな承認された読み取りが実行される。ディスカバリー、コレクション、最近の活動、および招待状に関する情報も含まれる。 [発見](public-resource-discovery.ja.md); 参照情報とアセットのダウンロードはここにあります [エディター統合](editor-integration.ja.md).

<a id="search"></a>

## 検索

仕様 112 の第 2 段階では、サーバーと Web クライアントを同時に更新します。`GET /search/documents` と `GET /files/search` は各結果のアクセス権を再確認します。チャンクに一致した項目には `matchedHeading` と `matchedAnchor` が付くことがあります。ハイブリッド検索では文字列が一致しなくても同義語を検索できます。Meilisearch が利用できないときや再構築中は、データベースの全文検索でキーワードを検索します。ベクトルを使えない場合、ファイル検索はキーワード検索に切り替わります。更新後に旧ベクトル索引またはモデル選択が残り、Hub の埋め込みスロットが未設定の場合、索引は保持され、`mode=ai` でも文書はデータベースのキーワード検索で取得します。それ以外で明示的な意味検索が利用できない場合は HTTP 503 を返します。

キーワード検索とセマンティック検索では `profile`、`Word`、`Excel` などを含む検索語をそのまま使います。対象のタブと `format`、`scope` などの条件で絞り込みます。AI 要約は別の操作です。

ログイン後に `GET /search/status` で設定とインデックスの準備状況を確認できます。応答は `status`（`disabled`, `pending`, `building`, `ready`, `unavailable`）だけです。どちらの検索も結果が 0 件でも実際の `mode`（`keyword` または `ai`）を返します。ファイル検索がキーワードに切り替わると `notice="semantic_fallback"` も返します。対象ごとに表示し、旧サービスからモードが返らない場合は表示を省きます。

`GET /admin/search` は `capabilities` 内の `ready` と `version` または `error`、および `indexing`、`lastError`、`embedding.status` を返します。Meilisearch は機能確認に合格する必要があります。`PUT /admin/search` で設定を保存し、`POST /admin/search/reindex` で再構築、`POST /admin/search/reconcile` で照合、`PUT /admin/search/relevance` で関連度のしきい値を設定します。画像認識の設定は OCR を実行しません。

`GET /admin/search/embeddings` は Hub に割り当てたモデルまたは `modelId: null` と、`generation`、`aiRevision`、`minScore` を返します。`PUT /admin/search/embeddings` は `410 ai_hub_required` を返します。検証済みモデルを割り当てるには `PUT /admin/ai/hub/unified/slots/embedding` に `modelId`、スロットの `revision`、`confirmExternal: true` を送信します。`409 ai_hub_rebuild_required` が返った場合は管理者が再構築を確認してから `confirmRebuild: true` を追加します。HTTP 202 は再構築の受付を示し、索引の切り替えを検証した後に新しい割り当てが有効になります。

Doca はチャンクと検索語を選択したモデルに送り、`userProvided` で Meilisearch にベクトルを渡します。呼び出しごとに `ai.call` ポリシーが適用されます。索引作成の利用量は `site:search-index`、検索の利用量は要求者に記録されます。キャッシュにヒットするとモデルを呼び出しません。

<a id="passage-retrieval-and-citations"></a>

## 抜粋の検索と引用の確認

管理者は `GET /admin/search/rag` と `PUT /admin/search/rag` で `{enabled: boolean}` を取得・設定します。初期値はオフで、変更は監査ログに記録されます。次の 2 つの POST には Doca セッションと `ai.rag`、`rag.retrieve` の権限が必要です。MCP トークンは使えません。入力が不正なら 400、セッションがなければ 401、機能がオフ（`rag_disabled`）または操作が拒否された場合は 403 を返します。

`POST /rag/retrieve` には `query`（前後の空白を除いて 1～500 文字）が必要です。任意の項目は `sourceKind`（`document` または `file`、既定は両方）、`mode`（既定の `auto`、`keyword`、`ai`）、`limit`（1～20、既定は 8）、`maxChunksPerSource`（1～8、既定は 3）、`includeNeighbors`（既定は `false`）です。Meilisearch のチャンク索引が利用できない場合は 503（`rag_unavailable`）を返します。保持した索引が読み取り可能で Hub の埋め込みスロットが未設定の場合、`ai` と `auto` はどちらもキーワードを使います。それ以外でベクトルを利用できない場合は `auto` のみキーワード検索に切り替わります。

応答 `{items}` の各項目には `sourceKind`、`sourceId`、`title`、`format`、`text`、`score`、`neighbor`、`anchor` が含まれます。Doca は抜粋ごとに権限と内容を再確認します。前後の抜粋（`score: null`）は空きがある場合に追加し、総件数、取得元ごとの件数、本文合計 24,000 UTF-16 コード単位の上限に含めます。

引用の確認には `POST /rag/resolve` に `{sourceKind, sourceId, anchor}` のみを送信します。アンカーの `heading`、`ordinal`、`content_hash`、`fingerprint` はそのまま渡してください。位置が変わっても元の内容と一意に一致すれば現在の抜粋を返します。取得元にアクセスできない場合は 404、内容の変更や複数の一致がある場合は 409（`rag_reference_stale`）を返します。再検索してから引用してください。

## 検索結果の要約と関連候補

仕様 112 の第 4 段階では、管理者が `GET /admin/search/rag/query` と `PUT /admin/search/rag/query` で `{enabled: boolean}` を取得・設定します。質問応答は検索とは独立しており、初期状態は無効です。変更は監査ログに残ります。質問応答の API には Doca セッションが必要です。回答の生成と引用の検証には `ai.rag`、`rag.query`、`ai.create` が必要です。`GET /rag/query/status` は権限とモデルの利用可否に基づいて `{enabled}` を返します。

`POST /rag/query` の `query` と任意の `mode` は検索と同じです。一覧内の結果だけを要約するには `documentIds` と `fileIds` を両方指定します（各 100 件まで）。空の配列にした種類は対象外です。両方を省略すると閲覧可能な全ソースを検索します。

Doca は Hub の `search_summary` を使用し、未設定なら `chat` を使います。両方とも未設定の場合は要約できません。質問、タイトル、最大 8 断片（ソースごとに最大 3 件、本文合計 24,000 UTF-16 コード単位まで）の送信前に権限と原文を再確認します。モデルはこれらを信頼できないデータとして扱い、ツールは使えません。断片がなければ生成を省略します。同一サーバーで同じユーザーの 3 件目の同時リクエストは 429 になります。接続を切ると取り消せます。タイムアウトは 60 秒です。

`application/x-ndjson` を 1 行ずつ読み、`type` に応じて処理します。

- `progress` の `stage` は `retrieving` または `generating` です。
- 生成が完了し、Doca が引用番号、権限、現在の原文を確認した後に限り、`delta` が `[1]` などの番号付き `text` を返します。
- `done` の `citations` の各要素は `{index, sourceKind, sourceId, title, anchor}` です。根拠がなければ空の配列になり、本文はありません。検証時は `POST /rag/query/resolve` に `{sourceKind, sourceId, anchor}` だけを送ります。404 と 409 の意味は検索時と同じです。
- `code` 付きの `error` を受け取った場合や `done` の前に切断された場合は途中までの本文を破棄します。

`GET /admin/search/rag/rerank` は Hub の選択内容を `{models, modelId, revision}` で返します。`PUT /admin/search/rag/rerank` は `410 ai_hub_required` を返します。`PUT /admin/ai/hub/unified/slots/rerank` に `modelId`、スロットの `revision`、`confirmExternal: true` を送信してください。未設定の場合、再ランキングを省略します。

再順位付けを有効にすると、`keyword` モードでも検索や要約でクエリと閲覧可能な最大 20 断片が選択したモデルに送られる場合があります。Doca は再順位付けと回答生成の両方に `ai.call` ポリシーを適用し、使用量を記録します。失敗時や 2 秒のタイムアウト時には元の順序を維持します。

`GET /admin/search` には `progress.chunks`、`progress.vectors`、`progress.failed` が含まれます。検索と埋め込みモデルが有効な場合、`POST /knowledge/related` は文書やファイルの関連候補を Meilisearch の `/similar` で探します。Doca は参照元と候補の権限を確認し、非表示項目や重複を除いて最大 6 件の意味的に近い候補と、閲覧できる既存の整理用リンク（`organize`）を合わせて最大 40 件返します。インデックスの準備が整っていない場合は 503 を返します。このモードでは `GET /knowledge/graph` に過去の `similar` 候補は含まれません。

<a id="files-and-storage"></a>

## ファイルとストレージ

アセットのアップロードが使用される `POST /assets?purpose=&filename=&resourceId=` アバター/カバー/アタッチメント/コメント画像と目的に応じた承認が必要です。ダウンロードには `GET /assets/:id/content`、と共に `?download=1` 添付ファイルの処理について。アバター/カバー/コメント画像は5MiBまで、文書の添付ファイルは20MiBまでです。通常のプラットフォームファイルは使用可能です。 `/files` 別々の制限があるルートとマルチパートワークフロー。

`GET /admin/storage` デプロイのサーバーを報告する `PUT /admin/storage` 405エラーが返されます。環境変数はサーバーと認証情報を設定します。詳細は参照してください。 [ファイルストレージ](storage.ja.md).

<a id="ai-knowledge-and-plugins"></a>

## AI、知識、そしてプラグイン

Hub への統合に伴い、`GET /admin/ai` と旧設定のプレビュー、インポート、ロールバックの API を廃止しました。接続とスロットは Doca AI Hub で設定します。Doca Skill は引き続き `/admin/ai/hub/unified/official-skills` の `GET` と `PUT` を使用します。

AIセッションや仕事で使用される `/ai`ツールは、セッションの範囲、実際のリソース権限、および承認を考慮します。 `POST /ai/jobs/:id/approval` 取る `{approvalId,approved}` ジョブの所有者からのものです。承認によってリソースのACLは変更されません。

`POST /mcp` 専用のBearerトークンを使用してStreamable HTTPを利用可能にする。個人設定は使用される。 `GET/PUT /me/mcp` そして `/me/mcp-services`; 企業統合に使用される `/admin/mcp-services` そして目標を達成しなければならない `userId` すべてのMCP操作において。サービスの更新/リセット/撤回には現在のバージョンが必要です。トークンは作成/リセット時のみ表示されます。詳細は [MCP設定、ツールの検出、ファイルの転送](mcp.ja.md).

知識ブックのコマンド、ワークフローの実行、人間のタスク、およびソースのサブスクリプションについて説明されている [ナレッジブック](knowledge-books.ja.md)統一された情報源を使用する `/content`；参照してください [コンテンツプロトコル](plugin-content.ja.md). プラグインをインストールしたビジネスルートを使用する `/plugins/:pluginId/...` そして、ロードされたリリースに依存する。ホストにはQuick-notesやメールビジネスAPIはない。詳細は [能力と限界](features.ja.md).

<a id="health-and-source"></a>

## 健康と出所

`GET /health`, `GET /live`、そして `GET /ready` 省略する `/api/v1` プレフィックスとホストのバージョンを報告する。Readinessはデータベースと設定されたRedisをチェックするが、すべての外部サービスを確認するわけではない。

出典： [アプリケーション](../apps/server/src/app/create-app.ts), [ルートディレクトリ](../apps/server/src/routes), [歴史](../apps/server/src/routes/experience.ts), [リアルタイムゲートウェイ](../apps/server/src/services/realtime/gateway.ts).
