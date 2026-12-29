# Doca AI Hub

Pending release. Use **Admin → AI → Doca AI Hub** to add a direct provider or a standard gateway and assign models separately for main chat, embeddings, reranking, image recognition and search summaries. Existing selections keep working until an administrator makes a change. Saving a model creates an immutable catalog entry. To rotate a key, add a new entry and switch the intended assignments.

The offline models.dev catalog is advisory. Only an explicit refresh contacts models.dev. Gateway discovery sends the supplied key to the selected endpoint. Tests send samples and may incur charges. Review the destination and the data shared before assigning each capability. On a revision conflict, reload the configuration and review the latest selection.

An incompatible embedding replacement requires a second confirmation. Cancel before the switch starts. If the result is unconfirmed, keep both indexes, use keyword search and follow the [recovery procedure](../ai-runtime-contract.md#embedding-replacement-and-recovery). After verifying the new index, delete the retained previous index only by explicit confirmation.

Use matching server and Web builds. The [database upgrade](../database-schema-evolution.md#doca-ai-hub) adds four empty tables within the existing generation on SQLite and PostgreSQL 17/18. Startup leaves existing vendor keys and vectors untouched. Back up the database, files, configuration, original credential master key and indexes together. To roll back, preserve subsequent writes separately and restore the matching backup and software versions. See the [deployment instructions](../deployment.md#doca-ai-hub) for external services and allowlists.
