<a id="http-api"></a>

# HTTP API

[English](api.md)

本頁為宿主 0.2.23 的主要介面索引。執行中的 `/api/openapi.json` 提供已註冊路由及 schema，服務端程式碼是授權、未標註欄位和行為限制的最終依據。舊介面記錄見[研發資料](research.zh-Hant.md)，不能據此呼叫當前發行版。

<a id="通用约定"></a>

## 通用約定

下表路徑以 `/api/v1` 為字首。瀏覽器使用 HttpOnly 會話 Cookie；寫請求要求配置的 Host 和同源 Origin。原生客戶端使用宿主認證 Bearer 會話，外掛 WebView 使用受限的外掛會話。公開資源只開放其實際允許的讀入口。

後設資料 `version`、配置 `revision`、正文 `seq`/`epochId` 各有職責；讀取最新值後提交。409 表示衝突或協議/狀態不支援，不自動強制覆蓋。分頁引數因介面而異，按 `nextCursor` 或 `nextOffset` 繼續。無內容閱讀權通常返回 404，系統管理權不會授予私有正文訪問。

<a id="账号与管理"></a>

## 賬號與管理

| 介面 | 用途與許可權 |
| --- | --- |
| `GET /bootstrap` | 當前使用者、站點、能力和已載入外掛；不返回金鑰 |
| `POST /auth/login`、`POST /auth/logout` | 密碼登入 / 退出 |
| `POST /auth/register` | 按站點准入規則註冊；pending 不發會話 |
| `GET /me` | 本人資料和偏好 |
| `GET /auth/providers` | 可用身份源 |
| `GET /admin/users` | 管理員使用者查詢，支援 status/q/cursor |
| `PATCH /admin/users/:id` | `{status:active\|disabled}`，啟停普通使用者；pending 必須走註冊審批 |
| `GET /admin/registration-reviews` | 管理員審批列表 |
| `POST /admin/registration-reviews/:id` | `{decision:approved\|rejected,message?}`，獨立審批 |
| `GET /admin/stats` | 聚合統計，不授予內容許可權 |
| `GET /admin/users/:id/resource-handover` | 停用賬號的資源清單，僅管理員可用 |
| `POST /admin/users/:id/resource-handover/preview`、`POST /admin/users/:id/resource-handover/execute` | 預覽／確認所選所有權和授權變更，見[資源交接](admin-resource-handover.zh-Hant.md) |

聯絡方式驗證碼、恢復、身份繫結、安全驗證、賬號策略和外部身份回撥見[身份認證](authentication.zh-Hant.md)。服務憑據見[憑據說明](service-credentials.zh-Hant.md)，外掛憑證使用獨立[加密服務](plugin-credentials.zh-Hant.md)。

<a id="文档、权限与历史"></a>
<a id="文档权限与历史"></a>

## 文件、許可權與歷史

| 介面 | 用途 |
| --- | --- |
| `GET /resources`、`GET /resources/:id` | 經過許可權過濾的列表 / 詳情 |
| `POST /resources` | 建立文件或知識庫；文件格式為 rich_text/markdown/spreadsheet/presentation/canvas |
| `PATCH /resources/:id` | 帶 version 修改後設資料 |
| `PUT /resources/:id/permissions` | 帶 version 配置許可權 |
| `POST /resources/:id/transfer`、`POST /resources/:id/move` | 所有權轉移 / 移動 |
| `POST /resources/:id/copy` | 建立獨立副本 |
| `POST /resources/:id/trash`、`POST /resources/:id/restore` | 回收站刪除 / 恢復 |
| `GET /resources/:id/versions`、`POST /resources/:id/versions` | 歷史列表 / 手動快照 |
| `GET /resources/:id/versions/:versionId` | 預覽；表格、幻燈片、畫布的 canRestore 為 false |
| `POST /resources/:id/versions/:versionId/restore` | `{expectedSeq}`，管理者恢復富文字/Markdown |
| `POST /share/redeem` | 登入後預覽或接受文件連結 |

