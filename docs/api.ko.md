<a id="http-api"></a>

# HTTP API

[中文](api.zh-CN.md)

이것은 주요 호스트 0.2.23 경로의 인덱스입니다. 실행 중입니다. `/api/openapi.json` 등록된 경로와 스키마를 설명합니다; 서버 코드는 권한 설정, 주석이 없는 필드, 그리고 동작 제한을 정의합니다. 이전 인터페이스는 그대로 유지됩니다. [연구](research.ko.md) 그리고 오늘 사용 가능하다고 가정할 수 없습니다.

<a id="conventions"></a>

## 관례/전통

표 경로에는 `/api/v1` 전제. 브라우저는 HttpOnly 세션 쿠키를 사용하며, 작성 시 설정된 Host와 동일 원본 Origin이 필요합니다. 네이티브 클라이언트는 호스트 인증 Bearer 세션을 사용하고, 플러그인 WebView는 제한된 플러그인 세션을 사용합니다. 공개 리소스는 권한이 부여된 읽기 경로만 노출합니다.

메타데이터 `version`, 설정 `revision`, 그리고 내용 `seq`/`epochId` 각각 다른 역할을 가지고 있습니다. 저장하기 전에 현재 값을 확인하세요. 409은 충돌이 있거나 지원되지 않는 프로토콜/상태를 의미하며, 덮어쓰는 권한은 없습니다. 페이징 방식은 경로에 따라 다릅니다. 그대로 따르세요. `nextCursor` 아니면 `nextOffset`누락된 콘텐츠 접근은 일반적으로 404를 반환하며, 시스템 관리자는 개인 콘텐츠 접근을 허용하지 않습니다.

<a id="accounts-and-administration"></a>

## 회계 및 관리

| 노선 | 목적과 허가 |
| --- | --- |
| `GET /bootstrap` | 현재 사용자, 사이트, 능력, 로드된 플러그인; 비밀 정보 없음 |
| `POST /auth/login`, `POST /auth/logout` | 비밀번호 로그인 / 로그아웃 |
| `POST /auth/register` | 입학 정책에 따른 등록; 대기 중인 학생은 세션을 받지 않습니다. |
| `GET /me` | 자신의 프로필과 선호도 |
| `GET /auth/providers` | 사용 가능한 신원 제공자 |
| `GET /admin/users` | 상태/q/커서를 포함한 관리자 사용자 쿼리 |
| `PATCH /admin/users/:id` | `{status:active\|disabled}`일반 사용자는 활성화/비활성화할 수 있음; 대기 중인 경우는 등록 검토가 필요함 |
| `GET /admin/registration-reviews` | 관리자 검토 목록 |
| `POST /admin/registration-reviews/:id` | `{decision:approved\|rejected,message?}`, 헌신적인 리뷰 |
| `GET /admin/stats` | 콘텐츠 허가 없이 집계된 통계 |
| `GET /admin/users/:id/resource-handover` | 비활성 계정 리소스 인벤토리; 관리자 전용 |
| `POST /admin/users/:id/resource-handover/preview`, `POST /admin/users/:id/resource-handover/execute` | 미리보기 / 선택된 소유권 및 권한을 확인하고 승인합니다; 보기 [자원 이전](admin-resource-handover.ko.md) |

연락 확인, 복구, 신원 연동, 보안 확인, 계정 정책, 그리고 콜백 기능이 포함되어 있습니다. [인증](authentication.ko.md). 플랫폼 자격 증명을 사용합니다 [서비스 설정](service-credentials.ko.md); 플러그인은 별도의 것을 사용합니다 [암호화된 자격 증명 서비스](plugin-credentials.ko.md).

<a id="documents-permissions-and-history"></a>

## 문서, 권한, 그리고 기록

