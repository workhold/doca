<a id="http-api"></a>

# API HTTP

[中文](api.zh-CN.md)

Este es un índice de las rutas principales del host 0.2.23. En ejecución `/api/openapi.json` Describen rutas y esquemas registrados; el código del servidor define la autorización, los campos no anotados y los límites de comportamiento. Las antiguas interfaces se conservan. [investigación](research.es.md) y no puede asumirse que esté disponible hoy.

<a id="conventions"></a>

## Convenciones

Los caminos de la tabla tienen `/api/v1` Prefijo. Los navegadores utilizan cookies de sesión HttpOnly; las escrituras requieren el Host configurado y la misma origen. Los clientes nativos utilizan sesiones Bearer autenticadas por host; los WebViews de plugin utilizan sesiones de plugin con ámbito limitado. Los recursos públicos exponen únicamente sus rutas de lectura autorizadas.

Metadatos `version`, configuración `revision`, y contenido `seq`/`epochId` Tienen roles diferentes. Lea los valores actuales antes de escribir. Un 409 indica un conflicto o un protocolo/estado no soportado; nunca significa permiso para sobrescribir. La paginación varía según la ruta; siga `nextCursor` o `nextOffset`El acceso al contenido faltante generalmente devuelve 404; la administración del sistema no permite acceso a contenido privado.

<a id="accounts-and-administration"></a>

## Cuentas y administración

| Ruta | Propósito y permiso |
| --- | --- |
| `GET /bootstrap` | Usuario actual, sitio, capacidades, complementos cargados; sin secretos |
| `POST /auth/login`, `POST /auth/logout` | Inicio de sesión con contraseña / cierre de sesión |
| `POST /auth/register` | Registro bajo la política de admisión; los pendientes no reciben ninguna sesión. |
| `GET /me` | Perfil y preferencias personales |
| `GET /auth/providers` | Provedores de identidad disponibles |
| `GET /admin/users` | Pregunta de usuario administrador con estado/q/cursor |
| `PATCH /admin/users/:id` | `{status:active\|disabled}`, usuarios comunes pueden activar/desactivar; los que están en espera requieren revisión de registro |
| `GET /admin/registration-reviews` | Lista de revisión del administrador |
| `POST /admin/registration-reviews/:id` | `{decision:approved\|rejected,message?}`, revisión dedicada |
| `GET /admin/stats` | Estadísticas agregadas sin permiso de contenido |
| `GET /admin/users/:id/resource-handover` | Inventario de recursos de cuenta deshabilitada; solo para administradores |
| `POST /admin/users/:id/resource-handover/preview`, `POST /admin/users/:id/resource-handover/execute` | Vista previa / confirma la propiedad y los permisos seleccionados; ver [Entrega de recursos](admin-resource-handover.es.md) |

Verificación de contacto, recuperación, vinculación de identidad, verificación de seguridad, políticas de cuenta y llamadas de retorno están en [autenticación](authentication.es.md)Las credenciales de la plataforma se utilizan [Configuración de servicio](service-credentials.es.md); los complementos utilizan un espacio separado [servicio de credenciales encriptadas](plugin-credentials.es.md).

<a id="documents-permissions-and-history"></a>

## Documentos, permisos e historial

| Ruta | Propósito |
| --- | --- |
| `GET /resources`, `GET /resources/:id` | Lista/detalle autorizada |
| `POST /resources` | Crea documento/biblioteca; los formatos de documento son rich_text/markdown/hoja de cálculo/lienzo/presentación |
| `PATCH /resources/:id` | Actualización de metadatos con versión |
| `PUT /resources/:id/permissions` | Configuración de permisos con versión |
| `POST /resources/:id/transfer`, `POST /resources/:id/move` | Transferencia de propiedad / mudanza |
| `POST /resources/:id/copy` | Copia independiente |
| `POST /resources/:id/trash`, `POST /resources/:id/restore` | Basura / restaurar |
| `GET /resources/:id/versions`, `POST /resources/:id/versions` | Historia / snapshot manual |
| `GET /resources/:id/versions/:versionId` | Vista previa; hoja de cálculo/libro de diapositivas/lienzo no se puede restaurar |
| `POST /resources/:id/versions/:versionId/restore` | `{expectedSeq}`, gestor de restauración para texto enriquecido/Markdown |
| `POST /share/redeem` | Vista previa de inicio de sesión o aceptación de un enlace a documento |