正文編輯使用 `/api/v1/ws`，見[協同](collaboration.zh-Hant.md)。許可權欄位、來源和繼承見[許可權](permission-inheritance.zh-Hant.md)；分享及歷史見[文件指南](document-experience.zh-Hant.md)。

<a id="评论、通知与发现"></a>
<a id="评论通知与发现"></a>

## 評論、通知與發現

評論建立使用 `POST /resources/:id/comments`，請求為 `{richBody,parentId,anchor?}`。`richBody` 是 version 1 的結構化評論，不接受舊純文字 `body` 請求。修改使用 `PATCH /resources/:id/comments/:commentId`，帶評論 version 及 richBody/deleted/resolved 操作。單層回覆、圖片、提及和錨點限制見[評論與通知](comments-and-community.zh-Hant.md)。

通知使用 `GET /notifications`、`POST /notifications/read`、`POST /notifications/read-all`。WebSocket 失效事件觸發重新讀取；列表重新鑑權。發現、收錄、最近訪問和邀請介面見[發現說明](public-resource-discovery.zh-Hant.md)；引用和附件下載見[編輯器整合](editor-integration.zh-Hant.md)。

<a id="搜索"></a>

## 搜尋

規格 112 第二階段要求伺服器與 Web 同步升級。`GET /search/documents` 和 `GET /files/search` 逐項複核存取權限。命中區塊時，結果項目可包含 `matchedHeading` 和 `matchedAnchor`。混合檢索支援同義表達，無須字面相符。Meilisearch 無法使用或正在重建時，關鍵字搜尋會使用資料庫全文檢索。向量無法使用時，檔案搜尋會改用關鍵字。升級後若保留舊向量索引或模型選擇，但未綁定 Hub 向量化槽位，Doca 會保留索引，文件搜尋改用資料庫關鍵字檢索，即使指定 `mode=ai` 也一樣。其他情況下，若明確要求語意搜尋但服務無法使用，則回傳 HTTP 503。

「關鍵詞」和「語意」都保留完整搜尋詞，包括 `profile`、`Word` 和 `Excel`。請透過來源標籤及 `format`、`scope` 等明確條件縮小範圍。AI 摘要是獨立操作。

登入後可用 `GET /search/status` 查看本機設定與索引是否就緒。回應只含 `status`，值為 `disabled`, `pending`, `building`, `ready`, `unavailable`。兩個搜尋端點即使沒有結果也會傳回實際執行的 `mode`（`keyword` 或 `ai`）。檔案搜尋從語意退回關鍵詞時還會傳回 `notice="semantic_fallback"`。請依來源分別標示。舊服務未提供模式時不顯示比對方式。

`GET /admin/search` 回傳 `capabilities` 下的 `ready`、`version` 或 `error`，以及 `indexing`、`lastError` 和 `embedding.status`。Meilisearch 須通過功能檢查。`PUT /admin/search` 儲存設定，`POST /admin/search/reindex` 重建索引，`POST /admin/search/reconcile` 核對索引，`PUT /admin/search/relevance` 調整相關性門檻。圖片辨識偏好不會啟動 OCR。

`GET /admin/search/embeddings` 回傳 Hub 已綁定的模型或 `modelId: null`，以及 `generation`、`aiRevision` 和 `minScore`。`PUT /admin/search/embeddings` 回傳 `410 ai_hub_required`。請透過 `PUT /admin/ai/hub/unified/slots/embedding` 綁定已驗證的模型，提交 `modelId`、該槽位的 `revision` 和 `confirmExternal: true`。收到 `409 ai_hub_rebuild_required` 後，須經管理員確認才能加入 `confirmRebuild: true`。HTTP 202 僅表示重建已排入佇列，新綁定會在索引切換驗證通過後生效。

Doca 將區塊和查詢詞傳送至所選模型，透過 `userProvided` 向 Meilisearch 提供向量。每次要求均受 `ai.call` 原則控管。背景建立索引的用量歸屬 `site:search-index`，查詢用量歸屬請求者。命中快取時不會呼叫模型。

<a id="片段检索与引用"></a>

## 片段檢索與引用