| 노선 | 목적 |
| --- | --- |
| `GET /resources`, `GET /resources/:id` | 승인된 목록/상세 정보 |
| `POST /resources` | 문서/라이브러리를 생성합니다. 문서 형식은 rich_text/markdown/스프레드시트/프레젠테이션/캔버스입니다. |
| `PATCH /resources/:id` | 버전과 함께 메타데이터 업데이트 |
| `PUT /resources/:id/permissions` | 버전을 포함한 허가 설정 |
| `POST /resources/:id/transfer`, `POST /resources/:id/move` | 소유권 이전/이전 |
| `POST /resources/:id/copy` | 독립적인 사본 |
| `POST /resources/:id/trash`, `POST /resources/:id/restore` | 쓰레기 / 복원 |
| `GET /resources/:id/versions`, `POST /resources/:id/versions` | 역사 / 매뉴얼 스냅샷 |
| `GET /resources/:id/versions/:versionId` | 미리보기; 스프레드시트/슬라이드/캔버스 canRestore는 false입니다 |
| `POST /resources/:id/versions/:versionId/restore` | `{expectedSeq}`, 서식 있는 텍스트/마크다운을 위한 관리자 복원 |
| `POST /share/redeem` | 로그인된 미리보기 또는 문서 링크의 수락 |

콘텐츠 편집은 사용됩니다 `/api/v1/ws`; 보기 [협력](collaboration.ko.md)필드, 보조 자원, 그리고 상속은 있습니다. [권한](permission-inheritance.ko.md)공유와 역사는 있다. [문서 가이드](document-experience.ko.md).

<a id="comments-notifications-and-discovery"></a>

## 댓글, 알림, 발견

댓글을 작성하세요. `POST /resources/:id/comments` 그리고 `{richBody,parentId,anchor?}`. `richBody` 버전 1의 구조화된 코멘트입니다; 이전의 일반 텍스트 형태입니다. `body` 요청이 거부되었습니다. 업데이트하세요. `PATCH /resources/:id/comments/:commentId`댓글 버전과 richBody/deleted/resolved를 제공합니다. 단일 레벨의 답변, 이미지, 언급, 앵커에 대해 설명되어 있습니다. [댓글과 알림](comments-and-community.ko.md).

알림을 사용합니다. `GET /notifications`, `POST /notifications/read`, 그리고 `POST /notifications/read-all`WebSocket 불일치가 새로운 권한 부여된 읽기 작업을 트리거합니다. 발견, 컬렉션, 최근 활동, 그리고 초대장 정보도 포함됩니다. [발견](public-resource-discovery.ko.md); 참고 자료와 자산 다운로드는 여기에 있습니다 [편집기 통합](editor-integration.ko.md).

<a id="search"></a>

## 검색

사양 112의 2단계에서는 서버와 Web 클라이언트를 함께 업데이트해야 합니다. `GET /search/documents`와 `GET /files/search`는 결과별로 접근 권한을 다시 확인합니다. 일치하는 조각이 있는 항목에는 `matchedHeading`과 `matchedAnchor`가 포함될 수 있습니다. 하이브리드 검색은 문자열이 일치하지 않아도 동의어를 찾습니다. Meilisearch를 사용할 수 없거나 색인을 다시 만드는 동안에는 데이터베이스 전체 텍스트 검색으로 키워드를 찾습니다. 벡터를 사용할 수 없으면 파일은 키워드로 검색합니다. 업데이트 후 이전 벡터 색인이나 모델 선택이 남아 있고 Hub의 임베딩 슬롯에 모델이 연결되지 않았다면 색인을 유지하고 `mode=ai`에서도 데이터베이스 키워드로 문서를 검색합니다. 그 밖의 경우 명시적으로 요청한 의미 검색을 사용할 수 없으면 HTTP 503을 반환합니다.

키워드 검색과 의미 검색은 `profile`, `Word`, `Excel` 등을 포함한 검색어를 그대로 사용합니다. 대상 탭과 `format`, `scope` 등의 필터로 범위를 좁힐 수 있습니다. AI 요약은 별도 기능입니다.

