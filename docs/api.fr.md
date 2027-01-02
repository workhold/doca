<a id="http-api"></a>

# API HTTP

[中文](api.zh-CN.md)

C’est un index des principales routes hôte 0.2.23. En cours d’exécution `/api/openapi.json` Décrit les routes et schémas enregistrés ; le code du serveur définit l’autorisation, les champs non annotés et les limites de comportement. Les anciennes interfaces sont conservées. [recherche](research.fr.md) et ne peut pas être considéré comme disponible aujourd’hui.

<a id="conventions"></a>

## Conventions

Les chemins de table ont `/api/v1` Préfixe. Les navigateurs utilisent des cookies de session HttpOnly ; les écritures nécessitent l’hôte configuré et l’origine de même origine. Les clients natifs utilisent des sessions Bearer authentifiées par hôte ; les WebViews plugins utilisent des sessions plugins spécifiques. Les ressources publiques ne exposent que leurs chemins de lecture autorisés.

Métadonnées `version`, configuration `revision`, et contenu `seq`/`epochId` Chaque élément a des rôles différents. Lisez les valeurs actuelles avant d’écrire. Un 409 indique un conflit ou un protocole/état non pris en charge ; cela ne signifie jamais une autorisation d’écrire en surcharge. La pagination varie en fonction de la route ; suivez les instructions. `nextCursor` ou `nextOffset`L’accès au contenu manquant renvoie généralement 404 ; l’administration du système ne permet pas l’accès à des contenus privés.

<a id="accounts-and-administration"></a>

## Comptes et administration

| Route | Objectif et autorisation |
| --- | --- |
| `GET /bootstrap` | Utilisateur actuel, site, capacités, extensions chargées ; aucun secret |
| `POST /auth/login`, `POST /auth/logout` | Connexion par mot de passe / Déconnexion |
| `POST /auth/register` | Inscription conformément à la politique d’admission ; les demandes en attente ne bénéficient pas de session. |
| `GET /me` | Profil et préférences personnels |
| `GET /auth/providers` | Provendeurs d’identité disponibles |
| `GET /admin/users` | Question de l’utilisateur administrateur avec statut/q/carreau |
| `PATCH /admin/users/:id` | `{status:active\|disabled}`, les utilisateurs ordinaires peuvent activer/désactiver ; les demandes en attente nécessitent une vérification de inscription |
| `GET /admin/registration-reviews` | Liste de revue de l’administrateur |
| `POST /admin/registration-reviews/:id` | `{decision:approved\|rejected,message?}`, revue dédiée |
| `GET /admin/stats` | Statistiques agrégées sans autorisation de contenu |
| `GET /admin/users/:id/resource-handover` | Inventaire des ressources comptes désactivées ; réservé aux administrateurs |
| `POST /admin/users/:id/resource-handover/preview`, `POST /admin/users/:id/resource-handover/execute` | Prévisualisation / confirmer les propriétés et les autorisations sélectionnées ; voir [transfert de ressources](admin-resource-handover.fr.md) |

Vérification de contact, récupération, liens d’identité, vérification de sécurité, politiques d’utilisation de l’account et rappels sont inclus. [authentification](authentication.fr.md)Les identifiants de plateforme sont utilisés [paramètres de service](service-credentials.fr.md); les plugins utilisent une version séparée [service de credences chiffrées](plugin-credentials.fr.md).

<a id="documents-permissions-and-history"></a>

## Documents, autorisations et historique

| Route | Objectif |
| --- | --- |
| `GET /resources`, `GET /resources/:id` | Liste autorisée / détail |
| `POST /resources` | Créer un document/bibliothèque ; le format du document est rich_text/markdown/feuille de calcul/canevas/presentation |
| `PATCH /resources/:id` | Mise à jour des métadonnées avec version |
| `PUT /resources/:id/permissions` | Configuration des permissions avec version |
| `POST /resources/:id/transfer`, `POST /resources/:id/move` | Transfert de propriété / déménagement |
| `POST /resources/:id/copy` | Copie indépendante |
| `POST /resources/:id/trash`, `POST /resources/:id/restore` | Déchets / restaurer |
| `GET /resources/:id/versions`, `POST /resources/:id/versions` | Histoire / capture d’écran du manuel |
| `GET /resources/:id/versions/:versionId` | Prévisualisation ; feuille de calcul/canevas/canvas canRestore est faux |
| `POST /resources/:id/versions/:versionId/restore` | `{expectedSeq}`, gestionnaire de restauration pour texte enrichi/Markdown |
| `POST /share/redeem` | Prévisualisation enregistrée ou acceptation d’un lien de document |