管理員透過 `GET /admin/search/rag` 和 `PUT /admin/search/rag` 讀取或設定 `{enabled: boolean}`。預設關閉，變更記入安全稽核。以下兩個 POST 端點都需要 Doca 工作階段以及 `ai.rag` 和 `rag.retrieve` 權限，無法使用 MCP 權杖存取。參數錯誤回傳 400，缺少工作階段回傳 401，開關關閉（`rag_disabled`）或政策拒絕回傳 403。

`POST /rag/retrieve` 需傳入 `query`（去除前後空白後 1–500 個字元）。選填欄位包括 `sourceKind`（`document` 或 `file`，預設兩者皆搜尋）、`mode`（預設 `auto`，可選 `keyword` 或 `ai`）、`limit`（1–20，預設 8）、`maxChunksPerSource`（1–8，預設 3）與 `includeNeighbors`（預設 `false`）。Meilisearch 區塊索引無法使用時回傳 503（`rag_unavailable`）。若保留的舊索引可讀且 Hub 向量化槽位未綁定，`ai` 和 `auto` 都使用關鍵字檢索。其他情況下，向量無法使用時只有 `auto` 會改用關鍵字檢索。

例如，送出 `{"query":"發行說明","sourceKind":"document","includeNeighbors":true}` 會回傳 `{items}`。每項包含 `sourceKind`、`sourceId`、`title`、`format`、`text`、`score`、`neighbor` 和 `anchor`。Doca 逐項複核權限與內容。相鄰片段僅填補剩餘名額，`score` 為 `null`，同樣受總數、單一來源數量及內文合計 24,000 個 UTF-16 碼元的限制。

驗證引用時，僅將回傳的 `{sourceKind, sourceId, anchor}` 傳給 `POST /rag/resolve`。完整保留錨點中的 `heading`、`ordinal`、`content_hash`、`fingerprint`。即使序號變更，只要能唯一比對原片段，仍會回傳目前的片段。來源無法存取時回傳 404。內容變更或比對結果不唯一時回傳 409（`rag_reference_stale`），請重新檢索後再引用。

## 搜尋結果摘要與相關推薦

規格 112 第四階段中，管理員透過 `GET /admin/search/rag/query` 和 `PUT /admin/search/rag/query` 讀取或設定 `{enabled: boolean}`。問答與檢索可分別啟用，預設關閉，變更記入安全稽核。問答端點僅接受 Doca 工作階段，產生回答和驗證引用都需要 `ai.rag`、`rag.query` 和 `ai.create`。`GET /rag/query/status` 依權限和可用模型回傳 `{enabled}`。

`POST /rag/query` 的 `query` 和選用的 `mode` 與檢索端點相同。若只要摘要清單內的結果，請一併傳入 `documentIds` 和 `fileIds`，每類最多 100 筆。空陣列會排除該類來源，兩者皆省略則搜尋所有可讀來源。

Doca 使用 Hub 的 `search_summary` 槽位，未綁定時沿用 `chat`。兩者都未綁定時無法產生摘要。傳送問題、標題和最多 8 個片段（每個來源最多 3 個，內文合計最多 24,000 個 UTF-16 碼元）前會重新確認權限和原文。模型將這些內容當作不可信資料處理，無法使用工具。沒有片段時略過生成。單一伺服器上同一使用者的第 3 個並行請求會收到 429。中斷連線可取消請求，逾時為 60 秒。

逐行解析 `application/x-ndjson`，依 `type` 處理事件。

- `progress` 的 `stage` 為 `retrieving` 或 `generating`。
- 模型完成生成且 Doca 驗證引用編號、權限和目前原文後，`delta` 才會傳回帶有 `[1]` 等標記的 `text`。
- `done` 的 `citations` 每筆包含 `{index, sourceKind, sourceId, title, anchor}`。沒有證據時引用為空陣列，無內文。驗證時僅將 `{sourceKind, sourceId, anchor}` 傳給 `POST /rag/query/resolve`，404 和 409 的意義與檢索引用相同。
- 收到帶 `code` 的 `error` 或串流在 `done` 前中斷時，請捨棄未完成的內文。

