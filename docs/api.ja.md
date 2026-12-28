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

仕様 112 の第 2 段階では、サーバーと Web クライアントを同時に更新します。`GET /search/documents` と `GET /files/search` は各結果のアクセス権を再確認します。チャンクに一致した項目には `matchedHeading` と `matchedAnchor` が付くことがあります。ハイブリッド検索では文字列が一致しなくても同義語を検索できます。Meilisearch が利用できないときや再構築中は、データベースの全文検索でキーワードを検索します。ベクトルを利用できない場合、ファイルはキーワード検索に切り替わり、文書検索で `mode=ai` を明示すると HTTP 503 が返ります。

`GET /admin/search` は `capabilities` 内の `ready` と `version` または `error`、および `indexing`、`lastError`、`embedding.status` を返します。Meilisearch は機能確認に合格する必要があります。`PUT /admin/search` で設定を保存し、`POST /admin/search/reindex` で再構築、`POST /admin/search/reconcile` で照合、`PUT /admin/search/relevance` で関連度のしきい値を設定します。画像認識の設定は OCR を実行しません。

`GET /admin/search/embeddings` は秘密情報を除いたモデルの候補と、選択した `modelId`、`generation`、`aiRevision`、`minScore` を返します。更新後は既存モデルを選択し直してください。`PUT /admin/search/embeddings` が受け付けるのは `{generation, aiRevision, modelId}` のみです。`modelId` を `null` にするとキーワード検索のみに切り替わります。保存後は新しい世代と選択結果を返し、再構築を要求します。設定のリビジョンが古い場合や再構築中は HTTP 409 が返ります。従来のリモート埋め込みテンプレート、削除 API、タスクのポーリングは廃止されました。

Doca はチャンクと検索語を選択したモデルに送り、`userProvided` で Meilisearch にベクトルを渡します。呼び出しごとに `ai.call` ポリシーが適用されます。索引作成の利用量は `site:search-index`、検索の利用量は要求者に記録されます。キャッシュにヒットするとモデルを呼び出しません。

<a id="passage-retrieval-and-citations"></a>

## 抜粋の検索と引用の確認

管理者は `GET /admin/search/rag` と `PUT /admin/search/rag` で `{enabled: boolean}` を取得・設定します。初期値はオフで、変更は監査ログに記録されます。次の 2 つの POST には Doca セッションと `ai.rag`、`rag.retrieve` の権限が必要です。MCP トークンは使えません。入力が不正なら 400、セッションがなければ 401、機能がオフ（`rag_disabled`）または操作が拒否された場合は 403 を返します。

`POST /rag/retrieve` には `query`（前後の空白を除いて 1～500 文字）が必要です。任意の項目は `sourceKind`（`document` または `file`、既定は両方）、`mode`（既定の `auto`、`keyword`、`ai`）、`limit`（1～20、既定は 8）、`maxChunksPerSource`（1～8、既定は 3）、`includeNeighbors`（既定は `false`）です。Meilisearch のチャンク索引が利用できない場合は 503（`rag_unavailable`）を返します。ベクトルが利用できないときは `auto` のみハイブリッド検索からキーワード検索へ切り替えます。

応答 `{items}` の各項目には `sourceKind`、`sourceId`、`title`、`format`、`text`、`score`、`neighbor`、`anchor` が含まれます。Doca は抜粋ごとに権限と内容を再確認します。前後の抜粋（`score: null`）は空きがある場合に追加し、総件数、取得元ごとの件数、本文合計 24,000 UTF-16 コード単位の上限に含めます。

引用の確認には `POST /rag/resolve` に `{sourceKind, sourceId, anchor}` のみを送信します。アンカーの `heading`、`ordinal`、`content_hash`、`fingerprint` はそのまま渡してください。位置が変わっても元の内容と一意に一致すれば現在の抜粋を返します。取得元にアクセスできない場合は 404、内容の変更や複数の一致がある場合は 409（`rag_reference_stale`）を返します。再検索してから引用してください。

<a id="files-and-storage"></a>

## ファイルとストレージ

アセットのアップロードが使用される `POST /assets?purpose=&filename=&resourceId=` アバター/カバー/アタッチメント/コメント画像と目的に応じた承認が必要です。ダウンロードには `GET /assets/:id/content`、と共に `?download=1` 添付ファイルの処理について。アバター/カバー/コメント画像は5MiBまで、文書の添付ファイルは20MiBまでです。通常のプラットフォームファイルは使用可能です。 `/files` 別々の制限があるルートとマルチパートワークフロー。

`GET /admin/storage` デプロイのサーバーを報告する `PUT /admin/storage` 405エラーが返されます。環境変数はサーバーと認証情報を設定します。詳細は参照してください。 [ファイルストレージ](storage.ja.md).

<a id="ai-knowledge-and-plugins"></a>

## AI、知識、そしてプラグイン

AIセッションや仕事で使用される `/ai`ツールは、セッションの範囲、実際のリソース権限、および承認を考慮します。 `POST /ai/jobs/:id/approval` 取る `{approvalId,approved}` ジョブの所有者からのものです。承認によってリソースのACLは変更されません。

`POST /mcp` 専用のBearerトークンを使用してStreamable HTTPを利用可能にする。個人設定は使用される。 `GET/PUT /me/mcp` そして `/me/mcp-services`; 企業統合に使用される `/admin/mcp-services` そして目標を達成しなければならない `userId` すべてのMCP操作において。サービスの更新/リセット/撤回には現在のバージョンが必要です。トークンは作成/リセット時のみ表示されます。詳細は [MCP設定、ツールの検出、ファイルの転送](mcp.ja.md).

知識ブックのコマンド、ワークフローの実行、人間のタスク、およびソースのサブスクリプションについて説明されている [ナレッジブック](knowledge-books.ja.md)統一された情報源を使用する `/content`；参照してください [コンテンツプロトコル](plugin-content.ja.md). プラグインをインストールしたビジネスルートを使用する `/plugins/:pluginId/...` そして、ロードされたリリースに依存する。ホストにはQuick-notesやメールビジネスAPIはない。詳細は [能力と限界](features.ja.md).

<a id="health-and-source"></a>

## 健康と出所

`GET /health`, `GET /live`、そして `GET /ready` 省略する `/api/v1` プレフィックスとホストのバージョンを報告する。Readinessはデータベースと設定されたRedisをチェックするが、すべての外部サービスを確認するわけではない。

出典： [アプリケーション](../apps/server/src/app/create-app.ts), [ルートディレクトリ](../apps/server/src/routes), [歴史](../apps/server/src/routes/experience.ts), [リアルタイムゲートウェイ](../apps/server/src/services/realtime/gateway.ts).