L’édition de contenu utilise `/api/v1/ws`; voir [collaboration](collaboration.fr.md)Les champs, les sources de données et l'héritage se trouvent dans [autorisations](permission-inheritance.fr.md). Partage et histoire sont dans [document de guide](document-experience.fr.md).

<a id="comments-notifications-and-discovery"></a>

## Commentaires, notifications et découverte

Créez un commentaire avec `POST /resources/:id/comments` et `{richBody,parentId,anchor?}`. `richBody` C’est un commentaire structuré de version 1 ; le texte brut précédent. `body` La demande est rejetée. Mettre à jour. `PATCH /resources/:id/comments/:commentId`, fournissant la version commentée et richBody/deleted/resolved. Les réponses de niveau unique, les images, les mentions et les ancres sont décrits [commentaires et notifications](comments-and-community.fr.md).

Les notifications sont utilisées `GET /notifications`, `POST /notifications/read`, et `POST /notifications/read-all`Les invalidations WebSocket déclenchent une nouvelle lecture autorisée. La découverte, les collections, l’activité récente et les invitations sont disponibles [découverte](public-resource-discovery.fr.md); les références et les téléchargements d’actifs se trouvent ici [intégration éditeur](editor-integration.fr.md).

<a id="search"></a>

## Rechercher

La phase 2 de la spécification 112 impose de mettre à jour ensemble le serveur et le client Web. `GET /search/documents` et `GET /files/search` vérifient de nouveau les droits sur chaque résultat. Les extraits trouvés peuvent ajouter `matchedHeading` et `matchedAnchor` à chaque élément. La recherche hybride accepte les synonymes sans correspondance littérale. Si Meilisearch est indisponible ou en cours de reconstruction, les mots-clés utilisent la recherche en texte intégral de la base. Sans vecteurs, les fichiers sont recherchés par mots-clés. Si un ancien index vectoriel ou un ancien choix de modèle subsiste après la mise à jour sans modèle de vectorisation associé dans Hub, Doca conserve l’index et recherche les documents par mots-clés dans la base de données, même avec `mode=ai`. Dans les autres cas, une demande explicite de recherche sémantique indisponible renvoie HTTP 503.

Les recherches par mot-clé et par sens conservent toute la requête, y compris `profile`, `Word` et `Excel`. Utilisez les onglets et des filtres explicites comme `format` et `scope`. Le résumé IA reste indépendant.

Après connexion, `GET /search/status` indique si la configuration locale et l’index sont prêts. La réponse contient uniquement `status` (`disabled`, `pending`, `building`, `ready`, `unavailable`). Les deux recherches renvoient le `mode` effectif (`keyword` ou `ai`), même sans résultat. Le retour aux mots-clés pour les fichiers ajoute `notice="semantic_fallback"`. Indiquez le mode par source et omettez-le si un ancien serveur ne le précise pas.

`GET /admin/search` renvoie `ready`, `version` ou `error` dans `capabilities`, ainsi que `indexing`, `lastError` et `embedding.status`. Meilisearch doit réussir le contrôle des fonctionnalités. Utilisez `PUT /admin/search` pour la configuration, `POST /admin/search/reindex` pour reconstruire, `POST /admin/search/reconcile` pour rapprocher les données et `PUT /admin/search/relevance` pour le seuil de pertinence. Le réglage de reconnaissance des images ne lance pas d’OCR.

`GET /admin/search/embeddings` renvoie le modèle associé dans Hub ou `modelId: null`, ainsi que `generation`, `aiRevision` et `minScore`. `PUT /admin/search/embeddings` renvoie `410 ai_hub_required`. Pour associer un modèle vérifié, envoyez `modelId`, la `revision` de l’emplacement et `confirmExternal: true` à `PUT /admin/ai/hub/unified/slots/embedding`. En cas de `409 ai_hub_rebuild_required`, obtenez la confirmation de l’administrateur avant d’ajouter `confirmRebuild: true`. HTTP 202 indique que la reconstruction est en attente. Le changement prend effet après vérification de la permutation des index.

Doca envoie les extraits et les requêtes au modèle choisi et fournit les vecteurs à Meilisearch via `userProvided`. Chaque appel est soumis à la politique `ai.call`. La consommation d’indexation est attribuée à `site:search-index` et les requêtes à leur auteur. Une réponse en cache ne sollicite pas le modèle.