La edición de contenido utiliza `/api/v1/ws`; ver [colaboración](collaboration.es.md)Los campos, las fuentes de asignación y la herencia están en [permisos](permission-inheritance.es.md)El compartir y la historia están en… [guía de documentos](document-experience.es.md).

<a id="comments-notifications-and-discovery"></a>

## Comentarios, notificaciones y descubrimientos

Crea un comentario con `POST /resources/:id/comments` y `{richBody,parentId,anchor?}`. `richBody` Es un comentario estructurado de versión 1; el anterior es texto plano. `body` La solicitud fue rechazada. Actualización. `PATCH /resources/:id/comments/:commentId`, suministrando la versión de comentario y richBody/deleted/resolved. Las respuestas de un solo nivel, imágenes, menciones y anclajes se describen en [Comentarios y notificaciones](comments-and-community.es.md).

Las notificaciones se usan `GET /notifications`, `POST /notifications/read`, y `POST /notifications/read-all`Las invalidaciones de WebSocket activan una nueva lectura autorizada. El descubrimiento, las colecciones, la actividad reciente y las invitaciones están en [descubrimiento](public-resource-discovery.es.md); las referencias y descargas de activos se encuentran en [integración de editor](editor-integration.es.md).

<a id="search"></a>

## Buscar

La fase 2 de la especificación 112 requiere actualizar el servidor y el cliente Web a la vez. `GET /search/documents` y `GET /files/search` vuelven a comprobar el acceso a cada resultado. Las coincidencias por fragmento pueden incluir `matchedHeading` y `matchedAnchor` en cada elemento. La búsqueda híbrida admite sinónimos sin exigir coincidencia literal. Durante una reconstrucción o si Meilisearch no está disponible, las consultas por palabras clave usan el índice de texto completo de la base de datos. Sin vectores, los archivos se buscan por palabras clave. Si tras actualizar queda un índice vectorial o una selección anterior sin un modelo de vectores vinculado en Hub, Doca conserva el índice y busca documentos por palabras clave en la base de datos incluso con `mode=ai`. En los demás casos, una solicitud semántica explícita no disponible devuelve HTTP 503.

La búsqueda por palabras clave y la búsqueda semántica conservan la consulta completa, incluidos `profile`, `Word` y `Excel`. Usa las pestañas de origen y los filtros explícitos como `format` y `scope`. El resumen con IA sigue siendo independiente.

Tras iniciar sesión, `GET /search/status` indica si la configuración local y el índice están listos. Solo devuelve `status` (`disabled`, `pending`, `building`, `ready`, `unavailable`). Ambas búsquedas devuelven el `mode` real (`keyword` o `ai`) incluso sin resultados. Si los archivos pasan a la búsqueda por palabras clave, se incluye `notice="semantic_fallback"`. Indica el modo por origen y omítelo si un servidor antiguo no lo comunica.

`GET /admin/search` devuelve `ready`, `version` o `error` en `capabilities`, junto con `indexing`, `lastError` y `embedding.status`. Meilisearch debe superar la comprobación de capacidades. Usa `PUT /admin/search` para guardar ajustes, `POST /admin/search/reindex` para reconstruir, `POST /admin/search/reconcile` para conciliar y `PUT /admin/search/relevance` para cambiar el umbral. La preferencia de reconocimiento de imágenes no ejecuta OCR.

`GET /admin/search/embeddings` devuelve el modelo vinculado en Hub o `modelId: null`, junto con `generation`, `aiRevision` y `minScore`. `PUT /admin/search/embeddings` devuelve `410 ai_hub_required`. Para vincular un modelo verificado, envíe `modelId`, la `revision` de la ranura y `confirmExternal: true` a `PUT /admin/ai/hub/unified/slots/embedding`. Si recibe `409 ai_hub_rebuild_required`, confirme la reconstrucción con el administrador antes de añadir `confirmRebuild: true`. HTTP 202 indica que la reconstrucción está en cola. El cambio se aplica una vez verificado el intercambio de índices.

Doca envía los fragmentos y las consultas al modelo elegido y entrega los vectores a Meilisearch mediante `userProvided`. Cada intento pasa por la política `ai.call`. El consumo de indexación corresponde a `site:search-index` y el de las consultas al solicitante. Los aciertos de caché no llaman al modelo.

<a id="passage-retrieval-and-citations"></a>