로그인한 사용자는 `GET /search/status`로 설정 및 색인 준비 상태를 확인합니다. 응답에는 `status`(`disabled`, `pending`, `building`, `ready`, `unavailable`)만 포함됩니다. 두 API 모두 결과가 없어도 실제 `mode`(`keyword` 또는 `ai`)를 반환합니다. 파일 검색이 키워드로 전환되면 `notice="semantic_fallback"`도 반환합니다. 대상별로 표시하고 이전 서비스에서 모드를 제공하지 않으면 표시를 생략하세요.

`GET /admin/search`는 `capabilities`의 `ready`, `version` 또는 `error`와 함께 `indexing`, `lastError`, `embedding.status`를 반환합니다. Meilisearch는 기능 검사를 통과해야 합니다. `PUT /admin/search`로 설정을 저장하고, `POST /admin/search/reindex`로 색인을 다시 만들며, `POST /admin/search/reconcile`로 대조하고, `PUT /admin/search/relevance`로 관련성 기준을 조정합니다. 이미지 인식 설정은 OCR을 실행하지 않습니다.

`GET /admin/search/embeddings`는 Hub에 연결된 모델 또는 `modelId: null`과 함께 `generation`, `aiRevision`, `minScore`를 반환합니다. `PUT /admin/search/embeddings`는 `410 ai_hub_required`를 반환합니다. 검증된 모델을 연결하려면 `PUT /admin/ai/hub/unified/slots/embedding`에 `modelId`, 슬롯의 `revision`, `confirmExternal: true`를 보냅니다. `409 ai_hub_rebuild_required`가 반환되면 관리자가 재구축을 확인한 뒤 `confirmRebuild: true`를 추가합니다. HTTP 202는 재구축이 대기열에 들어갔다는 뜻입니다. 색인 전환을 검증한 후 새 연결을 적용합니다.

Doca는 선택한 모델에 조각과 검색어를 보내고 `userProvided`로 Meilisearch에 벡터를 전달합니다. 각 호출에 `ai.call` 정책을 적용합니다. 색인 사용량은 `site:search-index`에, 검색 사용량은 요청자에게 기록합니다. 캐시가 적중하면 모델을 호출하지 않습니다.

<a id="passage-retrieval-and-citations"></a>

## 본문 검색과 인용 확인

관리자는 `GET /admin/search/rag`와 `PUT /admin/search/rag`로 `{enabled: boolean}`을 조회하거나 설정합니다. 기본값은 꺼짐이며 변경 사항은 보안 감사 기록에 남습니다. 아래 두 POST 요청에는 Doca 세션과 `ai.rag`, `rag.retrieve` 권한이 필요합니다. MCP 토큰은 사용할 수 없습니다. 잘못된 필드는 400, 세션 누락은 401, 기능 꺼짐(`rag_disabled`) 또는 정책에 따른 거부는 403을 반환합니다.

`POST /rag/retrieve`에는 `query`(앞뒤 공백 제거 후 1~500자)가 필요합니다. 선택 필드는 `sourceKind`(`document` 또는 `file`, 기본값은 둘 다), `mode`(기본값 `auto`, `keyword` 또는 `ai`), `limit`(1–20, 기본값 8), `maxChunksPerSource`(1–8, 기본값 3), `includeNeighbors`(기본값 `false`)입니다. Meilisearch 조각 색인을 사용할 수 없으면 503(`rag_unavailable`)을 반환합니다. 보존한 색인을 읽을 수 있고 Hub 임베딩 슬롯이 비어 있으면 `ai`와 `auto` 모두 키워드를 사용합니다. 그 밖의 경우 벡터를 사용할 수 없으면 `auto`만 키워드 검색으로 전환합니다.

응답 `{items}`의 각 항목에는 `sourceKind`, `sourceId`, `title`, `format`, `text`, `score`, `neighbor`, `anchor`가 포함됩니다. Doca는 조각마다 권한과 내용을 다시 확인합니다. 인접 조각(`score: null`)은 남은 자리를 채우며 전체 개수, 출처별 개수, 본문 합계 24,000 UTF-16 코드 단위 제한에 포함됩니다.