<a id="passage-retrieval-and-citations"></a>

## Recherche de passages et citations

Les administrateurs lisent ou modifient `{enabled: boolean}` avec `GET /admin/search/rag` et `PUT /admin/search/rag`. L’option est désactivée par défaut et chaque changement est audité. Les deux routes POST exigent une session Doca, `ai.rag` et `rag.retrieve`. Elles refusent les jetons MCP. Un champ invalide entraîne une erreur 400, une session absente une erreur 401 et une option désactivée (`rag_disabled`) ou une opération interdite une erreur 403.

`POST /rag/retrieve` exige `query` (1 à 500 caractères après suppression des espaces aux extrémités). Les champs facultatifs sont `sourceKind` (`document` ou `file`, les deux par défaut), `mode` (`auto` par défaut, `keyword` ou `ai`), `limit` (1 à 20, par défaut 8), `maxChunksPerSource` (1 à 8, par défaut 3) et `includeNeighbors` (`false` par défaut). Si l’index de passages Meilisearch est indisponible, la réponse est 503 (`rag_unavailable`). Si l’index conservé reste lisible sans modèle de vectorisation associé dans Hub, `ai` et `auto` utilisent les mots-clés. Sinon, seul `auto` peut revenir aux mots-clés en l’absence de vecteurs.

La réponse `{items}` fournit pour chaque passage `sourceKind`, `sourceId`, `title`, `format`, `text`, `score`, `neighbor` et `anchor`. Doca vérifie les droits et le contenu de chaque passage. Les passages voisins (`score: null`) complètent les résultats dans les limites par source, du nombre total de passages et de 24 000 unités de code UTF-16 pour l’ensemble des textes.

Pour vérifier une citation, envoyez uniquement `{sourceKind, sourceId, anchor}` à `POST /rag/resolve`. Conservez les champs `heading`, `ordinal`, `content_hash` et `fingerprint` de l’ancre. Une correspondance unique et inchangée renvoie le passage actuel, même déplacé. Une source inaccessible donne une erreur 404. Une citation modifiée ou ambiguë donne une erreur 409 (`rag_reference_stale`). Relancez alors la recherche.

## Résumés des résultats et suggestions

À la phase 4 de la spécification 112, les administrateurs consultent ou modifient `{enabled: boolean}` avec `GET /admin/search/rag/query` et `PUT /admin/search/rag/query`. Cette option est indépendante de la recherche de passages, désactivée par défaut et auditée. Les routes de réponse exigent une session Doca. La génération et la vérification des citations exigent `ai.rag`, `rag.query` et `ai.create`. `GET /rag/query/status` renvoie `{enabled}` selon les droits et les modèles disponibles.

`POST /rag/query` reprend `query` et le paramètre facultatif `mode` de la recherche. Pour limiter le résumé aux résultats affichés, envoyez ensemble `documentIds` et `fileIds` (100 identifiants par liste au maximum). Une liste vide exclut ce type de source. Omettre les deux étend la recherche à toutes les sources accessibles.

Doca utilise le modèle `search_summary` de Hub ou, à défaut, celui de `chat`. Sans l’un de ces modèles, les résumés sont indisponibles. Avant d’envoyer la question, les titres et jusqu’à 8 passages (3 par source, 24 000 unités de code UTF-16 en tout), Doca revérifie les droits et le contenu. Le modèle traite ces données comme non fiables et ne dispose d’aucun outil. Sans passage, Doca ne lance pas la génération. Une troisième requête simultanée du même utilisateur sur un serveur renvoie 429. Fermez la connexion pour annuler. Le délai est de 60 secondes.

Lisez le flux `application/x-ndjson` ligne par ligne selon le champ `type`.

- `progress` indique `retrieving` ou `generating` dans `stage`.
- `delta` contient le `text` avec des renvois comme `[1]` uniquement après la fin de la génération et la vérification des numéros de citation, des droits et des passages actuels.
- `done` fournit `citations`, une liste de `{index, sourceKind, sourceId, title, anchor}`. Sans preuve, la liste est vide et aucun texte n’est émis. Envoyez uniquement `{sourceKind, sourceId, anchor}` à `POST /rag/query/resolve`. Les codes 404 et 409 ont le même sens que pour la recherche de passages.
- En cas de message `error` avec un `code` ou de coupure avant `done`, supprimez le texte incomplet.