## Recuperación de fragmentos y citas

Los administradores leen o modifican `{enabled: boolean}` con `GET /admin/search/rag` y `PUT /admin/search/rag`. La opción está desactivada de forma predeterminada y cada cambio se registra en la auditoría. Ambas rutas POST requieren una sesión de Doca, `ai.rag` y `rag.retrieve`. Rechazan los tokens MCP. Los campos no válidos devuelven 400, la falta de sesión 401 y la opción desactivada (`rag_disabled`) o una operación denegada 403.

`POST /rag/retrieve` exige `query` (1–500 caracteres tras quitar los espacios iniciales y finales). Los campos opcionales son `sourceKind` (`document` o `file`, ambos por defecto), `mode` (`auto` por defecto, `keyword` o `ai`), `limit` (1–20, por defecto 8), `maxChunksPerSource` (1–8, por defecto 3) e `includeNeighbors` (`false` por defecto). Si el índice de fragmentos de Meilisearch no está disponible, se devuelve 503 (`rag_unavailable`). Con un índice conservado legible y sin un modelo de vectores vinculado en Hub, tanto `ai` como `auto` usan palabras clave. En los demás casos sin vectores, solo `auto` puede pasar a palabras clave.

La respuesta `{items}` incluye `sourceKind`, `sourceId`, `title`, `format`, `text`, `score`, `neighbor` y `anchor` por fragmento. Doca verifica los permisos y el contenido de cada uno. Los fragmentos adyacentes (`score: null`) ocupan los lugares libres y cuentan para los límites total y por fuente y el máximo de 24 000 unidades de código UTF-16 de texto.

Para verificar una cita, envíe solo `{sourceKind, sourceId, anchor}` a `POST /rag/resolve`. Conserve `heading`, `ordinal`, `content_hash` y `fingerprint` del ancla. Si hay una única coincidencia sin cambios, se devuelve el fragmento actual aunque haya cambiado de posición. Una fuente inaccesible devuelve 404. Si la cita cambió o es ambigua, se devuelve 409 (`rag_reference_stale`). Repita la búsqueda antes de citar.

## Resúmenes de resultados y recomendaciones

En la fase 4 de la especificación 112, los administradores consultan o cambian `{enabled: boolean}` con `GET /admin/search/rag/query` y `PUT /admin/search/rag/query`. La opción es independiente de la recuperación de fragmentos, está desactivada de forma predeterminada y sus cambios se auditan. Las rutas de respuestas requieren una sesión de Doca. Generar respuestas y verificar citas exige `ai.rag`, `rag.query` y `ai.create`. `GET /rag/query/status` devuelve `{enabled}` según los permisos y los modelos disponibles.

`POST /rag/query` acepta el mismo `query` y el parámetro opcional `mode` de la recuperación. Para resumir solo los resultados de la lista, envíe juntos `documentIds` y `fileIds` (hasta 100 identificadores de cada tipo). Una lista vacía excluye ese tipo de fuente. Si omite ambas, se buscan todas las fuentes accesibles.

Doca usa la asignación `search_summary` de Hub y, si está vacía, la de `chat`. Si ambas están vacías, no se pueden generar resúmenes. Antes de enviar la pregunta, los títulos y hasta 8 fragmentos (3 por fuente y 24 000 unidades de código UTF-16 en total), vuelve a verificar los permisos y el contenido. El modelo recibe datos no fiables y carece de herramientas. Sin fragmentos, Doca omite la generación. Una tercera solicitud simultánea del mismo usuario en un servidor devuelve 429. Cierre la conexión para cancelar. El tiempo de espera es de 60 segundos.

Lea `application/x-ndjson` línea por línea según el campo `type`.

- `progress` indica `retrieving` o `generating` en `stage`.
- `delta` contiene `text` con referencias como `[1]` solo cuando termina la generación y Doca verifica los números de cita, los permisos y los fragmentos actuales.
- `done` incluye `citations` con elementos `{index, sourceKind, sourceId, title, anchor}`. Si no hay evidencia, la lista está vacía y no se emite texto. Envíe solo `{sourceKind, sourceId, anchor}` a `POST /rag/query/resolve`. Los códigos 404 y 409 tienen el mismo significado que en la recuperación.
- Si recibe `error` con un `code` o se corta la conexión antes de `done`, descarte el texto incompleto.