인용을 확인하려면 `POST /rag/resolve`에 `{sourceKind, sourceId, anchor}`만 보내세요. 앵커의 `heading`, `ordinal`, `content_hash`, `fingerprint`를 그대로 유지하세요. 위치가 바뀌어도 원문과 일치하는 조각이 하나뿐이면 현재 조각을 반환합니다. 출처에 접근할 수 없으면 404, 내용이 바뀌었거나 일치하는 조각이 여럿이면 409(`rag_reference_stale`)를 반환합니다. 다시 검색한 뒤 인용하세요.

## 검색 결과 요약과 관련 항목 추천

명세 112의 4단계에서는 관리자가 `GET /admin/search/rag/query`와 `PUT /admin/search/rag/query`로 `{enabled: boolean}`을 조회하거나 설정합니다. 질의응답은 본문 검색과 별개이며 기본값은 꺼짐입니다. 변경 사항은 감사 기록에 남습니다. 질의응답 API에는 Doca 세션이 필요합니다. 답변 생성과 인용 확인에는 `ai.rag`, `rag.query`, `ai.create` 권한이 모두 필요합니다. `GET /rag/query/status`는 권한과 모델 사용 가능 여부에 따라 `{enabled}`를 반환합니다.

`POST /rag/query`의 `query`와 선택 사항인 `mode`는 검색 API와 같습니다. 목록에 있는 결과만 요약하려면 `documentIds`와 `fileIds`를 함께 보내세요(각각 최대 100개). 빈 배열을 보내면 해당 유형을 제외합니다. 둘 다 생략하면 읽을 수 있는 모든 출처를 검색합니다.

Doca는 Hub의 `search_summary`를 사용하며 연결된 모델이 없으면 `chat`을 사용합니다. 두 슬롯이 모두 비어 있으면 요약할 수 없습니다. 질문, 제목과 조각 최대 8개(출처별 최대 3개, 본문 합계 24,000 UTF-16 코드 단위 이내)를 보내기 전에 권한과 원문을 다시 확인합니다. 모델은 이를 신뢰할 수 없는 데이터로 처리하며 도구를 사용할 수 없습니다. 조각이 없으면 생성을 건너뜁니다. 서버 한 대에서 같은 사용자의 세 번째 동시 요청은 429를 반환합니다. 연결을 끊으면 취소되며 제한 시간은 60초입니다.

`application/x-ndjson`을 한 줄씩 읽고 `type`에 따라 처리하세요.

- `progress`의 `stage`는 `retrieving` 또는 `generating`입니다.
- 모델이 생성을 마치고 Doca가 인용 번호, 권한과 현재 원문을 확인한 뒤에만 `delta`가 `[1]` 등의 표시가 있는 `text`를 보냅니다.
- `done`의 `citations`에는 `{index, sourceKind, sourceId, title, anchor}`가 들어 있습니다. 근거가 없으면 목록이 비어 있고 본문도 없습니다. 인용을 확인하려면 `POST /rag/query/resolve`에 `{sourceKind, sourceId, anchor}`만 보내세요. 404와 409의 의미는 검색 API와 같습니다.
- `code`가 포함된 `error`를 받거나 `done` 전에 연결이 끊기면 미완성 본문을 버리세요.

`GET /admin/search/rag/rerank`는 현재 Hub 선택 항목을 `{models, modelId, revision}`으로 반환합니다. `PUT /admin/search/rag/rerank`는 `410 ai_hub_required`를 반환합니다. `PUT /admin/ai/hub/unified/slots/rerank`에 `modelId`, 슬롯의 `revision`, `confirmExternal: true`를 보냅니다. 연결된 모델이 없으면 재정렬을 건너뜁니다.

재정렬을 켜면 `keyword` 모드에서도 검색과 요약 과정에서 검색어와 읽기 권한이 있는 조각 최대 20개를 선택한 모델에 보낼 수 있습니다. Doca는 재정렬과 답변 생성에 `ai.call` 정책을 적용하고 사용량을 기록합니다. 실패하거나 2초가 지나면 원래 순서를 유지합니다.