`GET /admin/search/rag/rerank` 回傳目前 Hub 選擇的 `{models, modelId, revision}`。`PUT /admin/search/rag/rerank` 回傳 `410 ai_hub_required`。請改用 `PUT /admin/ai/hub/unified/slots/rerank`，提交 `modelId`、該槽位的 `revision` 和 `confirmExternal: true`。未綁定時略過重新排序。

啟用重新排序後，即使用 `keyword` 模式，檢索和摘要也可能將查詢詞及最多 20 個已授權片段傳給排序模型。重新排序和生成回答皆受 `ai.call` 政策控管並記錄用量。失敗或逾時（2 秒）時保留原排序。

`GET /admin/search` 提供 `progress.chunks`、`progress.vectors` 和 `progress.failed`。啟用搜尋並選擇向量模型後，`POST /knowledge/related` 透過 Meilisearch `/similar` 為文件和檔案尋找相關內容。Doca 重新確認來源和目標權限，排除隱藏及重複項目，回傳最多 6 筆語意推薦和現有且有權檢視的 `organize` 整理關聯，合計最多 40 筆。索引尚未就緒時回傳 503。此模式下，`GET /knowledge/graph` 不會回傳過去的 `similar` 推薦。

<a id="文件与存储"></a>

## 檔案與儲存

資產上傳：`POST /assets?purpose=&filename=&resourceId=`，支援 avatar/cover/attachment/comment_image，按用途校驗許可權。下載：`GET /assets/:id/content`；強制下載加 `?download=1`。頭像/封面/評論圖片最大 5 MiB，正文附件最大 20 MiB。普通平臺檔案透過 `/files` 系列介面上傳，使用獨立限額及分片流程。

`GET /admin/storage` 只讀展示部署後端；`PUT /admin/storage` 返回 405。後端和憑據透過環境變數配置，詳見[檔案儲存](storage.zh-Hant.md)。

<a id="ai、知识与插件"></a>
<a id="ai知识与插件"></a>

## AI、知識與外掛

統一使用 Hub 後，`GET /admin/ai` 和舊設定預覽、匯入與復原介面已移除。請在 Doca AI Hub 設定連線並綁定模型。Doca Skill 仍透過 `GET` 和 `PUT` 存取 `/admin/ai/hub/unified/official-skills`。

AI 會話和任務位於 `/ai`，模型工具受會話範圍、真實資源許可權和審批約束。`POST /ai/jobs/:id/approval` 接受 `{approvalId,approved}`，僅任務所屬使用者可決定；審批不改變使用者原有資源許可權。

`POST /mcp` 使用獨立服務 Bearer token 提供 Streamable HTTP。個人設定使用 `GET/PUT /me/mcp` 和 `/me/mcp-services`；公司整合使用 `/admin/mcp-services`，每次 MCP 操作須傳目標 `userId`。服務更新、重置 token 和撤銷均要求當前 revision；token 僅在建立/重置後顯示。詳見 [MCP 配置、工具發現和檔案傳輸](mcp.zh-Hant.md)。

知識冊命令、編排執行、人工待辦與來源訂閱見[知識冊](knowledge-books.zh-Hant.md)；統一來源在 `/content`，見[內容協議](plugin-content.zh-Hant.md)。已安裝外掛業務路由為 `/plugins/:pluginId/...`，實際可用性取決於當前載入的包。宿主沒有隨手記或郵箱專用業務 API，見[功能與邊界](features.zh-Hant.md)。

<a id="健康与源码"></a>

## 健康與原始碼

`GET /health`、`GET /live`、`GET /ready` 不帶 `/api/v1` 字首；響應報告宿主版本。ready 檢查資料庫及已配置的 Redis，不代替完整外部服務驗收。

路由來源：[應用](../apps/server/src/app/create-app.ts)、[路由目錄](../apps/server/src/routes)、[歷史介面](../apps/server/src/routes/experience.ts)、[實時閘道器](../apps/server/src/services/realtime/gateway.ts)。