`GET /admin/search/rag/rerank` renvoie le choix actuel de Hub dans `{models, modelId, revision}`. `PUT /admin/search/rag/rerank` renvoie `410 ai_hub_required`. Envoyez `modelId`, la `revision` de l’emplacement et `confirmExternal: true` à `PUT /admin/ai/hub/unified/slots/rerank`. Sans modèle associé, Doca ignore le reclassement.

Même en mode `keyword`, la recherche de passages et le résumé peuvent transmettre la requête et jusqu’à 20 passages autorisés au modèle de reclassement. Doca applique la politique `ai.call` et comptabilise les appels de reclassement et de génération. En cas d’échec ou après deux secondes sans réponse, l’ordre initial est conservé.

`GET /admin/search` inclut `progress.chunks`, `progress.vectors` et `progress.failed`. Si la recherche et un modèle d’embedding sont activés, `POST /knowledge/related` utilise `/similar` de Meilisearch pour les documents et fichiers. Doca vérifie les droits sur la source et les cibles, exclut les doublons et les éléments masqués, puis renvoie au plus six correspondances sémantiques avec les liens de classement `organize` déjà accessibles (40 liens au total au maximum). Un index indisponible entraîne une erreur 503. Dans ce mode, `GET /knowledge/graph` omet les anciennes recommandations `similar`.

<a id="files-and-storage"></a>

## Fichiers et stockage

L'upload des actifs est utilisé `POST /assets?purpose=&filename=&resourceId=` avec avatar/cover/attachment/comment_image et autorisation spécifique au but. Téléchargement utilisé `GET /assets/:id/content`, avec `?download=1` Pour la disposition des pièces jointes. Les images d’avatar/covers/comment permettent 5 MiB ; les pièces jointes de documents permettent 20 MiB. Les fichiers de plateforme ordinaire utilisent `/files` Routages avec des limites distinctes et des workflows multipart.

`GET /admin/storage` rapporte le serveur de déploiement; `PUT /admin/storage` retourne 405. Les variables d'environnement configurent les serveurs et les identifiants ; voir [stockage de fichiers](storage.fr.md).

<a id="ai-knowledge-and-plugins"></a>

## IA, connaissances et extensions

Le passage à Hub supprime `GET /admin/ai` et les routes de prévisualisation, d’importation et de restauration des anciens paramètres. Configurez les connexions et les affectations dans Doca AI Hub. Doca Skill continue à utiliser `GET` et `PUT` sur `/admin/ai/hub/unified/official-skills`.

Les sessions et les postes d’IA utilisent `/ai`Les outils respectent le champ d’application de la session, les permissions réelles des ressources et les approbations. `POST /ai/jobs/:id/approval` prend `{approvalId,approved}` De la part du propriétaire du poste ; l’approbation ne modifie pas les ACLs des ressources.

`POST /mcp` Expose Streamable HTTP avec un token de porteur dédié. Les paramètres personnels sont utilisés `GET/PUT /me/mcp` et `/me/mcp-services`; les intégrations entre entreprises `/admin/mcp-services` et doit atteindre la cible `userId` Dans chaque opération MCP. Les mises à jour, réinitialisations ou annulations de service nécessitent la version actuelle. Les tokens ne sont affichés qu’au moment de la création ou de la réinitialisation. Voir [Configuration MCP, découverte des outils et transferts de fichiers](mcp.fr.md).

Les commandes de Knowledge-Book, les workflows en cours, les tâches humaines et les abonnements sources sont décrits. [livres de connaissances](knowledge-books.fr.md). Les sources unifiées utilisent `/content`; voir le [protocole de contenu](plugin-content.fr.md). L’extension de business routes a été installée `/plugins/:pluginId/...` et dépendent de la version chargée. L’hôte ne dispose pas d’une API pour les notes rapides ou les e-mails ; voir [capacités et limites](features.fr.md).

<a id="health-and-source"></a>

## Santé et source

`GET /health`, `GET /live`, et `GET /ready` omettre `/api/v1` Préfixer et afficher la version de l’hôte. Les vérifications de préparation examinent la base de données et le Redis configuré ; elles ne vérifient pas tous les services externes.

Source : [application](../apps/server/src/app/create-app.ts), [dossier de route](../apps/server/src/routes), [histoire](../apps/server/src/routes/experience.ts), [gateway en temps réel](../apps/server/src/services/realtime/gateway.ts).