`GET /admin/search`는 `progress.chunks`, `progress.vectors`, `progress.failed`를 제공합니다. 검색과 임베딩 모델을 활성화하면 `POST /knowledge/related`는 Meilisearch의 `/similar`로 문서와 파일의 관련 항목을 찾습니다. Doca는 출처와 대상의 권한을 확인하고 숨긴 항목과 중복을 제외한 의미 기반 추천 최대 6개와 열람할 수 있는 기존 정리 링크(`organize`)를 합해 최대 40개를 반환합니다. 색인이 준비되지 않으면 503을 반환합니다. 이 모드에서는 `GET /knowledge/graph`에 이전 `similar` 추천이 포함되지 않습니다.

<a id="files-and-storage"></a>

## 파일과 저장소

자산 업로드가 사용됩니다. `POST /assets?purpose=&filename=&resourceId=` 아바타/커버/첨부파일/코멘트 이미지와 목적에 맞는 권한으로 다운로드됩니다. `GET /assets/:id/content`, 함께 `?download=1` 첨부 파일 처리에 관한 내용입니다. 아바타/커버/코멘트 이미지는 5 MiB까지 허용되며, 문서 첨부 파일은 20 MiB까지 허용됩니다. 일반 플랫폼 파일은... `/files` 별도의 제한이 있는 경로와 다단계 워크플로우.

`GET /admin/storage` 배포 서버를 보고합니다. `PUT /admin/storage` 405 에러 반환. 환경 변수는 서버와 자격 정보를 설정합니다; 참조하세요. [파일 저장](storage.ko.md).

<a id="ai-knowledge-and-plugins"></a>

## AI, 지식, 그리고 플러그인

Hub 통합으로 `GET /admin/ai`와 이전 설정 미리 보기, 가져오기, 롤백 API가 제거되었습니다. Doca AI Hub에서 연결과 슬롯을 설정하세요. Doca Skill은 계속 `/admin/ai/hub/unified/official-skills`의 `GET`과 `PUT`을 사용합니다.

AI 세션과 작업은 사용됩니다 `/ai`도구는 세션 범위, 실제 리소스 권한, 그리고 승인을 고려합니다. `POST /ai/jobs/:id/approval` 가지다 `{approvalId,approved}` 작업 소유자로부터; 승인은 리소스 ACL을 변경하지 않습니다.

`POST /mcp` 전용 서비스 Bearer 토큰을 사용하여 Streamable HTTP을 노출합니다. 개인 설정은 사용됩니다. `GET/PUT /me/mcp` 그리고 `/me/mcp-services`; 회사 통합 작업에 사용됨 `/admin/mcp-services` 그리고 목표를 통과해야 합니다. `userId` 모든 MCP 작업에서. 서비스 업데이트/재설정/폐기는 현재 버전이 필요합니다. 토큰은 생성/재설정 시에만 표시됩니다. 참조하세요. [MCP 설정, 도구 발견 및 파일 전송](mcp.ko.md).

지식-북 명령어, 워크플로우 실행, 인간 작업 및 소스 구독에 대해 설명되어 있습니다. [지식 책](knowledge-books.ko.md). 통합된 소스가 사용됨 `/content`; 보기 [콘텐츠 프로토콜](plugin-content.ko.md)플러그인을 설치한 비즈니스 루트를 사용합니다. `/plugins/:pluginId/...` 로드된 릴리스에 의존합니다. 호스트에는 빠른 메모나 이메일 비즈니스 API가 없습니다; 참조하세요. [능력과 한계](features.ko.md).

<a id="health-and-source"></a>

## 건강과 출처

`GET /health`, `GET /live`, 그리고 `GET /ready` 생략하세요 `/api/v1` 프리픽스와 호스트 버전을 보고합니다. 준비 상태는 데이터베이스와 설정된 Redis를 확인하며, 모든 외부 서비스를 검증하지는 않습니다.

출처: [응용 프로그램](../apps/server/src/app/create-app.ts), [루트 디렉터리](../apps/server/src/routes), [역사](../apps/server/src/routes/experience.ts), [실시간 게이트웨이](../apps/server/src/services/realtime/gateway.ts).