`GET /admin/search/rag/rerank` devuelve la selección actual de Hub en `{models, modelId, revision}`. `PUT /admin/search/rag/rerank` devuelve `410 ai_hub_required`. Envíe `modelId`, la `revision` de la ranura y `confirmExternal: true` a `PUT /admin/ai/hub/unified/slots/rerank`. Sin modelo vinculado, se omite la reclasificación.

Incluso en modo `keyword`, la recuperación y los resúmenes pueden enviar la consulta y hasta 20 fragmentos autorizados al modelo de reordenación. Doca aplica la política `ai.call` y registra el uso tanto para la reordenación como para la generación. Si falla la llamada o se agota el plazo de dos segundos, se conserva el orden inicial.

`GET /admin/search` incluye `progress.chunks`, `progress.vectors` y `progress.failed`. Con la búsqueda y un modelo de vectores activos, `POST /knowledge/related` usa `/similar` de Meilisearch para documentos y archivos. Doca comprueba los permisos sobre el origen y los destinos, excluye elementos ocultos y duplicados y devuelve hasta seis coincidencias semánticas junto con los enlaces de organización `organize` ya autorizados (40 enlaces en total como máximo). Si el índice aún no está listo, devuelve 503. En este modo, `GET /knowledge/graph` omite las recomendaciones `similar` anteriores.

<a id="files-and-storage"></a>

## Archivos y almacenamiento

El cargue de activos utiliza `POST /assets?purpose=&filename=&resourceId=` con avatar/cubierta/attachment/comment_image y autorización específica para el propósito. La descarga se realiza `GET /assets/:id/content`, con `?download=1` Para la disposición de archivos adjuntos. Las imágenes de avatar/cubierta/comentarios permiten 5 MiB; los archivos adjuntos de documentos permiten 20 MiB. Los archivos de plataforma normal utilizan `/files` Rutas con límites separados y flujos de trabajo multipart.

`GET /admin/storage` informa sobre el servidor de despliegue. `PUT /admin/storage` Devuelve 405. Las variables de entorno configuran los servidores y credenciales; ver [almacenamiento de archivos](storage.es.md).

<a id="ai-knowledge-and-plugins"></a>

## IA, conocimiento y complementos

La actualización a Hub elimina `GET /admin/ai` y las rutas de vista previa, importación y reversión de la configuración anterior. Configure las conexiones y las asignaciones en Doca AI Hub. Doca Skill sigue usando `GET` y `PUT` en `/admin/ai/hub/unified/official-skills`.

Las sesiones y trabajos de IA utilizan `/ai`Las herramientas respetan el alcance de la sesión, los permisos reales de recursos y la aprobación. `POST /ai/jobs/:id/approval` toma `{approvalId,approved}` Del propietario del trabajo; la aprobación no cambia las ACLs de los recursos.

`POST /mcp` Expose Streamable HTTP con un token de posesión dedicado. Las configuraciones personales se usan `GET/PUT /me/mcp` y `/me/mcp-services`; las integraciones de la empresa utilizan `/admin/mcp-services` y debe pasar el objetivo `userId` En cada operación MCP. La actualización, restablecimiento o revocación del servicio requieren la revisión actual. Los tokens se muestran solo en el momento de su creación o restablecimiento. Véase [Configuración MCP, descubrimiento de herramientas y transferencia de archivos](mcp.es.md).

Los comandos de Knowledge-Book, los flujos de trabajo, las tareas humanas y las suscripciones de fuentes se describen en [libros de conocimiento](knowledge-books.es.md)Las fuentes unificadas utilizan `/content`; véase el [protocolo de contenido](plugin-content.es.md). Instalado complemento rutas de negocio `/plugins/:pluginId/...` y dependen del lanzamiento cargado. El host no tiene una API para notas rápidas o correo; ver [capacidades y limitaciones](features.es.md).

<a id="health-and-source"></a>

## Salud y fuente

`GET /health`, `GET /live`, y `GET /ready` omita el `/api/v1` Prefijo y informe de la versión del host. Las verificaciones de preparación examinan la base de datos y Redis configurado; no verifica todos los servicios externos.

Fuente: [aplicación](../apps/server/src/app/create-app.ts), [directorio de ruta](../apps/server/src/routes), [historia](../apps/server/src/routes/experience.ts), [pasarela en tiempo real](../apps/server/src/services/realtime/gateway.ts).
